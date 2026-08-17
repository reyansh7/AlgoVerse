"""TraceTable — educational DP / 2D table plugin."""

from __future__ import annotations

from typing import Any, Optional, Sequence

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace, TraceError


class TraceTable(TraceStructure):
    __slots__ = ("_rows", "_cols", "_data")

    def __init__(
        self,
        rows: int,
        cols: int,
        *,
        fill: Any = 0,
        trace: Trace,
        name: str = "table",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        if rows < 0 or cols < 0:
            raise TraceError("TraceTable dimensions must be non-negative")
        self._rows = rows
        self._cols = cols
        self._data: list[list[Any]] = [[fill for _ in range(cols)] for _ in range(rows)]
        self._trace.version = "0.2"
        self._trace.struct(self._name, [list(r) for r in self._data], line=self._line)

    @classmethod
    def tracked(
        cls,
        rows: int,
        cols: int,
        *,
        fill: Any = 0,
        algorithm: str = "dp_demo",
        name: str = "table",
        language: str = "python",
    ) -> tuple[Trace, "TraceTable"]:
        initial = [[fill for _ in range(cols)] for _ in range(rows)]
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"table": initial}},
        )
        return tr, cls(rows, cols, fill=fill, trace=tr, name=name)

    def set(self, i: int, j: int, value: Any) -> None:
        self._data[i][j] = value
        flat = i * self._cols + j
        self._trace.struct(
            self._name,
            [list(r) for r in self._data],
            line=self._line,
            description=f"Write table[{i}][{j}] = {value}",
        )
        self._trace.highlight(indices=[flat], line=self._line)

    def get(self, i: int, j: int) -> Any:
        flat = i * self._cols + j
        self._trace.focus(structure="table", index=flat, line=self._line)
        return self._data[i][j]

    def snapshot(self) -> list[list[Any]]:
        return [list(r) for r in self._data]
