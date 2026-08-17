"""TraceLinkedList — educational singly linked list."""

from __future__ import annotations

from typing import Any, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceLinkedList(TraceStructure):
    __slots__ = ("_nodes", "_head", "_seq")

    def __init__(
        self,
        *,
        trace: Trace,
        name: str = "list",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._nodes: list[dict[str, Any]] = []
        self._head: Optional[str] = None
        self._seq = 0
        self._trace.version = "0.2"

    @classmethod
    def tracked(
        cls,
        *,
        algorithm: str = "list_demo",
        name: str = "list",
        language: str = "python",
    ) -> tuple[Trace, "TraceLinkedList"]:
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"list": {"head": None, "nodes": []}}},
        )
        return tr, cls(trace=tr, name=name)

    def append(self, value: Any) -> str:
        self._seq += 1
        nid = f"n{self._seq}"
        node = {"id": nid, "value": value, "next": None}
        if self._nodes:
            self._nodes[-1]["next"] = nid
        else:
            self._head = nid
        self._nodes.append(node)
        self._trace.node(
            "create",
            nid,
            structure="list",
            value=value,
            line=self._line,
            description=f"Append {value}",
        )
        self._trace.struct(
            "list",
            {"head": self._head, "nodes": list(self._nodes)},
            line=self._line,
        )
        self._trace.link("head", to_id=self._head, line=self._line)
        return nid
