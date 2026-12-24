"""``sys.settrace`` backend for CPython 3.11 (ADR-0001), emitting the SAME IR v1.

It reuses every recording rule of :class:`MonitoringBackend` (registry,
encoding, identity diff, slot hints, object capture, limits, checkpoints);
only the event source differs:

=====================  ==============================================
sys.monitoring (3.12+)  settrace (3.11)
=====================  ==============================================
PY_START / PY_RESUME    ``call`` event (resume = frame already known)
LINE                    ``line`` event
BRANCH                  ``opcode`` events, enabled only on lines that
                        contain a conditional jump (``lines`` detail)
CALL (dirty marking)    static: any call-like instruction on the line
PY_RETURN / PY_YIELD    ``return`` event; yield vs return vs unwind is
                        read from the opcode at ``f_lasti``
RAISE                   ``exception`` event in the frame that raised
EXCEPTION_HANDLED       a ``line`` event after an ``exception`` event
RERAISE                 not observable: a frame that ran a handler and
                        then unwinds with no new raise is recorded as
                        ``exc.reraise`` with ``p: "reconstructed"``
PY_UNWIND               ``return`` event at a non-return opcode
=====================  ==============================================

Transparency notes (3.11 settrace, not ours to change): CPython's trace
trampoline syncs ``f_locals`` around every trace call
(``PyFrame_FastToLocals`` / ``PyFrame_LocalsToFast``); this backend never
writes ``f_locals``. If another tracer (debugger, coverage) is already
installed, this backend does not replace it: the program runs untraced and
the recording says so (``gap{reason:"unsupported"}``).
"""

from __future__ import annotations

import dis
import sys
import threading
from collections.abc import Callable
from types import FrameType
from typing import Any

from .monitoring import _LIB_CALLS, MonitoringBackend, _Frame, _get_ident, _now, is_user_file

_FALL: dict[tuple[int, int], int | None] = {}


def _fallthrough(code, off: int) -> int | None:
    """Next real instruction after ``off`` (CACHE entries are not instructions)."""
    key = (id(code), off)
    hit = _FALL.get(key, False)
    if hit is not False:
        return hit
    prev = None
    found = None
    for ins in dis.get_instructions(code):
        if prev == off:
            found = ins.offset
            break
        prev = ins.offset
    _FALL[key] = found
    return found


def _line_start(info, lineno: int) -> int | None:
    best = None
    for off, ln in info.off_line.items():
        if ln == lineno and (best is None or off < best):
            best = off
    return best


_RETURN_VALUE = dis.opmap.get("RETURN_VALUE")
_RETURN_CONST = dis.opmap.get("RETURN_CONST")  # 3.12+, unused on 3.11
_YIELD_VALUE = dis.opmap.get("YIELD_VALUE")
_PUSH_EXC_INFO = dis.opmap.get("PUSH_EXC_INFO")
_RESUME = dis.opmap.get("RESUME")


# ``sys.settrace`` reports each call to audit hooks. A hook can never be removed, so there is one,
# and it does nothing unless a session is recording.
_watched: Callable[[], None] | None = None
_auditing = False


def _on_audit(event: str, args: tuple) -> None:
    if event == "sys.settrace" and _watched is not None:
        _watched()


def _unwatch() -> None:
    global _watched
    _watched = None


def _watch(backend: SettraceBackend) -> None:
    global _watched, _auditing
    _watched = backend._hook_changing  # noqa: SLF001
    if not _auditing:
        _auditing = True
        try:
            sys.addaudithook(_on_audit)
        except Exception:  # noqa: BLE001, S110 - refused by another hook: ``stop`` still checks the end
            pass


