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
from pathlib import Path
from typing import Any, Iterator

IR_VERSION = "1.0"

# ensure_ascii=True keeps every line valid UTF-8 even for strings with lone
# surrogates; allow_nan=False enforces "JSON numbers MUST be finite".
_ENC = json.JSONEncoder(ensure_ascii=True, allow_nan=False, separators=(",", ":"))


def dumps_line(event: dict[str, Any]) -> str:
    return _ENC.encode(event)


class EventLog:
    """Append-only IR event list for one session."""

    __slots__ = ("events", "t0", "closed")

    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.t0 = time.perf_counter_ns()
        self.closed = False

    # The backend inlines this in hot paths; keep the semantics identical.
    def add(self, k: str, p: str, **fields: Any) -> dict[str, Any]:
        ev = {"seq": len(self.events), "k": k, "t": time.perf_counter_ns() - self.t0, "p": p}
        ev.update(fields)
        self.events.append(ev)
        return ev

    def __len__(self) -> int:
        return len(self.events)

    def lines(self, start: int = 0) -> Iterator[str]:
        ev = self.events
        for i in range(start, len(ev)):
            yield dumps_line(ev[i])

    def to_bytes(self) -> bytes:
        return ("\n".join(self.lines()) + "\n").encode("utf-8")

    def save(self, path: str | Path) -> Path:
        p = Path(path)
        data = self.to_bytes()
        if p.suffix == ".gz":
            with gzip.open(p, "wb") as fh:
                fh.write(data)
        else:
            p.write_bytes(data)
        return p
