"""TraceHeap — educational binary heap (array-backed)."""

from __future__ import annotations

import heapq
from typing import Any, Iterable, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceHeap(TraceStructure):
    __slots__ = ("_data",)

    def __init__(
        self,
        data: Optional[Iterable[Any]] = None,
        *,
        trace: Trace,
        name: str = "heap",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._data: list[Any] = list(data or [])
        heapq.heapify(self._data)
        self._trace.version = "0.2"
        self._trace.struct(self._name, list(self._data), line=self._line)

    @classmethod
    def tracked(
        cls,
        data: Optional[Iterable[Any]] = None,
        *,
        algorithm: str = "heap_demo",
        name: str = "heap",
        language: str = "python",
    ) -> tuple[Trace, "TraceHeap"]:
        items = list(data or [])
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"heap": list(items)}},
        )
        return tr, cls(items, trace=tr, name=name)

    def push(self, value: Any) -> None:
        heapq.heappush(self._data, value)
        self._trace.struct(
            self._name, list(self._data), line=self._line, description=f"Heap push {value}"
        )
        self._trace.focus(structure="heap", index=0, line=self._line)

    def pop(self) -> Any:
        value = heapq.heappop(self._data)
        self._trace.struct(
            self._name, list(self._data), line=self._line, description=f"Heap pop {value}"
        )
        return value

    def snapshot(self) -> list[Any]:
        return list(self._data)
