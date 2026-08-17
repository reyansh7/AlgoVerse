"""TraceGraph — educational graph plugin."""

from __future__ import annotations

from typing import Any, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceGraph(TraceStructure):
    __slots__ = ("_nodes", "_edges", "_directed", "_seq")

    def __init__(
        self,
        *,
        trace: Trace,
        name: str = "graph",
        directed: bool = False,
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._nodes: list[dict[str, Any]] = []
        self._edges: list[dict[str, Any]] = []
        self._directed = directed
        self._seq = 0
        self._trace.version = "0.2"

    @classmethod
    def tracked(
        cls,
        *,
        algorithm: str = "graph_demo",
        name: str = "graph",
        directed: bool = False,
        language: str = "python",
    ) -> tuple[Trace, "TraceGraph"]:
        tr = Trace(
            algorithm,
            language=language,
            metadata={
                "initial": {
                    "graph": {"nodes": [], "edges": [], "directed": directed},
                }
            },
        )
        return tr, cls(trace=tr, name=name, directed=directed)

    def add_node(self, value: Any, *, node_id: Optional[str] = None) -> str:
        self._seq += 1
        nid = node_id or f"v{self._seq}"
        self._nodes.append({"id": nid, "value": value})
        self._trace.node(
            "create",
            nid,
            structure="graph",
            value=value,
            line=self._line,
            description=f"Add node {value}",
        )
        self._emit()
        return nid

    def add_edge(self, from_id: str, to_id: str, *, label: Optional[str] = None) -> str:
        self._seq += 1
        eid = f"e{self._seq}"
        self._edges.append({"id": eid, "from": from_id, "to": to_id, "label": label})
        self._trace.edge(
            "create",
            eid,
            from_id=from_id,
            to_id=to_id,
            structure="graph",
            label=label,
            line=self._line,
        )
        self._emit()
        return eid

    def visit(self, node_id: str) -> None:
        self._trace.focus(entity=node_id, structure="graph", line=self._line)
        self._trace.highlight(nodes=[node_id], line=self._line, description=f"Visit {node_id}")

    def _emit(self) -> None:
        self._trace.struct(
            "graph",
            {
                "nodes": list(self._nodes),
                "edges": list(self._edges),
                "directed": self._directed,
            },
            line=self._line,
        )
