"""Answers GDB gave before, reused while the bytes behind them are unchanged.

Reading one value by C++ expression costs GDB about as much as reading 4 KB of raw memory.
So an answer that depends only on memory at fixed addresses is kept with those bytes, and at
a later stop only the bytes are read: the same bytes give the same answer.

Only expressions that reach their value from one literal address are kept, such as
``((Node *) 0x1234)->next``. The bytes compared are those of the object the address is cast
to, and those of the value itself. An answer that shows something stored elsewhere (a C
string, a reference, a static member, a virtual base) is not kept. A kept answer is only
ever used at a stop where its bytes were read and matched.

``ALGOVERSE_CXX_MEMO=off`` asks GDB every time. ``check`` does too, and writes to stderr
every answer that differs from the one that would have been reused.
"""
from __future__ import annotations

import os
import re
import sys
from dataclasses import dataclass
from typing import Any, Protocol

from .gdb_mi import _mi_quote

Record = dict[str, Any]
Key = tuple[str, str]  # (function, command): a type name can mean another type elsewhere

_READ = "-data-read-memory-bytes "
_HEX = re.compile(r"0x[0-9a-f]+")
_SIZEOF = re.compile(r"sizeof\([^()]*\)")
_CAST = r"\(\s*[A-Za-z_][\w:<>, *]*\*\s*\)"  # a cast to a pointer type
_ROOT = re.compile(rf"({_CAST})\s*(\(\s*0x[0-9a-f]+\s*\+\s*sizeof\([^()]*\)\s*\)|0x[0-9a-f]+)")
# What may be left once casts and sizeof are gone: the address, members of it, brackets.
_PLAIN = re.compile(r"(?:[()* ]|@|\+ S|->[A-Za-z_]\w*|\.[A-Za-z_]\w*)+")
# Printed text that stands for memory outside the object, or for no value at all.
_ELSEWHERE = re.compile(r'0x[0-9a-f]+(?: <[^>]*>)? (?:[uUL]|u8)?"|@0x|static |_vptr|<error|<optimized|<incomplete')
_LARGEST = 4096  # an object larger than this costs more to compare than to ask for
_GAP = 128  # ranges closer than this are read as one


class Session(Protocol):
    ready: dict[str, Record]
    moves: int

    def prefetch(self, commands: list[str]) -> None: ...


@dataclass
class _Kept:
    record: Record
    ranges: tuple[tuple[int, int], ...]
    data: tuple[str, ...]


def root_of(expr: str) -> str | None:
    """The object ``expr`` reaches into, if it reaches it from one literal address only."""
    if len(_HEX.findall(expr)) != 1 or "@" in expr:
        return None
    found = _ROOT.search(expr)
    if not found:
        return None
    rest = _HEX.sub("@", re.sub(_CAST, "", _SIZEOF.sub("S", expr)))
    if not _PLAIN.fullmatch(rest):
        return None
    hops = rest.count("->") + rest.count("*")
    # One dereference. A container node also casts its own storage array, which reads nothing.
    if hops != 1 and not (hops == 2 and expr.startswith("*(") and expr.endswith("->_M_storage._M_storage")):
        return None
    return f"*({found[0]})"


def _value(record: Record) -> str | None:
    if record.get("cls") != "done":
        return None
    value = (record.get("results") or {}).get("value")
    return None if value is None else str(value)


def _layout_query(root: str, expr: str) -> str:
    # One answer: where the object and the value are, and how big.
    # ``long`` is 32 bits on Windows: an address above 4 GB would be cut short.
    text = ("{(unsigned long long)&(%s), (unsigned long long)sizeof(%s), "
            "(unsigned long long)&(%s), (unsigned long long)sizeof(%s)}" % (root, root, expr, expr))
    return f"-data-evaluate-expression {_mi_quote(text)}"


def _ranges(record: Record) -> tuple[tuple[int, int], ...] | None:
    found = re.fullmatch(r"\{(\d+), (\d+), (\d+), (\d+)\}", _value(record) or "")
    if not found:
        return None
    whole, size, at, width = (int(n) for n in found.groups())
    if not (0 < size <= _LARGEST and 0 < width <= _LARGEST):
        return None
    if whole <= at and at + width <= whole + size:
        return ((whole, size),)
    return ((whole, size), (at, width))


def _blocks(ranges: list[tuple[int, int]]) -> list[str]:
    """The fewest reads that cover ``ranges``, none much larger than the largest object."""
    out: list[list[int]] = []
    for start, size in sorted(set(ranges)):
        end = start + size
        if out and start - out[-1][1] <= _GAP and end - out[-1][0] <= _LARGEST:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return [f"{_READ}0x{start:x} {end - start}" for start, end in out]


def _memory(ready: dict[str, Record]) -> list[tuple[int, str]]:
    """What the reads among ``ready`` returned: (address, hex digits), in address order."""
    out = []
    for command, record in ready.items():
        if command.startswith(_READ) and record.get("cls") == "done":
            for block in (record.get("results") or {}).get("memory") or []:
                begin = int(str(block.get("begin")), 16) + int(str(block.get("offset") or "0"), 16)
                out.append((begin, str(block.get("contents") or "")))
    return sorted(out)


