"""Differential harness: run the SAME function untraced and traced.

``TRACERS`` lists every existing public entry point that instruments a call.
Today that is ``visualize`` (the documented API) and
``InstrumentationSession.run`` (exported, lower level, no TraceArray). The
proposed ``algoverse.trace`` API (docs/architecture/api.md) is added here when
it exists; until then it is reported as missing, not simulated.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Callable

TRACERS = ("visualize", "session")


class TracedCall:
    """Callable that runs ``fn`` under a given tracer and remembers its trace."""

    def __init__(self, tracer: str, fn: Callable[..., Any]) -> None:
        self.tracer = tracer
        self.fn = fn
        self.last_trace = None
        if tracer == "visualize":
            from algoverse import visualize

            self._wrapped = visualize(write=False, open_player=False)(fn)
        elif tracer == "session":
            self._wrapped = None
        else:  # pragma: no cover
            raise ValueError(tracer)

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        if self.tracer == "visualize":
            try:
                return self._wrapped(*args, **kwargs)
            finally:
                self.last_trace = self._wrapped.last_trace
        from algoverse import InstrumentationSession

        session = InstrumentationSession(
            algorithm=getattr(self.fn, "__name__", "fn") or "fn",
            metadata={"initial": {}},
            control_flow=True,
        )
        try:
            return session.run(self.fn, *args, **kwargs)
        finally:
            self.last_trace = session.trace

    def trace_doc(self) -> dict[str, Any]:
        assert self.last_trace is not None, "tracer produced no trace"
        return self.last_trace.to_dict()


def traced(tracer: str, fn: Callable[..., Any]) -> TracedCall:
    return TracedCall(tracer, fn)


@dataclass
class Outcome:
    kind: str  # "return" | "raise"
    value: Any = None
    exc: BaseException | None = None


def capture(call: Callable[..., Any], *args: Any, **kwargs: Any) -> Outcome:
    try:
        return Outcome("return", call(*args, **kwargs))
    except BaseException as exc:  # noqa: BLE001 - differential capture
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        return Outcome("raise", exc=exc)


def shape(obj: Any, _seen: set[int] | None = None) -> Any:
    """Type-exact structural fingerprint that never calls user __repr__/__eq__.

    Built-in containers are walked; user objects are described by their exact
    type and ``vars()`` (read through ``object.__getattribute__``-free paths
    only for plain instances).
    """
    seen = _seen if _seen is not None else set()
    t = type(obj)
    if obj is None or t in (bool, int, str, bytes):
        return (t.__name__, obj)
    if t is float:
        return ("float", "nan" if math.isnan(obj) else obj)
    if id(obj) in seen:
        return ("<cycle>", t.__name__)
    seen.add(id(obj))
    if t in (list, tuple):
        return (t.__name__, tuple(shape(v, seen) for v in obj))
    if t is dict:
        return ("dict", tuple((shape(k, seen), shape(v, seen)) for k, v in obj.items()))
    if t in (set, frozenset):
        return (t.__name__, tuple(sorted(repr(shape(v, seen)) for v in obj)))
    d = getattr(obj, "__dict__", None)
    if isinstance(d, dict):
        return (t.__qualname__, tuple((k, shape(v, seen)) for k, v in d.items()))
    # Unknown/proxy/native type: expose its exact type name so a leaked proxy
    # (e.g. TraceArray, TracedValue) is visible in the diff.
    return (t.__module__ + "." + t.__qualname__, "<opaque>")


def assert_same_outcome(untraced: Outcome, traced_: Outcome) -> None:
    if untraced.kind == "raise" or traced_.kind == "raise":
        assert (untraced.kind, type(untraced.exc), getattr(untraced.exc, "args", None)) == (
            traced_.kind,
            type(traced_.exc),
            getattr(traced_.exc, "args", None),
        ), f"untraced={untraced!r} traced={traced_!r}"
        return
    a, b = shape(untraced.value), shape(traced_.value)
    assert b == a, f"return value differs: untraced={a!r} traced={b!r}"


def events_of(doc: dict[str, Any], type_: str) -> list[dict[str, Any]]:
    return [e for e in doc.get("events") or [] if e.get("type") == type_]
