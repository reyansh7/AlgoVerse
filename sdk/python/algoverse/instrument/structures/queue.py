"""TraceQueue — educational queue plugin."""

from __future__ import annotations

from collections import deque
from typing import Any, Iterable, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace, TraceError


class TraceQueue(TraceStructure):
    __slots__ = ("_data",)

    def __init__(
        self,
        data: Optional[Iterable[Any]] = None,
        *,
        trace: Trace,
        name: str = "queue",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._data: deque[Any] = deque(data or [])
        self._trace.version = "0.2"
        self._trace.struct(self._name, list(self._data), line=self._line)

    @classmethod
    def tracked(
        cls,
        data: Optional[Iterable[Any]] = None,
        *,
        algorithm: str = "queue_demo",
        name: str = "queue",
        language: str = "python",
    ) -> tuple[Trace, "TraceQueue"]:
        items = list(data or [])
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"queue": list(items)}},
        )
        return tr, cls(items, trace=tr, name=name)

    def enqueue(self, value: Any) -> None:
        self._data.append(value)
        self._trace.struct(
            self._name, list(self._data), line=self._line, description=f"Enqueue {value}"
        )

    def dequeue(self) -> Any:
        if not self._data:
            raise TraceError("dequeue from empty TraceQueue")
        value = self._data.popleft()
        self._trace.struct(
            self._name, list(self._data), line=self._line, description=f"Dequeue {value}"
        )
        return value

    def __len__(self) -> int:
        return len(self._data)

    def snapshot(self) -> list[Any]:
        return list(self._data)
