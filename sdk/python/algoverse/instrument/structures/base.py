"""Shared base for AlgoVerse structure plugins (Array, Tree, Graph, …)."""

from __future__ import annotations

from typing import Any, Optional

from algoverse.recorder import Trace, TraceError


class TracedValue:
    """Wrapper for array values that captures comparison operations.

    When a traced array element is compared with a scalar (e.g. ``arr[i] > max_val``),
    this wrapper emits a ``compare`` event to the trace with both values.
    """

    __slots__ = ("_value", "_trace", "_index", "_line", "_emitted")

    def __init__(
        self,
        value: Any,
        trace: Trace,
        index: int,
        line: Optional[int] = None,
    ) -> None:
        self._value = value
        self._trace = trace
        self._index = index
        self._line = line
        self._emitted = False

    def _emit_compare(self, other: Any, op: str) -> None:
        """Emit a compare event for this value vs other."""
        if self._emitted:
            return
        # Only emit for scalar comparisons (not array vs array)
        if isinstance(other, TracedValue):
            return
        self._trace.compare(
            self._index,
            -1,  # -1 indicates scalar comparison
            values=[self._value, other],
            line=self._line,
            description=f"Compare arr[{self._index}] ({self._value}) with {op} {other}",
        )
        self._emitted = True

    # Comparison operations
    def __lt__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value < other._value
        self._emit_compare(other, "<")
        return self._value < other

    def __le__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value <= other._value
        self._emit_compare(other, "<=")
        return self._value <= other

    def __gt__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value > other._value
        self._emit_compare(other, ">")
        return self._value > other

    def __ge__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value >= other._value
        self._emit_compare(other, ">=")
        return self._value >= other

    def __eq__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value == other._value
        self._emit_compare(other, "==")
        return self._value == other

    def __ne__(self, other: Any) -> bool:
        if isinstance(other, TracedValue):
            return self._value != other._value
        self._emit_compare(other, "!=")
        return self._value != other

    # Delegate all other operations to the wrapped value
    def __int__(self) -> int:
        return int(self._value)

    def __float__(self) -> float:
        return float(self._value)

    def __str__(self) -> str:
        return str(self._value)

    def __repr__(self) -> str:
        return repr(self._value)

    def __hash__(self) -> int:
        return hash(self._value)

    def __bool__(self) -> bool:
        return bool(self._value)

    def __add__(self, other: Any) -> Any:
        return self._value + other

    def __radd__(self, other: Any) -> Any:
        return other + self._value

    def __sub__(self, other: Any) -> Any:
        return self._value - other

    def __rsub__(self, other: Any) -> Any:
        return other - self._value

    def __mul__(self, other: Any) -> Any:
        return self._value * other

    def __rmul__(self, other: Any) -> Any:
        return other * self._value

    def __truediv__(self, other: Any) -> Any:
        return self._value / other

    def __rtruediv__(self, other: Any) -> Any:
        return other / self._value

    def __floordiv__(self, other: Any) -> Any:
        return self._value // other

    def __rfloordiv__(self, other: Any) -> Any:
        return other // self._value

    def __mod__(self, other: Any) -> Any:
        return self._value % other

    def __rmod__(self, other: Any) -> Any:
        return other % self._value

    def __pow__(self, other: Any) -> Any:
        return self._value ** other

    def __rpow__(self, other: Any) -> Any:
        return other ** self._value

    def __neg__(self) -> Any:
        return -self._value

    def __pos__(self) -> Any:
        return +self._value

    def __abs__(self) -> Any:
        return abs(self._value)


class TraceStructure:
    """Base for structure wrappers that emit into an existing :class:`Trace`.

    Contract for every plugin
    -------------------------
    - Set ``_algoverse_structure = True`` so InstrumentationSession skips local diffs.
    - Emit only through :class:`Trace` (no new TraceDocument fields).
    - Bootstrap via ``metadata.initial.*`` as appropriate for the structure.
    - Provide ``flush()`` when multi-step detection is pending.
    """

    _algoverse_structure = True
    __slots__ = ("_trace", "_name", "_line", "_sync_assign", "_assign_after_swap")

    def __init__(
        self,
        trace: Trace,
        *,
        name: str,
        sync_assign: bool = True,
        assign_after_swap: bool = True,
        line: Optional[int] = None,
    ) -> None:
        if not isinstance(trace, Trace):
            raise TraceError("TraceStructure requires an existing Trace instance")
        if not name or not isinstance(name, str):
            raise TraceError('structure name must be a non-empty str, e.g. name="array"')
        self._trace = trace
        self._name = name
        self._sync_assign = bool(sync_assign)
        self._assign_after_swap = bool(assign_after_swap)
        self._line = line

    @property
    def trace(self) -> Trace:
        return self._trace

    @property
    def name(self) -> str:
        return self._name

    @property
    def line(self) -> Optional[int]:
        """Optional source line attached to emitted events."""
        return self._line

    @line.setter
    def line(self, value: Optional[int]) -> None:
        """Stamp source line; subclasses may reset per-line read windows."""
        self._line = value

    @property
    def sync_assign(self) -> bool:
        """If True, emit assign(name, snapshot) after structural mutations."""
        return self._sync_assign

    @property
    def assign_after_swap(self) -> bool:
        """If False, skip bookkeeping assign after a swap (swap already mutates)."""
        return self._assign_after_swap

    def flush(self) -> None:
        """Commit any pending multi-step detection. Override in subclasses."""

    def _wrap_value(self, value: Any, index: int) -> Any:
        """Wrap a value in TracedValue to capture comparisons."""
        return TracedValue(value, self._trace, index, self._line)

    def _emit_assign(self, value: Any) -> None:
        if not self._sync_assign:
            return
        self._trace.assign(self._name, value, line=self._line)

    def _emit_highlight(
        self,
        *,
        indices: Optional[list[int]] = None,
        kinds: Optional[dict[int, str]] = None,
        clear: bool = False,
        description: Optional[str] = None,
        phase: Optional[str] = None,
    ) -> None:
        keyed: Optional[dict[int | str, str]] = None if kinds is None else {k: v for k, v in kinds.items()}
        self._trace.highlight(
            indices=indices,
            kinds=keyed,
            clear=clear,
            line=self._line,
            description=description,
            phase=phase,
        )
