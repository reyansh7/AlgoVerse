"""
InstrumentationSession — owns a Trace and a scoped sys.settrace hook.

Registers structure plugins (e.g. TraceArray) for line stamping and flush-on-stop.

Two instrumentation layers
--------------------------

``sys.settrace`` (always on) observes calls, returns, lines and local-variable
deltas. It sees *what line ran*, which is enough for a source highlight but
not enough to know that a condition was false or which loop iteration this is.

AST rewriting (opt-in via ``control_flow=True``) adds exactly those facts as
v0.3 control-flow events. The two layers compose: the rewritten function is
still traced by ``settrace``, so enabling control flow adds events rather
than replacing any.

When a rewrite is not possible the session records why in
:attr:`InstrumentationSession.control_flow` and continues on the settrace
path alone. It never synthesises control-flow events it did not observe.
"""

from __future__ import annotations

import copy
import os
import sys
import sysconfig
import time
import types
from pathlib import Path
from typing import Any, Callable, MutableMapping, Optional, TypeVar

from algoverse.emit import bind_trace
from algoverse.instrument.rewrite import RewriteUnsupported, rewrite_function
from algoverse.recorder import Trace, TraceError, has_structure_bootstrap

R = TypeVar("R")


class ControlFlowStatus:
    """Whether AST control-flow instrumentation applied, and what it missed.

    Exposed so callers can tell "this program had no branches" apart from
    "we could not instrument this program" — a distinction that silently
    disappears if the trace just lacks branch events.
    """

    __slots__ = ("requested", "applied", "reason", "skipped_nested")

    def __init__(self) -> None:
        self.requested = False
        self.applied = False
        self.reason: Optional[str] = None
        self.skipped_nested: list[str] = []

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"requested": self.requested, "applied": self.applied}
        if self.reason:
            out["reason"] = self.reason
        if self.skipped_nested:
            out["skippedNested"] = list(self.skipped_nested)
        return out

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return f"ControlFlowStatus({self.as_dict()})"

_SKIP_LOCAL_NAMES = frozenset(
    {
        "__builtins__",
        "__class__",
        "__name__",
        "__module__",
        "__qualname__",
        "__doc__",
        "__annotations__",
        "__wrapped__",
    }
)

# Kept even in compact mode — these carry the algorithm's semantic state.
_SEMANTIC_LOCALS = frozenset(
    {
        "result",
        "ans",
        "answer",
        "xor",
        "acc",
        "total",
        "single",
        "found",
        "bit",
        "mask",
        "key",
        "pivot",
        "min_val",
        "max_val",
        "min_value",
        "max_value",
        "best",
        "smallest",
        "largest",
        "min_idx",
        "max_idx",
        # Divide-and-conquer / merge state
        "left",
        "right",
        "mid",
        # Search window bounds (binary search, etc.)
        "lo",
        "hi",
        "low",
        "high",
        "start",
        "end",
        "target",
        # Graph / frontier teaching state
        "queue",
        "frontier",
        "stack",
        "visited",
        "node",
        "curr",
        "current",
        "u",
        "v",
        "dist",
        "distance",
        "parent",
        "prev",
        "out",
        "output",
    }
)


def _is_jsonish(value: Any) -> bool:
    if value is None or isinstance(value, (bool, int, float, str)):
        return True
    if isinstance(value, list):
        return all(_is_jsonish(v) for v in value)
    if isinstance(value, dict):
        return all(isinstance(k, str) and _is_jsonish(v) for k, v in value.items())
    return False


def _is_structure_proxy(value: Any) -> bool:
    return bool(getattr(type(value), "_algoverse_structure", False))


def _unwrap_traced_value(value: Any) -> Any:
    """Unwrap TracedValue to its underlying scalar value."""
    from algoverse.instrument.structures.base import TracedValue
    if isinstance(value, TracedValue):
        return value._value
    return value


def _nested_code_objects(code: types.CodeType) -> set[types.CodeType]:
    """Outer function code plus every nested ``def`` / ``lambda`` code object."""
    found: set[types.CodeType] = {code}
    for const in code.co_consts:
        if isinstance(const, types.CodeType):
            found |= _nested_code_objects(const)
    return found


# algoverse package root (sdk/python/algoverse) — never treat as user code.
_PACKAGE_ROOT = os.path.normcase(str(Path(__file__).resolve().parents[1]))
_STDLIB = os.path.normcase(os.path.abspath(sysconfig.get_path("stdlib") or "") or "")


