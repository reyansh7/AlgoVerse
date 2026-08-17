"""TraceMap — educational hashmap plugin."""

from __future__ import annotations

from typing import Any, Mapping, MutableMapping, Optional

from algoverse.instrument.structures.base import TraceStructure
from algoverse.recorder import Trace


class TraceMap(TraceStructure):
    __slots__ = ("_data",)

    def __init__(
        self,
        data: Optional[Mapping[str, Any]] = None,
        *,
        trace: Trace,
        name: str = "map",
        line: Optional[int] = None,
    ) -> None:
        super().__init__(trace, name=name, line=line)
        self._data: MutableMapping[str, Any] = dict(data or {})
        self._trace.version = "0.2"
        self._trace.struct(self._name, dict(self._data), line=self._line)

    @classmethod
    def tracked(
        cls,
        data: Optional[Mapping[str, Any]] = None,
        *,
        algorithm: str = "map_demo",
        name: str = "map",
        language: str = "python",
    ) -> tuple[Trace, "TraceMap"]:
        items = dict(data or {})
        tr = Trace(
            algorithm,
            language=language,
            metadata={"initial": {"map": dict(items)}},
        )
        return tr, cls(items, trace=tr, name=name)

    def put(self, key: str, value: Any) -> None:
        self._data[str(key)] = value
        self._trace.assign("__key", str(key), line=self._line)
        self._trace.struct(
            self._name,
            dict(self._data),
            line=self._line,
            description=f"Put {key} → {value}",
        )

    def get(self, key: str, default: Any = None) -> Any:
        self._trace.assign("__key", str(key), line=self._line)
        self._trace.focus(structure="map", line=self._line, description=f"Lookup {key}")
        return self._data.get(str(key), default)

    def __len__(self) -> int:
        return len(self._data)

    def snapshot(self) -> dict[str, Any]:
        return dict(self._data)
