"""A vector read by address instead of by member path.

GDB takes 1-3 ms to resolve ``(x)._M_impl._M_start`` and about 0.3 ms for ``*(T*)ADDRESS@n``.
At each stop this reads a vector's header and elements by address and files the answers under
the expressions the container readers use, so what they record does not change. Every address
comes from a header read at that stop. Anything unexpected is left unfiled and read the old way.
"""
from __future__ import annotations

import re
from typing import Callable

from .cxx_values import bare_type, template_parts

Ask = Callable[[str], "str | None"]

_TYPE_NAME = re.compile(r"[A-Za-z_][\w:]*")  # an alias such as vi, to be looked up again
_WORD = re.compile(r"(\d+)(?: <repeats (\d+) times>)?")
_POINTER = re.compile(r"0x[0-9a-f]+")
_CHARS = {"char", "signed char", "unsigned char"}
_HEADER = 24  # libstdc++: start, finish, end of storage
_ROWS_AT_A_TIME = 64  # headers asked for in one command, below the debugger's print limit
_DEEPEST = 3


def _words(printed: str | None, count: int) -> list[int] | None:
    """``count`` unsigned words from GDB's ``{1, 0 <repeats 12 times>}``; None for anything else."""
    if not printed or not printed.startswith("{") or not printed.endswith("}"):
        return None
    out: list[int] = []
    for part in printed[1:-1].split(", "):
        found = _WORD.fullmatch(part)
        if not found:
            return None
        out.extend([int(found[1])] * int(found[2] or 1))
    return out if len(out) == count else None


class VectorReads:
    """Answers, for the current stop, what the container readers are about to ask.

    ``ask`` evaluates an expression the next stop at this place will want again, ``once``
    one that is only needed now, ``ahead`` asks several in one write, ``type_of`` gives the
    declared type of an expression or alias, ``answered`` says whether this class already
    answered an expression at this stop and ``file`` answers one. An answer the debugger gave
    itself is filed over, or the member path would be replayed with every later step.
    """

    def __init__(self, ask: Ask, once: Ask, ahead: Callable[[list[str]], None], type_of: Callable[[str], str],
                 answered: Callable[[str], bool], file: Callable[[str, str], None], max_items: int) -> None:
        self._ask, self._once, self._ahead, self._type_of = ask, once, ahead, type_of
        self._answered, self._give = answered, file
        self._max = max_items
        self._plain: dict[str, bool] = {}  # vector type -> its header is three pointers at offset 0
        self._same: dict[str, bool] = {}  # element type -> a read by address prints what the member path does
        self._sizes: dict[str, int] = {}

    def read(self, expr: str) -> None:
        """File what can be answered about the vector ``expr`` and the rows it holds."""
        if self._answered(f"({expr})._M_impl._M_finish-({expr})._M_impl._M_start"):
            return
        if self._ask(f"&({expr})") is None:  # not something in memory
            return
        kind = self._vector_type(expr)
        if kind is None:
            return
        args = template_parts(kind)[1]
        # Only a vector of exactly three words has its pointers where they are read here:
        # one whose allocator holds state is larger, and is read by member path.
        if self._size_of(kind) != _HEADER:
            return
        header = _words(self._ask(f"*(unsigned long long*)&({expr})@3"), 3)
        if header is not None and self._matches_members(expr, kind, header):
            self._file(expr, args[0], header, 1)

    def _vector_type(self, expr: str) -> str | None:
        """The ``std::vector<...>`` that ``expr`` is (not a pointer to one, not ``vector<bool>``)."""
        kind = bare_type(self._type_of(expr))
        for _ in range(3):
            head, args = template_parts(kind)
            if head == "vector" and kind.endswith(">"):
                return kind if args and args[0] != "bool" else None
            if not _TYPE_NAME.fullmatch(kind):
                return None
            kind = bare_type(self._type_of(kind))
        return None

    def _matches_members(self, expr: str, kind: str, header: list[int]) -> bool:
        """Checked once for each type: that the members are libstdc++'s and agree with the words."""
        if kind not in self._plain:
            matches = []
            for name, word in zip(("_M_start", "_M_finish", "_M_end_of_storage"), header):
                found = _POINTER.search(self._once(f"({expr})._M_impl.{name}") or "")
                matches.append(found is not None and int(found[0], 16) == word)
            self._plain[kind] = all(matches)
        return self._plain[kind]

    def _size_of(self, element: str) -> int | None:
        size = self._sizes.get(element)
        if size is None:
            printed = self._once(f"sizeof({element})")
            size = int(printed) if printed is not None and printed.isdigit() else 0
            self._sizes[element] = size
        return size or None

    def _file(self, expr: str, element: str, header: list[int], depth: int) -> None:
        start, finish, end = header
        size = self._size_of(element)
        unused = start == finish == end == 0  # empty and never allocated
        if size is None or not (unused or 0 < start <= finish <= end) or (finish - start) % size or (end - start) % size:
            return  # unconstructed or not understood
        length = (finish - start) // size
        if length > 1 << 24:
            return
        first = f"({expr})._M_impl._M_start"
        self._give(f"({expr})._M_impl._M_finish-{first}", str(length))
        self._give(f"({expr})._M_impl._M_end_of_storage-{first}", str((end - start) // size))
        self._give(first, f"{start:#x}")
        self._give(f"sizeof(*{first})", str(size))
        count = min(length, self._max)
        if not count:
            return
        printed = self._ask(f"*({element}*){start:#x}@{count}")
        if element not in self._same:
            self._same[element] = printed is not None and printed == self._once(f"*({first})@{count}")
        if printed is None or not self._same[element]:
            return
        self._give(f"*({first})@{count}", printed)
        if element in _CHARS:  # printed as text, so the readers ask for the numbers
            numbers = self._ask("{" + ",".join(f"(int)((({element}*){start:#x})[{i}])" for i in range(count)) + "}")
            if numbers is not None:
                self._give("{" + ",".join(f"(int)(({first})[{i}])" for i in range(count)) + "}", numbers)
        head, args = template_parts(element)
        if depth < _DEEPEST and head == "vector" and args and args[0] != "bool" and size == _HEADER:
            self._rows(first, args[0], start, count, depth)

    def _rows(self, first: str, element: str, start: int, count: int, depth: int) -> None:
        headers: list[list[int]] = []
        for low in range(0, count, _ROWS_AT_A_TIME):
            rows = min(_ROWS_AT_A_TIME, count - low)
            words = _words(self._ask(f"*(unsigned long long*){start + low * _HEADER:#x}@{3 * rows}"), 3 * rows)
            if words is None:
                return
            headers += [words[3 * i:3 * i + 3] for i in range(rows)]
        size = self._size_of(element)
        if size is None:
            return
        self._ahead([f"*({element}*){low:#x}@{min((high - low) // size, self._max)}"
                     for low, high, end in headers
                     if 0 < low < high <= end and not (high - low) % size and high - low <= size << 24])
        for i, header in enumerate(headers):
            self._file(f"({first})[{i}]", element, header, depth + 1)
