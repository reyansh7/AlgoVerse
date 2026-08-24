"""
Trace recorder — mirrors @algoverse/trace TraceRecorder.

Emit Trace v0.1 events (including semantic ``write``), then ``save`` JSON.
Used by manual instrumentation and InstrumentationSession; both produce the
same TraceDocument.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Mapping, MutableMapping, Optional, Sequence, Union

_STRUCTURE_KEYS = (
    "array",
    "list",
    "stack",
    "queue",
    "map",
    "tree",
    "heap",
    "graph",
    "trie",
    "table",
    "output",
)

_BOOTSTRAP_HINT = (
    'Trace requires metadata={"initial": {...}} with at least one structure key '
    f"({', '.join(_STRUCTURE_KEYS)}). "
    "v0.1 array teaching typically uses initial.array. "
    "Structures are never inferred from variable names; "
    "assign() only updates variables. "
    "See docs/TRACE_IR.md in the AlgoVerse repository."
)


class TraceError(ValueError):
    """Raised for AlgoVerse Python SDK usage / export errors."""


def _validate_bootstrap(metadata: Mapping[str, Any]) -> None:
    """Ensure metadata.initial has at least one structure bootstrap key."""
    initial = metadata.get("initial")
    if not isinstance(initial, Mapping):
        raise TraceError(_BOOTSTRAP_HINT)
    if not any(k in initial for k in _STRUCTURE_KEYS):
        raise TraceError(_BOOTSTRAP_HINT)
    if "array" in initial and not isinstance(initial["array"], list):
        raise TraceError(
            'metadata.initial.array must be a list when provided, e.g. {"initial": {"array": [3, 1, 2]}}'
        )


class Trace:
    """Accumulate AlgoVerse Trace v0.1 events and export `.trace.json`.

    Structures are seeded only via ``metadata["initial"]["array"]`` (required
    at construction). ``assign`` is a pure variable bind and never seeds
    structures.
    """

    def __init__(
        self,
        algorithm: str,
        *,
        language: str = "python",
        source_path: Optional[str] = None,
        source_code: Optional[str] = None,
        metadata: Optional[MutableMapping[str, Any]] = None,
    ) -> None:
        if not algorithm or not isinstance(algorithm, str):
            raise TraceError('Trace requires a non-empty algorithm id, e.g. algorithm="bubble_sort"')

        meta = dict(metadata or {})
        _validate_bootstrap(meta)

        self.algorithm = algorithm
        self.language = language
        self.source_path = source_path
        self.source_code = source_code
        self.metadata: MutableMapping[str, Any] = meta
        self._events: list[dict[str, Any]] = []
        self._t = 0
        # Emit 0.1 when only array is bootstrapped; else 0.2.
        initial = meta.get("initial") if isinstance(meta.get("initial"), Mapping) else {}
        only_array = (
            isinstance(initial, Mapping)
            and "array" in initial
            and not any(k in initial for k in _STRUCTURE_KEYS if k != "array")
        )
        self.version = "0.1" if only_array else "0.2"

    def _next_ts(self) -> int:
        self._t += 1
        return self._t

    def _push(
        self,
        type_: str,
        data: Mapping[str, Any],
        *,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        event: dict[str, Any] = {
            "type": type_,
            "timestamp": self._next_ts(),
            "data": dict(data),
        }
        if line is not None:
            event["line"] = line
        if description is not None:
            event["description"] = description
        self._events.append(event)
        return self

    def assign(
        self,
        name: str,
        value: Any,
        *,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        """Bind a variable. Does not seed or mutate structures."""
        return self._push(
            "assign",
            {"name": name, "value": value},
            line=line,
            description=description,
        )

    def write(
        self,
        i: int,
        value: Any,
        *,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        """Write one array slot. Unlike assign(), this mutates structures.array."""
        if not isinstance(i, int) or isinstance(i, bool):
            raise TraceError("write(i, value) requires an integer index i")
        return self._push(
            "write",
            {"i": i, "value": value},
            line=line,
            description=description,
        )

    def compare(
        self,
        i: int,
        j: int,
        *,
        values: Optional[Sequence[Any]] = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"i": i, "j": j}
        if values is not None:
            data["values"] = list(values)
        return self._push("compare", data, line=line, description=description)

    def swap(
        self,
        i: int,
        j: int,
        *,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        return self._push(
            "swap",
            {"i": i, "j": j},
            line=line,
            description=description,
        )

    def call(
        self,
        frame: str,
        *,
        args: Optional[Mapping[str, Any]] = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"frame": frame}
        if args is not None:
            data["args"] = dict(args)
        return self._push("call", data, line=line, description=description)

    def return_(
        self,
        frame: str,
        *,
        value: Any = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
    ) -> "Trace":
        """Emit a return event. Named return_ because `return` is a keyword."""
        data: dict[str, Any] = {"frame": frame}
        if value is not None:
            data["value"] = value
        return self._push("return", data, line=line, description=description)

    def line(
        self,
        line_no: int,
        *,
        description: Optional[str] = None,
    ) -> "Trace":
        return self._push(
            "line",
            {"line": line_no},
            line=line_no,
            description=description,
        )

    def highlight(
        self,
        *,
        indices: Optional[Sequence[int]] = None,
        kinds: Optional[Mapping[Union[int, str], str]] = None,
        sorted: Optional[Sequence[int]] = None,
        clear: bool = False,
        nodes: Optional[Sequence[str]] = None,
        edges: Optional[Sequence[str]] = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {}
        if indices is not None:
            data["indices"] = list(indices)
        if kinds is not None:
            data["kinds"] = {str(k): v for k, v in kinds.items()}
        if sorted is not None:
            data["sorted"] = list(sorted)
        if clear:
            data["clear"] = True
        if nodes is not None:
            data["nodes"] = list(nodes)
            self.version = "0.2"
        if edges is not None:
            data["edges"] = list(edges)
            self.version = "0.2"
        if phase is not None:
            data["phase"] = phase
        return self._push("highlight", data, line=line, description=description)

    def node(
        self,
        op: str,
        id: str,
        *,
        structure: Optional[str] = None,
        value: Any = None,
        parent: Any = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"op": op, "id": id}
        if structure is not None:
            data["structure"] = structure
        if value is not None:
            data["value"] = value
        if parent is not None:
            data["parent"] = parent
        if phase is not None:
            data["phase"] = phase
        self.version = "0.2"
        return self._push("node", data, line=line, description=description)

    def edge(
        self,
        op: str,
        id: str,
        *,
        from_id: str,
        to_id: str,
        structure: Optional[str] = None,
        label: Optional[str] = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"op": op, "id": id, "from": from_id, "to": to_id}
        if structure is not None:
            data["structure"] = structure
        if label is not None:
            data["label"] = label
        if phase is not None:
            data["phase"] = phase
        self.version = "0.2"
        return self._push("edge", data, line=line, description=description)

    def link(
        self,
        name: str,
        *,
        from_id: Any = None,
        to_id: Any = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"name": name, "from": from_id, "to": to_id}
        if phase is not None:
            data["phase"] = phase
        self.version = "0.2"
        return self._push("link", data, line=line, description=description)

    def focus(
        self,
        *,
        entity: Optional[str] = None,
        structure: Optional[str] = None,
        index: Optional[int] = None,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {}
        if entity is not None:
            data["entity"] = entity
        if structure is not None:
            data["structure"] = structure
        if index is not None:
            data["index"] = index
        if phase is not None:
            data["phase"] = phase
        self.version = "0.2"
        return self._push("focus", data, line=line, description=description)

    def struct(
        self,
        name: str,
        value: Any,
        *,
        line: Optional[int] = None,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> "Trace":
        data: dict[str, Any] = {"name": name, "value": value}
        if phase is not None:
            data["phase"] = phase
        self.version = "0.2"
        return self._push("struct", data, line=line, description=description)

    def replace_events(self, events: Sequence[Mapping[str, Any]]) -> "Trace":
        """Replace the event list (used by the Algorithm Story layer).

        Does not change Trace v0.1 schema — only the educational content.
        """
        cleaned: list[dict[str, Any]] = []
        t = 0
        for raw in events:
            e = dict(raw)
            t += 1
            e["timestamp"] = t
            cleaned.append(e)
        self._events = cleaned
        self._t = t
        return self

    def to_dict(self) -> dict[str, Any]:
        """Build a TraceDocument-compatible dict (v0.1 or v0.2)."""
        _validate_bootstrap(self.metadata)

        doc: dict[str, Any] = {
            "version": self.version,
            "language": self.language,
            "algorithm": self.algorithm,
            "metadata": dict(self.metadata),
            "events": list(self._events),
        }
        if self.source_path or self.source_code:
            source: dict[str, str] = {}
            if self.source_path:
                source["path"] = self.source_path
            if self.source_code:
                source["code"] = self.source_code
            doc["source"] = source
        return doc

    def save(self, path: Optional[Union[str, Path]] = None) -> Path:
        """
        Save the trace document to disk as pretty JSON.

        Default path: ``$ALGOVERSE_TRACE_OUT`` or ``{algorithm}.trace.json`` in cwd.
        Prints ``[algoverse] wrote <abs-path>`` for CLI discovery.

        Note: ``write(i, value)`` emits a semantic array-write event. Use
        ``save(path)`` for file export (formerly overloaded as ``write(path)``).
        """
        out_env = os.environ.get("ALGOVERSE_TRACE_OUT")
        if path is None and out_env:
            path = out_env
        if path is None:
            path = f"{self.algorithm}.trace.json"
        out = Path(path)

        try:
            payload = json.dumps(self.to_dict(), indent=2)
        except TypeError as e:
            raise TraceError(
                "Trace contains a value that is not JSON-serializable. "
                "Use only JSON-friendly types in assign/compare/write/return_/args "
                f"(str, int, float, bool, list, dict, null). Detail: {e}"
            ) from e

        try:
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(payload, encoding="utf-8")
        except OSError as e:
            raise TraceError(
                f"Could not write trace to {out.resolve()}: {e}"
            ) from e

        print(f"[algoverse] wrote {out.resolve()}", flush=True)
        return out.resolve()
