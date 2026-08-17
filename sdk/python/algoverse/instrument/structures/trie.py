"""TraceTrie — educational trie plugin."""

from __future__ import annotations

from typing import Any, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceTrie(TraceStructure):
    __slots__ = ("_nodes", "_root", "_seq")

    def __init__(
        self,
        *,
        trace: Trace,
        name: str = "trie",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._seq = 0
        self._root = "root"
        self._nodes: list[dict[str, Any]] = [{"id": self._root, "value": "", "children": []}]
        self._trace.version = "0.2"
        self._trace.struct(
            "trie",
            {"root": self._root, "nodes": list(self._nodes)},
            line=self._line,
        )

    @classmethod
    def tracked(
        cls,
        *,
        algorithm: str = "trie_demo",
        name: str = "trie",
        language: str = "python",
    ) -> tuple[Trace, "TraceTrie"]:
        tr = Trace(
            algorithm,
            language=language,
            metadata={
                "initial": {
                    "trie": {"root": "root", "nodes": [{"id": "root", "value": "", "children": []}]}
                }
            },
        )
        return tr, cls(trace=tr, name=name)

    def insert_char(self, ch: str, *, parent: Optional[str] = None) -> str:
        self._seq += 1
        nid = f"t{self._seq}"
        pid = parent or self._root
        self._nodes.append({"id": nid, "value": ch, "children": []})
        for n in self._nodes:
            if n["id"] == pid:
                n.setdefault("children", []).append(nid)
                break
        self._trace.node(
            "create",
            nid,
            structure="trie",
            value=ch,
            parent=pid,
            line=self._line,
            description=f"Trie insert '{ch}'",
        )
        self._trace.struct(
            "trie",
            {"root": self._root, "nodes": list(self._nodes)},
            line=self._line,
        )
        self._trace.focus(entity=nid, structure="trie", line=self._line)
        return nid
