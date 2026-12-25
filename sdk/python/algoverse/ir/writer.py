"""In-memory IR v1 event log with NDJSON serialisation.

Events are plain dicts appended by the tracing backend on the traced thread.
``seq`` is assigned at append time and is gap-free (spec section 3). Readers on
other threads (the live sender) only read ``events[i]`` for ``i < len(events)``;
``list.append`` is atomic under the GIL, so no lock is needed.
"""

from __future__ import annotations

import gzip
import json
import time
import os
from pathlib import Path
from typing import Any, Iterator

IR_VERSION = "1.0"

# ensure_ascii=True keeps every line valid UTF-8 even for strings with lone
# surrogates; allow_nan=False enforces "JSON numbers MUST be finite".
_ENC = json.JSONEncoder(ensure_ascii=True, allow_nan=False, separators=(",", ":"))


# Compact in-memory forms for the hottest events. A tuple of ints/strs is
# untracked by CPython's cyclic GC after one pass, while an event dict holding a
# nested dict stays tracked forever; with ~10^5 live events the GC was ~30% of
# tracing time. The compact form is an internal storage detail only: every
# reader goes through ``expand`` and sees exactly the IR v1 dict (same keys, same
# order, same values) that would have been stored before.
C_LINE, C_BRANCH, C_VAR_INT, C_MUT_INT, C_SWAP_INT = 0, 1, 2, 3, 4


def expand(e: Any) -> dict[str, Any]:
    if type(e) is not tuple:
        return e
    c = e[0]
    if c == C_MUT_INT:  # (c, seq, t, fr, f, l, oid, i, new, old)
        return {"seq": e[1], "k": "obj.mut", "t": e[2], "p": "reconstructed", "lane": 0, "fr": e[3],
                "loc": {"f": e[4], "l": e[5]}, "oid": e[6], "op": "set", "path": [e[7]],
                "v": {"t": "int", "v": e[8]}, "old": {"t": "int", "v": e[9]}}
    if c == C_SWAP_INT:  # (c, seq, t, fr, f, l, oid, i, j, new_i, new_j, old_i, old_j)
        return {"seq": e[1], "k": "obj.mut", "t": e[2], "p": "reconstructed", "lane": 0, "fr": e[3],
                "loc": {"f": e[4], "l": e[5]}, "oid": e[6], "op": "swap", "path": [e[7], e[8]],
                "v": {"t": "int", "v": e[9]}, "old": {"t": "int", "v": e[11]}}
    if c == C_VAR_INT:  # (c, seq, t, fr, f, l, scope, name, v)
        return {"seq": e[1], "k": "var.set", "t": e[2], "p": "reconstructed", "lane": 0, "fr": e[3],
                "loc": {"f": e[4], "l": e[5]}, "scope": e[6], "name": e[7], "v": {"t": "int", "v": e[8]}}
    if c == C_LINE:  # (c, seq, t, fr, f, l)
        return {"seq": e[1], "k": "line", "t": e[2], "p": "observed", "lane": 0, "fr": e[3],
                "loc": {"f": e[4], "l": e[5]}}
    if c == C_BRANCH:  # (c, seq, t, fr, f, l, dir, jump_if | None)
        d = {"seq": e[1], "k": "branch", "t": e[2], "p": "observed", "lane": 0, "fr": e[3],
             "loc": {"f": e[4], "l": e[5]}, "dir": e[6]}
        if e[7] is not None:
            d["x"] = {"py": {"jump_if": e[7]}}
        return d
    raise ValueError(f"unknown compact event {c!r}")


def dumps_line(event: Any) -> str:
    return _ENC.encode(expand(event))


def _template_base() -> dict[int, int]:
    # JSON length of each compact kind minus the length of its variable fields
    out = {}
    for c, sample in ((C_LINE, (C_LINE, 0, 0, 0, 0, 0)), (C_BRANCH, (C_BRANCH, 0, 0, 0, 0, 0, "", None)),
                      (C_VAR_INT, (C_VAR_INT, 0, 0, 0, 0, 0, "", "", 0)),
                      (C_MUT_INT, (C_MUT_INT, 0, 0, 0, 0, 0, 0, 0, 0, 0)),
                      (C_SWAP_INT, (C_SWAP_INT, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0))):
        out[c] = len(dumps_line(sample)) - sum(len(str(x)) for x in sample[1:] if x is not None)
    return out


_BASE = _template_base()


def approx_len(event: Any) -> int:
    """Exact serialized length of one event; compact events are measured
    without encoding (tested against ``dumps_line``)."""
    if type(event) is tuple:
        n = _BASE[event[0]] + sum(len(str(x)) for x in event[1:] if x is not None)
        if event[0] == C_BRANCH and event[7] is not None:
            n += 24 + (4 if event[7] is True else 5) - len(str(event[7]))  # ,"x":{"py":{"jump_if":true}}
        return n
    return len(_ENC.encode(event))


class EventLog:
    """Append-only IR event list for one session."""

    __slots__ = ("events", "t0", "closed", "_rare")

    def __init__(self) -> None:
        # a hot line or branch may be held as a compact tuple; see ``expand``
        self.events: list[dict[str, Any] | tuple[Any, ...]] = []
        self.t0 = time.perf_counter_ns()
        self.closed = False
        # gap and diag are the only kinds finish() asks for. Indexing them
        # avoids scanning every compact line and branch at the end of a run.
        self._rare: dict[str, list[dict[str, Any]]] = {"gap": [], "diag": []}

    def _remember(self, ev: dict[str, Any]) -> None:
        kind: str = ev.get("k", "")
        bucket = self._rare.get(kind)
        if bucket is not None:
            bucket.append(ev)

    # The backend inlines this in hot paths; keep the semantics identical.
    def add(self, k: str, p: str, **fields: Any) -> dict[str, Any]:
        ev = {"seq": len(self.events), "k": k, "t": time.perf_counter_ns() - self.t0, "p": p}
        ev.update(fields)
        self.events.append(ev)
        self._remember(ev)
        return ev

    def __len__(self) -> int:
        return len(self.events)

    def get(self, i: int) -> dict[str, Any]:
        return expand(self.events[i])

    def of_kind(self, k: str) -> list[dict[str, Any]]:
        """Events of one (rare) kind without expanding compact hot events."""
        bucket = self._rare.get(k)
        if bucket is not None:
            return list(bucket)
        return [e for e in self.events if type(e) is dict and e["k"] == k]

    def dicts(self, start: int = 0) -> Iterator[dict[str, Any]]:
        """Every event as its IR v1 dict (readers must use this, not ``events``)."""
        ev = self.events
        for i in range(start, len(ev)):
            yield expand(ev[i])

    def lines(self, start: int = 0) -> Iterator[str]:
        ev = self.events
        for i in range(start, len(ev)):
            yield dumps_line(ev[i])

    def to_bytes(self) -> bytes:
        return ("\n".join(self.lines()) + "\n").encode("utf-8")

    def save(self, path: str | os.PathLike[str]) -> Path:
        p = Path(path)
        data = self.to_bytes()
        if p.suffix == ".gz":
            with gzip.open(p, "wb") as fh:
                fh.write(data)
        else:
            p.write_bytes(data)
        return p