def _bytes_at(memory: list[tuple[int, str]], ranges: tuple[tuple[int, int], ...]) -> tuple[str, ...] | None:
    out = []
    for start, size in ranges:
        for begin, digits in memory:
            if begin <= start and start + size <= begin + len(digits) // 2:
                out.append(digits[2 * (start - begin) : 2 * (start - begin + size)])
                break
        else:
            return None
    return tuple(out)


class ReadMemo:
    def __init__(self, mode: str | None = None) -> None:
        self.mode = (os.environ.get("ALGOVERSE_CXX_MEMO", "on") if mode is None else mode).lower()
        self._kept: dict[Key, _Kept] = {}
        self._fresh: dict[Key, tuple[str, str, Record]] = {}  # answered at this stop: (root, expr, record)
        self._fresh_at = -1
        self._layout: dict[Key, tuple[tuple[int, int], ...]] = {}  # of those, where each one lies
        self._never: set[Key] = set()
        self._placed: dict[Key, tuple[tuple[int, int], ...]] = {}  # values inside their object: these stay put
        self._left_out: tuple[str, list[str]] = ("", [])  # not sent with the last step, being kept
        self.reused = 0
        self.checked = 0

    def note(self, key: Key, expr: str, record: Record, stop: int) -> None:
        """An answer GDB has just given; it is filed away before the program moves on."""
        if self.mode == "off" or key in self._never or key in self._kept:
            return
        value = _value(record)
        if value is None or _ELSEWHERE.search(value):
            return
        root = root_of(expr)
        if root is None:
            self._never.add(key)
            return
        if stop != self._fresh_at:
            self._fresh.clear()
            self._fresh_at = stop
        self._fresh[key] = (root, expr, record)

    def before_moving(self, sess: Session) -> list[str]:
        """The reads to run ahead of the next step, while memory is as the fresh answers saw it."""
        self._layout = {}
        if self._fresh_at != sess.moves or not self._fresh:
            return []
        queries = {key: _layout_query(root, expr) for key, (root, expr, _) in self._fresh.items()
                   if key not in self._placed}
        sess.prefetch(list(queries.values()))
        for key in self._fresh:
            ranges = self._placed.get(key) or _ranges(sess.ready.get(queries[key], {}))
            if ranges is None:
                self._never.add(key)
                continue
            self._layout[key] = ranges
            if len(ranges) == 1:  # one span: the object, at the address the question names
                self._placed[key] = ranges
        return _blocks([span for ranges in self._layout.values() for span in ranges])

    def moved(self, answers: list[Record], reads: list[str]) -> None:
        """File the fresh answers with the bytes that were read behind them."""
        memory = _memory(dict(zip(reads, answers)))
        for key, ranges in self._layout.items():
            data = _bytes_at(memory, ranges)
            if data is not None:
                self._kept[key] = _Kept(self._fresh[key][2], ranges, data)
        self._fresh.clear()
        self._layout = {}

    def split(self, function: str, commands: list[str]) -> tuple[list[str], list[str]]:
        """For the next stop: the commands still to send, and the reads that stand for the rest."""
        kept = [c for c in commands if (function, c) in self._kept]
        self._left_out = (function, kept)
        reads = _blocks([span for c in kept for span in self._kept[function, c].ranges])
        if self.mode == "check":
            return commands, reads
        covered = set(kept)
        return [c for c in commands if c not in covered], reads

    def serve(self, function: str, commands: list[str], sess: Session) -> None:
        """At a stop, answer whichever of ``commands``, and of those left out of the step, are unchanged."""
        if self._left_out[0] == function:
            commands = [*commands, *self._left_out[1]]
        self._left_out = ("", [])
        kept = {c: self._kept[function, c] for c in commands if (function, c) in self._kept}
        if not kept:
            return
        if self.mode == "check":
            sess.prefetch(list(kept))  # ask them all, to compare with
        memory = _memory(sess.ready)
        unread = [span for k in kept.values() if _bytes_at(memory, k.ranges) is None for span in k.ranges]
        if unread:
            sess.prefetch(_blocks(unread))
            memory = _memory(sess.ready)
        for command, k in kept.items():
            if _bytes_at(memory, k.ranges) != k.data:
                del self._kept[function, command]  # asked afresh, and filed again
                continue
            if self.mode == "check":
                asked = sess.ready.get(command)
                if asked is not None:
                    self.checked += 1
                    if _value(asked) != _value(k.record):
                        print(f"algoverse-memo-mismatch: {command}\n  kept {_value(k.record)}\n  now  {_value(asked)}",
                              file=sys.__stderr__, flush=True)
                continue
            self.reused += 1
            sess.ready[command] = {**k.record, "memo": True}

    def report(self) -> None:
        if self.mode == "check":
            print(f"algoverse-memo-checked: {self.checked}", file=sys.__stderr__, flush=True)