def _is_internal_or_stdlib(filename: Optional[str]) -> bool:
    """True for the SDK, the stdlib, site-packages, frozen, and missing names."""
    if not filename:
        return True
    if filename.startswith("<frozen") or filename.startswith("<built-in"):
        return True
    if filename.startswith("<"):
        return False
    try:
        real = os.path.normcase(os.path.abspath(filename))
    except (OSError, ValueError):
        return False
    if real == _PACKAGE_ROOT or real.startswith(_PACKAGE_ROOT + os.sep):
        return True
    parts = real.split(os.sep)
    if "site-packages" in parts or "dist-packages" in parts:
        return True
    if _STDLIB and (real == _STDLIB or real.startswith(_STDLIB + os.sep)):
        return True
    return False


def _snapshot_locals(frame: types.FrameType) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, value in frame.f_locals.items():
        if name in _SKIP_LOCAL_NAMES or name.startswith("__"):
            continue
        if _is_structure_proxy(value):
            continue
        value = _unwrap_traced_value(value)
        if _is_jsonish(value):
            out[name] = copy.deepcopy(value)
    return out


class InstrumentationSession:
    """Scoped automatic emitter that writes into an existing :class:`Trace`.

    Parameters
    ----------
    compact:
        When True (preferred for teaching traces), suppress noisy bookkeeping:

        - no ``line`` events (source line is still stamped onto structures)
        - no local ``assign`` diffs for loop counters / temps

        Keep ``call`` / ``return``. Structure plugins (e.g. TraceArray) still
        emit ``compare`` / ``swap`` / meaningful ``assign`` / ``highlight``.
    """

    def __init__(
        self,
        *,
        algorithm: Optional[str] = None,
        metadata: Optional[MutableMapping[str, Any]] = None,
        language: str = "python",
        source_path: Optional[str] = None,
        source_code: Optional[str] = None,
        trace: Optional[Trace] = None,
        compact: bool = False,
        control_flow: bool = False,
        timeout: Optional[float] = None,
    ) -> None:
        if trace is not None:
            self._trace = trace
        else:
            if not algorithm:
                raise TraceError(
                    'InstrumentationSession requires algorithm="…" when not adopting a Trace'
                )
            if metadata is None:
                raise TraceError(
                    "InstrumentationSession requires metadata={'initial': {'array': [...]}} "
                    "or an existing Trace instance"
                )
            # Two independent reasons to declare v0.3: control-flow events are
            # v0.3, and a program that touches no visualizable structure can
            # only bootstrap empty under v0.3. A program like
            # `x = 10; if x > 5: x += 2` hits the second even with tracing off,
            # and the alternative — demanding it declare an array it never had
            # — would put a fabrication in the trace.
            needs_v03 = control_flow or not has_structure_bootstrap(
                metadata.get("initial")
            )
            self._trace = Trace(
                algorithm,
                language=language,
                source_path=source_path,
                source_code=source_code,
                metadata=metadata,
                version="0.3" if needs_v03 else None,
            )

        self._compact = bool(compact)
        self._active = False
        self._prev_trace: Optional[Callable[..., Any]] = None
        self._target_code: Optional[types.CodeType] = None
        self._allowed_codes: set[types.CodeType] = set()
        self._locals_by_frame: dict[int, dict[str, Any]] = {}
        self._structures: list[Any] = []
        self._control_flow = ControlFlowStatus()
        self._control_flow.requested = bool(control_flow)
        self._timeout = float(timeout) if timeout is not None else None
        self._deadline: Optional[float] = None
        self._error_emitted = False

    @property
    def trace(self) -> Trace:
        return self._trace

    @property
    def control_flow(self) -> ControlFlowStatus:
        """Report on AST control-flow instrumentation for the last run."""
        return self._control_flow

    def instrument(self, fn: Callable[..., R]) -> Callable[..., R]:
        """Return the function this session should actually execute.

        With ``control_flow=True`` that is an AST-rewritten copy emitting
        v0.3 control-flow events; otherwise — or when the rewrite is not
        possible — it is ``fn`` unchanged.
        """
        if not self._control_flow.requested:
            return fn
        try:
            result = rewrite_function(fn, self._trace)
        except RewriteUnsupported as exc:
            self._control_flow.applied = False
            self._control_flow.reason = str(exc)
            return fn
        self._control_flow.applied = True
        self._control_flow.reason = None
        self._control_flow.skipped_nested = list(result.skipped_nested)
        return result.function  # type: ignore[return-value]

    @property
    def active(self) -> bool:
        return self._active

    def register_structure(self, structure: Any) -> None:
        """Register a TraceStructure for line stamps and flush-on-stop."""
        if structure is None:
            return
        if structure not in self._structures:
            self._structures.append(structure)

    def start(self, target: Callable[..., Any]) -> None:
        if self._active:
            raise TraceError("InstrumentationSession is already active")
        if not callable(target) or not hasattr(target, "__code__"):
            raise TraceError("start() requires a Python function with __code__")

        self._target_code = target.__code__
        self._allowed_codes = _nested_code_objects(self._target_code)
        self._locals_by_frame.clear()
        self._prev_trace = sys.gettrace()
        self._active = True
        sys.settrace(self._on_trace)

    def stop(self) -> None:
        if not self._active:
            return
        for s in self._structures:
            flush = getattr(s, "flush", None)
            if callable(flush):
                flush()
        sys.settrace(self._prev_trace)
        self._prev_trace = None
        self._target_code = None
        self._allowed_codes = set()
        self._locals_by_frame.clear()
        self._active = False

    def run(self, fn: Callable[..., R], /, *args: Any, **kwargs: Any) -> R:
        # Rewrite before start(): settrace filters frames by code object, and
        # the rewritten function has a different one.
        target = self.instrument(fn)
        bind_trace(self._trace)
        self._error_emitted = False
        self._deadline = (
            time.monotonic() + self._timeout if self._timeout is not None else None
        )
        started = time.monotonic()
        self.start(target)
        try:
            if self._control_flow.requested:
                self._trace.program_start(entry=getattr(fn, "__name__", None))
            result = target(*args, **kwargs)
            # If the settrace hook was dropped after a swallowed TimeoutError,
            # the user function may still return. Honour the deadline anyway.
            if self._deadline is not None and time.monotonic() >= self._deadline:
                raise TimeoutError(
                    f"AlgoVerse execution timed out after {self._timeout}s"
                )
            duration_ms = (time.monotonic() - started) * 1000
            if self._control_flow.requested:
                self._trace.program_end(status="success")
            if self._trace.version >= "0.3" or self._control_flow.requested:
                self._trace.set_outcome("success", duration_ms=duration_ms)
            return result
        except TimeoutError as exc:
            self._record_failure(
                "timeout",
                str(exc) or "execution timed out",
                name="TimeoutError",
            )
            raise
        except Exception as exc:
            self._record_failure(
                "runtime_error",
                str(exc) or type(exc).__name__,
                name=type(exc).__name__,
            )
            raise
        finally:
            self.stop()
            bind_trace(None)
            self._deadline = None

    def _record_failure(
        self,
        kind: str,
        message: str,
        *,
        name: Optional[str] = None,
        line: Optional[int] = None,
    ) -> None:
        if self._error_emitted:
            return
        self._error_emitted = True
        try:
            self._trace.error(kind, message, name=name, line=line)
            self._trace.program_end(status=kind, line=line)
            self._trace.set_outcome(
                kind,
                error={"kind": kind, "message": message, "name": name},
            )
        except TimeoutError:
            raise
        except Exception as exc:  # noqa: BLE001 - recording a failure must not replace it
            self._mark_incomplete(exc)

    def _mark_incomplete(self, exc: BaseException) -> None:
        """Say in the recording that the tracer failed, so no reader takes it for the whole run."""
        self._trace.metadata.setdefault("incomplete", f"tracer error: {type(exc).__name__}: {exc}"[:500])

    def __enter__(self) -> "InstrumentationSession":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.stop()
        return None

    def _stamp_structures(self, lineno: int) -> None:
        for s in self._structures:
            if hasattr(s, "line"):
                s.line = lineno

    def _is_target_frame(self, frame: types.FrameType) -> bool:
        return frame.f_code in self._allowed_codes

    def _caller_is_allowed(self, frame: types.FrameType) -> bool:
        """True when this frame was invoked from already-traced user code."""
        back = frame.f_back
        while back is not None and _is_internal_or_stdlib(back.f_code.co_filename):
            back = back.f_back
        return back is not None and back.f_code in self._allowed_codes

    def _maybe_allow_callee(self, frame: types.FrameType) -> None:
        """Observe user helpers called from already-allowed frames (not stdlib)."""
        if frame.f_code in self._allowed_codes:
            return
        if _is_internal_or_stdlib(frame.f_code.co_filename):
            return
        if self._caller_is_allowed(frame):
            self._allowed_codes.add(frame.f_code)

    def _on_trace(
        self,
        frame: types.FrameType,
        event: str,
        arg: Any,
    ) -> Optional[Callable[..., Any]]:
        try:
            return self._on_trace_inner(frame, event, arg)
        except (TimeoutError, KeyboardInterrupt, SystemExit):
            raise
        except Exception as exc:  # noqa: BLE001
            # Fail open: a tracer bug must not change the program's outcome.
            self._mark_incomplete(exc)
            return self._on_trace if self._active else None

    def _on_trace_inner(
        self,
        frame: types.FrameType,
        event: str,
        arg: Any,
    ) -> Optional[Callable[..., Any]]:
        if not self._active or self._target_code is None:
            return None

        if event == "call":
            self._maybe_allow_callee(frame)
            if frame.f_code in self._allowed_codes:
                # Deadline only inside user frames. A call event for one of our own
                # helpers (e.g. ControlFlowEmitter.loop_test) runs inside its
                # ``try/except Exception``: raising there was swallowed and CPython
                # then dropped the trace hook, so ``while True`` ran forever.
                self._check_deadline(frame)
                self._emit_call(frame)
                self._stamp_structures(frame.f_lineno)
                self._locals_by_frame[id(frame)] = _snapshot_locals(frame)
                return self._on_trace
            # Module-level / library helpers stay silent.
            return None

        if not self._is_target_frame(frame):
            return None

        if event == "line":
            self._check_deadline(frame)
            self._stamp_structures(frame.f_lineno)
            if not self._compact:
                self._trace.line(frame.f_lineno)
            # Compact still records every local assign; it only skips `line` events.
            self._emit_assign_diffs(frame)
            return self._on_trace

        if event == "return":
            self._stamp_structures(frame.f_lineno)
            self._emit_assign_diffs(frame)
            value = arg if _is_jsonish(arg) else None
            kwargs: dict[str, Any] = {"line": frame.f_lineno}
            if value is not None:
                kwargs["value"] = value
            self._trace.return_(frame.f_code.co_name, **kwargs)
            self._locals_by_frame.pop(id(frame), None)
            return self._on_trace

        if event == "exception":
            # Handled exceptions are not errors. Record a failure only when
            # the exception escapes ``run()``.
            return self._on_trace

        return self._on_trace

    def _check_deadline(self, frame: types.FrameType) -> None:
        if self._deadline is None:
            return
        if time.monotonic() < self._deadline:
            return
        line = getattr(frame, "f_lineno", None)
        self._record_failure(
            "timeout",
            f"execution exceeded {self._timeout}s",
            name="TimeoutError",
            line=line,
        )
        raise TimeoutError(f"AlgoVerse execution timed out after {self._timeout}s")

    def _emit_call(self, frame: types.FrameType) -> None:
        args: dict[str, Any] = {}
        code = frame.f_code
        n = code.co_argcount + code.co_kwonlyargcount
        names = code.co_varnames[:n]
        for name in names:
            if name in frame.f_locals and _is_jsonish(frame.f_locals[name]):
                args[name] = frame.f_locals[name]
        self._trace.call(
            code.co_name,
            args=args or None,
            line=frame.f_lineno,
        )

    def _emit_assign_diffs(
        self,
        frame: types.FrameType,
        *,
        only_semantic: bool = False,
    ) -> None:
        fid = id(frame)
        prev = self._locals_by_frame.get(fid, {})
        current = _snapshot_locals(frame)
        for name, value in current.items():
            if prev.get(name) == value:
                continue
            if only_semantic and name not in _SEMANTIC_LOCALS:
                continue
            self._trace.assign(name, value, line=frame.f_lineno)
            # Unwrap TracedValue in the live frame, but never write the
            # snapshot deepcopy back — that would replace aliases with copies.
            raw = frame.f_locals.get(name)
            if _is_structure_proxy(raw):
                continue
            unwrapped = _unwrap_traced_value(raw)
            if unwrapped is not raw and name in frame.f_locals:
                frame.f_locals[name] = unwrapped
        self._locals_by_frame[fid] = current