class SettraceBackend(MonitoringBackend):
    capabilities = ["frames", "lines", "branches", "var.set", "obj.mut:reconstructed", "exceptions", "loc:statement",
                    "exc.reraise:reconstructed"]
    BACKEND_NAME = "settrace"

    def __init__(self, log, *, detail: str = "lines", max_depth: int = 3, max_items: int = 1000,
                 str_len: int = 200, max_events: int = 2_000_000, checkpoint_every: int = 4096,
                 max_bytes: int | None = None) -> None:
        super().__init__(log, detail=detail, max_depth=max_depth, max_items=max_items, str_len=str_len,
                         max_events=max_events, checkpoint_every=checkpoint_every, max_bytes=max_bytes)
        self._prev_trace = None
        self._installed = False
        self._detach_noted = False
        self._jump_lines: dict = {}
        self._handler_entries: dict = {}

    # ------------------------------------------------------------------ hooks
    def _arm(self, code) -> None:
        info = self.codes[code]
        self._jump_lines[code] = {info.off_line[o] for o in info.jumps if o in info.off_line}
        # first instruction of each except/finally handler (after PUSH_EXC_INFO): a line
        # event there means an exception reached this handler
        entries = set()
        raw = code.co_code
        # Not guarded: without these, caught exceptions would go unrecorded, so a failure
        # here has to reach the caller, which records a gap.
        for e in dis.Bytecode(code).exception_entries:  # type: ignore[attr-defined]  # 3.11+, not in typeshed
            if not e.lasti and raw[e.target] == _PUSH_EXC_INFO:
                entries.add(e.target + 2)
        self._handler_entries[code] = entries

    def _on_degrade(self) -> None:
        pass  # the line callback reads lines_on[0]; opcode tracing stops at the next line

    def _hook_changing(self) -> None:
        """The program is calling ``sys.settrace`` while the recorder's hook is not the one set: it
        was taken off and may now be put back, after which ``stop`` could not tell."""
        try:
            if (self.active and self._installed and not self._detach_noted and _get_ident() == self.owner
                    and sys.gettrace() is not self._global):
                self._detach_noted = True
                self._emit_detached()
        except Exception as exc:  # noqa: BLE001 - raising here would fail the program's call
            self._fail(exc)

    def start(self, attach_frame=None) -> bool:
        if sys.gettrace() is not None:
            self._emit("diag", "observed", level="warning", code="tracer_in_use",
                       message="another sys.settrace tracer (debugger/coverage) is active; "
                               "Algoverse does not replace it, the program runs untraced")
            self._emit("gap", "observed", reason="unsupported", scope="events",
                       detail="sys.settrace already in use by another tool")
            self.failed = True
            return False
        self._install_trace()
        import threading

        self._emit("lane.start", "observed", lane=0, kind="main", name=threading.current_thread().name,
                   native=self.owner)
        self.active = True
        if attach_frame is not None and is_user_file(attach_frame.f_code.co_filename):
            info = self.codes.get(attach_frame.f_code) or self._code_info(attach_frame.f_code)
            st = self._enter(attach_frame, info, attached=True)
            st.line = None
            attach_frame.f_trace = self._local
            attach_frame.f_trace_lines = True
        if sys.version_info[:2] == (3, 12):
            # 3.12 delivers opcode events (branches) only if some frame asked for
            # them before settrace was called; later requests are ignored.
            here = sys._getframe()
            here.f_trace_opcodes = True
            here.f_trace_opcodes = False
        sys.settrace(self._global)
        self._installed = True
        self._detach_noted = False
        _watch(self)
        # settrace has no event for a C call; the profiler does. Another tool's
        # profiler is left alone, and library calls are then not recorded.
        self._profiling = sys.getprofile() is None
        if self._profiling:
            sys.setprofile(self._profile)
        # threads started during the session: settrace is per-thread, so their user
        # code would go unrecorded silently. A probe (threading.settrace) notices the
        # first user-code call there, records it for a `gap`, and removes itself from
        # that thread. Never installed over another tool's thread hook.
        self._thread_probe_on = False
        if threading.gettrace() is None:
            threading.settrace(self._thread_probe)
            self._thread_probe_on = True
        return True

    def _profile(self, frame, event, arg):
        """``call.native`` for allowlisted methods, as sys.monitoring records them.

        A bound builtin carries its container as ``__self__``. A module function
        such as ``heapq.heappush`` does not expose its argument here, so CPython
        3.11 recordings have no call.native for those.
        """
        if event != "c_call" or not self.active:
            return
        try:
            owner = getattr(arg, "__self__", None)
            st = self.frames.get(id(frame))
            if owner is None or st is None:
                return
            method = None
            for cls in type(owner).__mro__:
                if arg.__name__ in cls.__dict__:
                    method = cls.__dict__[arg.__name__]
                    break
            name = _LIB_CALLS.get(id(method))
            if name is not None:
                self._emit("call.native", "observed", lane=0, fr=st.fr, fn=name, args=[self.enc(owner)])
                st.dirty = True
        except Exception as exc:  # noqa: BLE001 - never reaches user code
            self._fail(exc)

    def _remove_profiler(self) -> None:
        if getattr(self, "_profiling", False):
            self._profiling = False
            if sys.getprofile() == self._profile:
                sys.setprofile(None)

    def _thread_probe(self, frame, event, arg):
        try:
            if not self.active:
                sys.settrace(None)
            elif event == "call" and is_user_file(frame.f_code.co_filename):
                self.foreign_lane_seen = True
                sys.settrace(None)
        except Exception:  # noqa: BLE001 - never reaches user code
            self.foreign_lane_seen = True  # a thread that could not be judged counts as unrecorded
        return None

    def _remove_thread_probe(self) -> None:
        if getattr(self, "_thread_probe_on", False):
            self._thread_probe_on = False
            if threading.gettrace() == self._thread_probe:
                threading.settrace(None)

    def _disable_hooks(self) -> None:
        self.active = False
        if not self._installed:
            return
        if _get_ident() != self.owner:
            return  # settrace is per-thread: the owner thread uninstalls in stop()
        self._installed = False
        self._remove_profiler()
        try:
            f: FrameType | None = sys._getframe(1)  # noqa: SLF001 - clear our local hook on the live user frames
            while f is not None:
                if f.f_trace is self._local:
                    f.f_trace = None
                f = f.f_back
        except Exception:  # noqa: BLE001, S110 - teardown must not reach user code
            pass
        sys.settrace(self._prev_trace)

    def stop(self, attach_frame=None) -> None:
        if self._stop_request is not None:  # asked for while the program ran no recorded code
            self.stop_recording(*self._stop_request)
        was_active = self.active
        # settrace is per-thread, so only the traced thread can tell that the program replaced the hook.
        removed = was_active and self._installed and _get_ident() == self.owner and sys.gettrace() is not self._global
        if removed and not self._detach_noted:
            self._emit_detached()
        # After any limit the frame has not returned.
        if attach_frame is not None and self._installed and not self.failed and not self.stopped_for_limit \
                and not removed:
            st = self.frames.pop(id(attach_frame), None)
            if st is not None:
                try:
                    if st.line is not None:
                        self._mark(st)
                        self._flush(st, attach_frame)
                    self._emit("frame.exit", "observed", lane=0, fr=st.fr, how="return",
                               x={"py": {"detached": True}})
                except Exception as exc:  # noqa: BLE001
                    self._fail(exc)
        self.active = False
        _unwatch()  # holding the method would keep the whole recording alive
        self._remove_profiler()
        self._installed_force_off()
        self._remove_thread_probe()
        if not was_active:
            return
        if self.foreign_lane_seen:
            self._emit("gap", "observed", reason="unsupported", scope="lanes",
                       detail="in-scope code ran on another thread; only the calling thread is recorded")
        self._report_late_state()
        self._emit("lane.end", "observed", lane=0)

    def _installed_force_off(self) -> None:
        if self._installed:
            self._installed = False
            try:
                f: FrameType | None = sys._getframe(2)  # noqa: SLF001
                while f is not None:
                    if f.f_trace is self._local:
                        f.f_trace = None
                    f = f.f_back
            except Exception:  # noqa: BLE001, S110 - teardown must not reach user code
                pass
            sys.settrace(self._prev_trace)

    # ------------------------------------------------------------------ callbacks
    def _mark(self, st: _Frame) -> None:
        li = st.info.lines.get(st.line) if st.line is not None else None
        if li is not None and li.call:
            st.dirty = True

    def _install_trace(self) -> None:
        backend = self
        codes = self.codes
        frames = self.frames
        ev_list = self.ev
        t0 = self.t0
        lines_on = self.lines_on
        owner = self.owner
        jump_lines = self._jump_lines
        handler_entries = self._handler_entries

        def resolve_branch(st, frame, *, loose=False, confident_only=False):
            off = st.jump_off
            info = st.info
            target = info.jumps.get(off)
            if target is None:
                st.jump_off = None
                return
            fall = _fallthrough(frame.f_code, off)
            last = frame.f_lasti
            # 3.12 line events can still report the jump just taken, not the
            # instruction that was landed on. The line we arrived at is the landing.
            if last == off:
                landed = _line_start(info, frame.f_lineno)
                if landed is not None:
                    last = landed
            if last == target:
                taken = True
            elif fall is not None and last == fall:
                taken = False
            elif loose:
                taken = last != fall
            elif confident_only:
                return
            else:
                taken = False
            st.jump_off = None
            # compact form, expanded by ir.writer.expand (identical IR dict)
            ev_list.append((1, len(ev_list), _now() - t0, st.fr, info.fid, info.off_line.get(off, st.line or 1),
                            "taken" if taken else "not_taken", info.jump_if.get(off)))

        def local(frame, event, arg):
            if not backend.active:
                frame.f_trace = None
                return None
            try:
                st = frames.get(id(frame))
                if st is None or st.info.code is not frame.f_code:
                    if event == "line":
                        st = backend._attach(frame, frame.f_code)
                        if st is None:
                            return None
                    else:
                        return local
                if event == "line":
                    if st.jump_off is not None:
                        resolve_branch(st, frame)
                    if st.exc_pending is not None:
                        backend._exc_event("exc.handled", st, frame, st.exc_pending, None)
                        st.exc_pending = None
                        st.handled = True
                    elif st.handled and frame.f_lasti in handler_entries.get(frame.f_code, ()):
                        # a handler was entered with no exception event in this frame: the
                        # exception was re-raised here (3.11 has no RERAISE trace event)
                        backend._reraise_into_handler(st, frame)
                    if st.line is not None:
                        backend._mark(st)
                        st.next_line = frame.f_lineno
                        backend._flush(st, frame)
                        st.next_line = None
                    ln = frame.f_lineno
                    st.line = ln
                    if lines_on[0]:
                        ev_list.append((0, len(ev_list), _now() - t0, st.fr, st.info.fid, ln))
                        frame.f_trace_opcodes = ln in jump_lines.get(frame.f_code, ())
                    elif frame.f_trace_opcodes:
                        frame.f_trace_opcodes = False
                    if len(ev_list) >= backend.next_checkpoint or backend._stop_request is not None:
                        backend._limits()
                elif event == "opcode":
                    if st.jump_off is not None:
                        resolve_branch(st, frame)
                    if frame.f_lasti in st.info.jumps and lines_on[0]:
                        st.jump_off = frame.f_lasti
                elif backend._stop_request is not None:
                    backend._limits()
                elif event == "return":
                    backend._on_return(st, frame, arg)
                elif event == "exception":
                    backend._on_exception(st, frame, arg)
            except Exception as exc:  # noqa: BLE001 - fail open
                backend._fail(exc)  # re-raises the run timeout: that must reach user code
                frame.f_trace = None
                return None
            return local

        def global_(frame, event, arg):
            # 'call' only: a new frame (or a generator/coroutine resuming)
            if not backend.active or _get_ident() != owner:
                return None
            code = frame.f_code
            try:
                if backend._stop_request is not None:
                    backend._limits()
                    return None
                info = codes.get(code)
                if info is None:
                    if not is_user_file(code.co_filename):
                        return None
                    info = backend._code_info(code)
                caller = frame.f_back
                if caller is not None:
                    cst = frames.get(id(caller))
                    # A call can be the next event after a jump (3.12 does not
                    # always deliver the landing opcode). Record the branch
                    # before the callee's events, matching sys.monitoring.
                    if cst is not None and cst.jump_off is not None:
                        resolve_branch(cst, caller, confident_only=True)
                st = frames.get(id(frame))
                if st is not None and st.info.code is code:
                    backend._emit("frame.resume", "observed", lane=0, fr=st.fr, how="next")
                else:
                    backend._enter(frame, info)
                frame.f_trace_lines = True
                return local
            except Exception as exc:  # noqa: BLE001
                backend._fail(exc)
                return None

        self._local = local
        self._global = global_
        self._resolve_jump = resolve_branch

    def _on_return(self, st: _Frame, frame, retval) -> None:
        code = frame.f_code
        # A taken jump straight to a return has no following line/opcode event
        # on 3.12 (the base case of recursion). Monitoring already emitted it.
        resolve = getattr(self, "_resolve_jump", None)
        if st.jump_off is not None and resolve is not None:
            resolve(st, frame, loose=True)
        elif st.jump_off is not None:
            st.jump_off = None
        try:
            raw = code.co_code
            op = raw[frame.f_lasti]
            # 3.11: f_lasti is the YIELD_VALUE; 3.12+ (test aid only): the RESUME after it
            if op == _RESUME and frame.f_lasti >= 2 and raw[frame.f_lasti - 2] == _YIELD_VALUE:
                op = _YIELD_VALUE
        except Exception:  # noqa: BLE001
            op = None
        if st.line is not None:
            self._mark(st)
            self._flush(st, frame)
        if op == _YIELD_VALUE:
            st.line = None
            self._emit("frame.exit", "observed", lane=0, fr=st.fr, how="yield", v=self.enc(retval))
            return
        self.frames.pop(id(frame), None)
        if op == _RETURN_VALUE or op == _RETURN_CONST:
            self._emit("frame.exit", "observed", lane=0, fr=st.fr, how="return", v=self.enc(retval))
            return
        # exception unwind
        exc = st.exc_pending
        if exc is None and st.handled:
            # a handler ran in this frame and it exits by exception with no new raise
            # seen: CPython re-raised (bare ``raise`` / end of ``finally``). settrace
            # has no RERAISE event, so this is reconstructed, not observed.
            self._emit("exc.reraise", "reconstructed", lane=0, fr=st.fr,
                       loc={"f": st.info.fid, "l": st.info.off_line.get(frame.f_lasti, st.line or st.info.firstline)},
                       exc=dict(st.last_exc_ref or {"type": "BaseException"}))
        self._emit("frame.exit", "observed", lane=0, fr=st.fr, how="unwind")
        parent = self._parent_state(frame)
        if parent is not None:
            parent.propagating = st.last_exc_id

    def _reraise_into_handler(self, st: _Frame, frame) -> None:
        ref = dict(st.last_exc_ref or {"type": "BaseException"})
        ref.pop("args", None)
        prev = st.line
        loc = {"f": st.info.fid, "l": prev or st.info.firstline}
        self._emit("exc.reraise", "reconstructed", lane=0, fr=st.fr, loc=loc, exc=ref)
        self._emit("exc.handled", "reconstructed", lane=0, fr=st.fr,
                   loc={"f": st.info.fid, "l": frame.f_lineno}, exc=dict(ref))

    def _parent_state(self, frame):
        f = frame.f_back
        hops = 0
        while f is not None and hops < 64:
            ps = self.frames.get(id(f))
            if ps is not None:
                return ps
            f = f.f_back
            hops += 1
        return None

    def _on_exception(self, st: _Frame, frame, arg) -> None:
        try:
            _t, exc, _tb = arg
        except Exception:  # noqa: BLE001
            return
        st.last_exc_id = id(exc)
        # An exception propagated out of a traced callee is reported in this frame
        # too, at the call site, exactly as sys.monitoring's RAISE does.
        st.propagating = None
        st.exc_pending = exc
        st.handled = False
        if st.line is not None:
            self._mark(st)
            self._flush(st, frame)
        self._exc_event("exc.raise", st, frame, exc, frame.f_lasti)

    def _exc_event(self, kind: str, st: _Frame, frame, exc, off) -> None:
        from .monitoring import _EXC_ARGS

        t = type(exc)
        ref: dict[str, Any] = {"type": t.__name__ if isinstance(getattr(t, "__name__", None), str) else "BaseException"}
        mod = getattr(t, "__module__", None)
        if isinstance(mod, str):
            ref["module"] = mod
        if kind == "exc.raise":
            try:
                args = _EXC_ARGS(exc)
            except Exception:  # noqa: BLE001
                args = None
            if type(args) is tuple:
                ref["args"] = [self.enc(a) for a in args[:4]]
        info = st.info
        if off is None:
            off = frame.f_lasti
        loc = {"f": info.fid, "l": info.off_line.get(off, st.line or info.firstline)}
        if kind == "exc.raise":
            try:
                pl, pel, pc, pec = list(frame.f_code.co_positions())[off // 2]
                if pl == pel == loc["l"] and pc is not None and pec is not None and pec > pc:
                    loc["c"], loc["ec"] = pc, pec
            except Exception:  # noqa: BLE001, S110 - the column is optional detail
                pass
        if kind != "exc.handled":
            st.last_exc_ref = {k: v for k, v in ref.items() if k != "args"}
        self._emit(kind, "observed", lane=0, fr=st.fr, loc=loc, exc=ref)
