"""TraceStack — educational stack plugin emitting Trace ``struct`` events."""

from __future__ import annotations

from typing import Any, Iterable, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace, TraceError


class TraceStack(TraceStructure):
    __slots__ = ("_data",)

    def __init__(
        self,
        data: Optional[Iterable[Any]] = None,
        *,
        trace: Trace,
        name: str = "stack",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._data: list[Any] = list(data or [])
        self._trace.version = "0.2"
        self._trace.struct(self._name, list(self._data), line=self._line)

    @classmethod
    def tracked(
        cls,
        data: Optional[Iterable[Any]] = None,
        *,
        algorithm: str = "stack_demo",
        name: str = "stack",
        language: str = "python",
    ) -> tuple[Trace, "TraceStack"]:
        items = list(data or [])
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"stack": list(items)}},
        )
        return tr, cls(items, trace=tr, name=name)

    def push(self, value: Any) -> None:
        self._data.append(value)
        self._trace.struct(self._name, list(self._data), line=self._line, description=f"Push {value}")
        self._trace.focus(structure="stack", index=len(self._data) - 1, line=self._line)

    def pop(self) -> Any:
        if not self._data:
            raise TraceError("pop from empty TraceStack")
        value = self._data.pop()
        self._trace.struct(self._name, list(self._data), line=self._line, description=f"Pop {value}")
        return value

    def peek(self) -> Any:
        if not self._data:
            raise TraceError("peek on empty TraceStack")
        self._trace.focus(structure="stack", index=len(self._data) - 1, line=self._line)
        return self._data[-1]

    def __len__(self) -> int:
        return len(self._data)

    def snapshot(self) -> list[Any]:
        return list(self._data)
