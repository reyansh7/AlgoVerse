"""TraceTree — educational binary tree plugin."""

from __future__ import annotations

from typing import Any, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceTree(TraceStructure):
    __slots__ = ("_nodes", "_root", "_seq")

    def __init__(
        self,
        *,
        trace: Trace,
        name: str = "tree",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._nodes: list[dict[str, Any]] = []
        self._root: Optional[str] = None
        self._seq = 0
        self._trace.version = "0.2"

    @classmethod
    def tracked(
        cls,
        *,
        algorithm: str = "tree_demo",
        name: str = "tree",
        language: str = "python",
    ) -> tuple[Trace, "TraceTree"]:
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"tree": {"root": None, "nodes": []}}},
        )
        return tr, cls(trace=tr, name=name)

    def _next_id(self) -> str:
        self._seq += 1
        return f"n{self._seq}"

    def insert(self, value: Any, *, parent: Optional[str] = None) -> str:
        nid = self._next_id()
        self._nodes.append({"id": nid, "value": value, "left": None, "right": None})
        if self._root is None:
            self._root = nid
        self._trace.node(
            "create",
            nid,
            structure="tree",
            value=value,
            parent=parent,
            line=self._line,
            description=f"Insert {value}",
        )
        self._trace.struct(
            "tree",
            {"root": self._root, "nodes": list(self._nodes)},
            line=self._line,
        )
        return nid

    def focus(self, node_id: str) -> None:
        self._trace.focus(entity=node_id, structure="tree", line=self._line)
