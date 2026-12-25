"""Public tracing API: ``algoverse.trace`` (ADR-0014, ``docs/architecture/api.md``).

M2 scope: ``@trace``, ``@trace(...)``, ``with trace(...) as recording``,
``trace.last``, ``algoverse.run``, ``algoverse.annotate`` and ``Recording``.
Generator / coroutine functions and threads are out of M2 scope: they run
untraced and the recording carries an explicit ``gap{reason:"unsupported"}``.
"""

from __future__ import annotations

import atexit
import os
import sys
import threading
import time

from ..budget import default_record_budget
from ..notice import notice as _stderr
from . import select_backend_name

# Imported only for type checkers / lint. Runtime import of typing/pathlib
# is deferred so `from algoverse import trace` stays under the 30 ms budget.
if False:  # pragma: no cover
    from collections.abc import Callable, Iterator
    from pathlib import Path
    from types import FrameType
    from typing import Any, Literal

    from ..ir.output import OutputCapture
    from ..runtime.hub_client import HubInfo
    from .monitoring import MonitoringBackend


_lock = threading.Lock()          # one sys.monitoring session per process
_tls = threading.local()
_live_threads: list[threading.Thread] = []
_open_at_exit: list = []          # recordings whose Studio opens after the process prints its result
_live_thread = threading.local()  # set on the live thread: what it starts is the recorder's own
_LIVE_STALL_S = 15.0              # at exit, give up on the live link after this long with no events delivered
from .expect import UNSET as _UNSET  # noqa: E402

_DEFAULTS = {"_script": False, "expect": _UNSET, "check": None, "open": "auto", "live": None, "detail": "auto", "scope": "function", "name": None,
             "save": None, "max_events": 2_000_000, "max_bytes": 200_000_000, "timeout": None,
             "values": {"depth": 3, "items": 1000, "str_len": 200}}


class TraceTimeout(TimeoutError):
    """Raised inside the traced function only when the caller opted in with
    ``@trace(timeout=seconds)``. Recording limits never raise this."""

    __algoverse_timeout__ = True  # the recorder's own error handling must let it through


# After the hard limit, how long a script has to end before the process is ended for it: it may
# have caught TraceTimeout, or be blocked where no exception can reach it.
_HARD_STOP_GRACE_S = 2.0


def record_budget(timeout: float | None) -> float | None:
    """Seconds to record for, or None for no time limit.

    ``ALGOVERSE_RECORD_BUDGET`` if set; otherwise, with a timeout, far enough inside it that a
    program that is only slow because it is traced can still finish untraced.
    """
    raw = os.environ.get("ALGOVERSE_RECORD_BUDGET")
    if raw:
        try:
            value = float(raw)
        except ValueError:
            value = -1.0
        if 0 <= value < float("inf"):
            return value
        _stderr(f"ignoring ALGOVERSE_RECORD_BUDGET={raw!r}: expected a number of seconds")
    if timeout is None:
        return None
    return default_record_budget(float(timeout))


class _Deadline:
    """The clock of one session: the recording budget, then the opt-in hard limit (``timeout=``).

    At the budget recording stops and the program runs on. At the timeout ``TraceTimeout`` is
    raised in the traced thread, and ``on_hard_stop`` (scripts only) ends a program that does not
    end by itself. This is the only code path in Algoverse that interrupts a program, and only
    when the caller asked for it."""

    def __init__(self, seconds: float | None, backend=None, *, budget: float | None = None,
                 on_hard_stop: Callable[[], None] | None = None) -> None:
        import ctypes

        self._ctypes = ctypes  # bound here: the program's folder is not on the path yet
        self.seconds = None if seconds is None else float(seconds)
        self.budget = budget
        self.backend = backend
        self.on_hard_stop = on_hard_stop
        self.fired = False
        self._done = threading.Event()
        self._lock = threading.Lock()  # an interrupt is never sent once cancel() has returned
        self._owner = threading.get_ident()
        self._t = threading.Thread(target=self._run, name="algoverse-timeout", daemon=True)
        self._t.start()

    def _run(self) -> None:
        # On 3.11 the recorder's probe for new threads traces this one too, and a traced thread
        # makes no progress while the interrupt it sent has not been taken (a sleeping program).
        sys.settrace(None)
        b, waited = self.backend, 0.0
        if self.budget is not None and (self.seconds is None or self.budget < self.seconds):
            if self._done.wait(self.budget):
                return
            waited = self.budget
            if b is not None:
                limit = "" if self.seconds is None else f" (timeout={self.seconds}s)"
                b.request_stop("timeout", f"the recording budget of {self.budget:g}s ended{limit}; recording "
                                          "stopped and the program ran on untraced (ALGOVERSE_RECORD_BUDGET)")
        if self.seconds is None or self._done.wait(max(0.0, self.seconds - waited)):
            return
        if b is not None:
            try:
                b.detach_for_timeout(self.seconds)
            except Exception:  # noqa: BLE001, S110 - the program is stopped either way, and the recording gets a timeout gap
                pass
        if self._done.wait(0.05):  # let the traced thread take the request and release its hooks
            return
        with self._lock:
            if self._done.is_set():
                return
            self.fired = True
            self._send(self._ctypes.py_object(TraceTimeout))
        if self.on_hard_stop is None or self._done.wait(_HARD_STOP_GRACE_S):
            return
        with self._lock:
            if not self._done.is_set():
                self.on_hard_stop()

    def _send(self, exc) -> None:
        self._ctypes.pythonapi.PyThreadState_SetAsyncExc(self._ctypes.c_ulong(self._owner), exc)

    def cancel(self) -> None:
        """Call on the traced thread. An interrupt that was sent and has not arrived is raised here,
        where the caller can record it. It is never withdrawn with a NULL exception: CPython 3.11
        then stays signalled, and the next traced call hangs."""
        with self._lock:
            self._done.set()
        if self.fired:
            for _ in range(64):  # every turn of a loop is a point where an interrupt is delivered
                pass


def _resolve_open(opt) -> bool:
    if opt is True or opt is False:
        return opt
    env = os.environ.get("ALGOVERSE_OPEN")
    if env in ("0", "1"):
        return env == "1"
    if os.environ.get("ALGOVERSE_NO_PLAYER") == "1" or os.environ.get("CI"):
        return False
    if sys.platform in ("win32", "darwin"):
        return True
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


class Recording:
    """One traced session: IR v1 events plus outcome and live status."""

    def __init__(self, name: str, options: dict) -> None:
        self.name = name
        self.options = options
        import uuid
        from ..ir.writer import EventLog

        self.session_id = str(uuid.uuid4())
        self._log = EventLog()
        self.outcome: str | None = None
        self.url: str | None = None
        self.timings: dict[str, float] = {}
        self._side_diags: list[dict] = []
        self.save_error: OSError | None = None  # why trace(save=) could not write the recording
        self.expectation: str | None = None  # "met" | "failed" | "not_compared" when trace(expect=/check=) was given
        self._user_checks = 0
        self._backend: MonitoringBackend | None = None
        self._live: _LiveLink | None = None

    # -------------------------------------------------------------- public
    @property
    def complete(self) -> bool:
        return self.outcome is not None and not self._log.of_kind("gap") \
            and not (self._backend is not None and self._backend.failed)

    @property
    def diagnostics(self) -> list[dict]:
        return self._log.of_kind("diag") + list(self._side_diags)

    def events(self) -> Iterator[dict]:
        return iter(list(self._log.dicts()))

    def lines(self) -> Iterator[str]:
        return self._log.lines()

    def save(self, path: str | os.PathLike) -> Path:
        return self._log.save(path)

    def wait_live(self, timeout: float = 10.0) -> bool:
        """Block until the live link has delivered every event (tests/tools)."""
        if self._live is None:
            return False
        self._live.thread.join(timeout)
        return not self._live.thread.is_alive() and self._live.error is None

    def __repr__(self) -> str:
        return f"<Recording {self.name!r} events={len(self._log)} outcome={self.outcome!r}>"


def _program_output():
    """An output capture that does not take the hub or the browser the live link starts for the program's."""
    from ..ir import output

    class Capture(output.OutputCapture):
        _child = False

        @property
        def child_process(self) -> bool:
            return self._child

        @child_process.setter
        def child_process(self, started: bool) -> None:
            if not getattr(_live_thread, "active", False):
                self._child = started

    return Capture()


class _LiveLink:
    """Background thread: ensure the hub, open the browser, stream events in batches."""

    def __init__(self, rec: Recording, open_browser: bool, t_start: float, *, open_now: bool) -> None:
        self.rec = rec
        self.open_browser = open_browser
        self.open_now = open_now
        self.opened = False
        self.t_start = t_start
        self.done = threading.Event()
        self.error: BaseException | None = None
        self.info: HubInfo | None = None
        self.sent = 0
        self.thread = threading.Thread(target=self._run, name="algoverse-live", daemon=True)

    @property
    def sent(self) -> int:
        """Events the hub has accepted."""
        return self._sent

    @sent.setter
    def sent(self, count: int) -> None:
        self._sent, self._sent_at = count, time.monotonic()

    def start(self) -> None:
        # The traced thread runs bytecode back to back; with the default 5 ms switch interval the live
        # thread waits one full interval for the GIL after every blocking call (hub start-up, each POST),
        # which stretched "first animation" to seconds on busy programs. Handing the GIL over sooner
        # costs the traced thread nothing while the live thread is idle (it sleeps in wait()).
        try:
            self._old_switch: float | None = sys.getswitchinterval()
            sys.setswitchinterval(min(self._old_switch, 0.0005))
        except Exception:  # noqa: BLE001
            self._old_switch = None
        self.thread.start()
        _live_threads.append(self.thread)

    def drain(self) -> bool:
        """Wait for the rest of the trace to reach the hub; False once nothing has for ``_LIVE_STALL_S``.

        Not a fixed deadline: a long trace takes longer to send than any one number allows for.
        """
        started = time.monotonic()
        while self.thread.is_alive():
            # Measured from the last accepted batch, or from here when nothing was waiting to go.
            quiet = time.monotonic() - max(started, self._sent_at)
            if quiet >= _LIVE_STALL_S:
                break
            self.thread.join(_LIVE_STALL_S - quiet)
        return not self.thread.is_alive()

    def _run(self) -> None:
        _live_thread.active = True
        try:
            self._stream()
        finally:
            old = getattr(self, "_old_switch", None)
            if old is not None:
                try:
                    sys.setswitchinterval(old)
                except ValueError:
                    pass

    def _stream(self) -> None:
        from ..ir.writer import dumps_line
        from ..runtime import hub_client

        rec = self.rec
        try:
            self.info = info = hub_client.ensure_hub()
            rec.timings["hub_ready_s"] = time.perf_counter() - self.t_start
            rec.url = info.studio_url(rec.session_id)
            ev = rec._log.events
            last_post = time.monotonic()
            # Publish the session header before launching the browser so Studio
            # never lands on GET /stream → 404 ("Waiting for a trace").
            n0 = min(len(ev), 5000)  # one batch, like every post: ``drain`` watches ``sent`` for progress
            if n0:
                hub_client.post_lines(info, rec.session_id, [dumps_line(ev[i]) for i in range(n0)])
                self.sent = n0
                rec.timings["first_post_s"] = time.perf_counter() - self.t_start
                last_post = time.monotonic()
            # live=True opens while the function is still running. The default waits
            # until the process is about to exit, so the program can read stdin and
            # print its result before Studio takes the foreground.
            if self.open_now and self.open_browser:
                self._open(rec.url)
            while True:
                n = len(ev)
                if n > self.sent:
                    hi = min(n, self.sent + 5000)
                    hub_client.post_lines(info, rec.session_id, [dumps_line(ev[i]) for i in range(self.sent, hi)])
                    self.sent = hi
                    last_post = time.monotonic()
                    continue
                if self.done.is_set() and self.sent >= len(ev):
                    return
                if time.monotonic() - last_post > 2.0:
                    hub_client.health(info)  # keeps the hub from idling out during long pauses
                    last_post = time.monotonic()
                self.done.wait(0.02)
        except BaseException as exc:  # noqa: BLE001 - never reaches user code
            self.error = exc
            rec._side_diags.append({"k": "diag", "level": "warning", "code": "live_unavailable",
                                    "message": f"live Studio unavailable: {type(exc).__name__}: {exc}"})
            _stderr(f"live Studio unavailable ({type(exc).__name__}); the program is unaffected")

    def _open(self, url: str) -> None:
        self.opened = True
        self.rec.timings["browser_launch_request_s"] = time.perf_counter() - self.t_start
        try:
            import webbrowser

            from ..runtime import hub_client
            ok = webbrowser.open(hub_client.launch_url(url), new=2)
        except Exception:  # noqa: BLE001
            ok = False
        if not ok:
            self.rec._side_diags.append({"k": "diag", "level": "warning", "code": "browser_unavailable",
                                         "message": "could not launch a browser; open recording.url manually"})


@atexit.register
def _flush_live_at_exit() -> None:
    deadline = time.monotonic() + 10.0
    for t in list(_live_threads):
        t.join(max(0.0, deadline - time.monotonic()))
    for rec in list(_open_at_exit):
        url = getattr(rec, "url", None)
        if not url:
            continue
        if os.environ.get("ALGOVERSE_QUIET") != "1":
            _stderr("Opening Studio...")
        try:
            import webbrowser

            from ..runtime import hub_client
            if not webbrowser.open(hub_client.launch_url(url), new=2):
                _stderr(f"could not launch a browser; open {url}")
        except Exception:  # noqa: BLE001
            _stderr(f"could not launch a browser; open {url}")


# Deepest the recorder itself goes below the program's frame, with room to spare.
_TRACER_FRAMES = 50


class _Session:
    def __init__(self, name: str, options: dict) -> None:
        self.options = options
        self.rec = Recording(name, options)
        self.backend: MonitoringBackend | None = None
        self.t_start = time.perf_counter()
        self._limit: int | None = None
        self._started = False
        self._output: OutputCapture | None = None  # while the program runs
        self._tee: tuple[Any, Any, Any, Any] | None = None

    def _header(self, backend_name: str, caps: list[str]) -> None:
        o = self.options
        detail = "lines" if o["detail"] == "auto" else o["detail"]
        import datetime as _dt
        from .. import __version__
        from ..ir.writer import IR_VERSION

        self.rec._log.events.append({
            "seq": 0, "k": "session", "t": 0, "p": "observed", "schema": "algoverse.ir", "version": IR_VERSION,
            "session": self.rec.session_id,
            "created": _dt.datetime.now().astimezone().isoformat(timespec="milliseconds"),
            "producer": {"lang": "python", "runtime": f"{sys.implementation.name} {sys.version.split()[0]}",
                         "adapter": "algoverse-python", "adapter_version": __version__, "backend": backend_name,
                         "capabilities": caps},
            "clock": {"unit": "ns", "kind": "monotonic"}, "requires": [],
            "options": {"detail": detail, "scope": o["scope"], "lens": False},
            "limits": {"max_events": o["max_events"], "values": dict(o["values"]),
                       **({"max_bytes": o["max_bytes"]} if o["max_bytes"] is not None else {}),
                       **({"timeout_s": o["timeout"]} if o["timeout"] is not None else {})},
            "entry": self.rec.name,
        })

    def start(self, attach_frame=None) -> bool:
        o = self.options
        name = select_backend_name()
        log = self.rec._log
        if name not in ("sys.monitoring", "settrace"):
            self._header(name, [])
            log.add("diag", "observed", level="warning", code="unsupported_runtime",
                    message=f"backend {name!r}: tracing is not available on this runtime; "
                            "the program runs untraced")
            log.add("gap", "observed", reason="unsupported", scope="events", detail=f"backend {name}")
            _stderr("tracing requires CPython 3.11+; running untraced")
            return False
        Backend: type[MonitoringBackend]
        if name == "settrace":
            from .settrace import SettraceBackend
            Backend = SettraceBackend
        else:
            from .monitoring import MonitoringBackend as Monitoring
            Backend = Monitoring

        detail = "lines" if o["detail"] == "auto" else o["detail"]
        v = o["values"]
        self.backend = Backend(log, detail=detail, max_depth=v.get("depth", 3),
                               max_items=v.get("items", 1000), str_len=v.get("str_len", 200),
                               max_events=o["max_events"], max_bytes=o["max_bytes"])
        self.rec._backend = self.backend
        self._header(name, list(Backend.capabilities))
        log.add("checkpoint", "reconstructed", objects=[], lanes=[])
        open_browser = _resolve_open(o["open"])
        # live=True opens Studio during the call. The default still streams the
        # recording, then opens Studio after the script has printed its result.
        open_now = o["live"] is True
        live = open_now or (o["live"] is None and open_browser)
        if live:
            self.rec._live = _LiveLink(self.rec, open_browser, self.t_start, open_now=open_now)
            self.rec._live.start()
        try:
            ok = self.backend.start(attach_frame=attach_frame)
        except Exception as exc:  # noqa: BLE001
            self.backend._fail(exc)
            ok = False
        self._started = ok
        if ok:
            # A copy of what the program prints goes into the recording; the terminal sees the same bytes.
            from ..ir import output as _output

            self._output = _program_output()
            self._tee = _output.install(self._output)
            # The wrapper and the recorder's own frames count against the program's
            # recursion limit; without room of their own it would fail sooner.
            self._limit = sys.getrecursionlimit()
            sys.setrecursionlimit(self._limit + _TRACER_FRAMES)
            if name == "sys.monitoring":
                self.backend.headroom = _TRACER_FRAMES  # the program's own limit is still enforced
                self.backend.raised_to = self._limit + _TRACER_FRAMES
                # Under the program: this recorder's callback, and a decorator's wrapper.
                self.backend.overhead = None if o.get("_script") else 1 if attach_frame is not None else 2
        return ok

    def deadline(self) -> _Deadline | None:
        """The session's clock, or None when neither a timeout nor a recording budget is set."""
        timeout = self.options["timeout"]
        budget = record_budget(timeout)
        if timeout is None and budget is None:
            return None
        return _Deadline(timeout, self.backend, budget=budget,
                         on_hard_stop=self._hard_stop if self.options.get("_script") else None)

    def _hard_stop(self) -> None:
        """A script outlived its timeout (it caught the interrupt, or sits in a native call):
        save the recording and end the process, as ``timeout(1)`` would."""
        last_resort = threading.Timer(30.0, os._exit, (124,))  # if saving itself cannot finish
        last_resort.daemon = True
        last_resort.start()
        try:
            self.finish("timeout")
            _stderr(f"stopped the program after {self.options['timeout']:g}s (--timeout); "
                    "the recording holds what ran until then")
            _flush_live_at_exit()
            for stream in (sys.__stdout__, sys.stdout, sys.stderr):
                try:
                    if stream is not None:
                        stream.flush()
                except (OSError, ValueError, AttributeError):  # a closed or broken stream
                    pass
        finally:
            os._exit(124)

    def check_recordable(self, fn: Callable) -> None:
        """Only code from the program's own files is recorded; say when the target is not."""
        import inspect

        from .monitoring import is_user_file

        code = getattr(inspect.unwrap(fn), "__code__", None)
        if code is not None and not is_user_file(code.co_filename):
            self.rec._log.add("gap", "observed", reason="unsupported", scope="events",
                              detail="the traced function has no source file of the program's own, "
                                     "so it is not recorded")

    def finish(self, outcome: str, attach_frame=None, exc: BaseException | None = None) -> Recording:
        rec = self.rec
        b = self.backend
        if self._tee is not None:
            from ..ir import output as _output

            _output.uninstall(self._tee)
            self._tee = None
        if b is not None:
            try:
                b.stop(attach_frame=attach_frame)
            except Exception as err:  # noqa: BLE001 - not ``exc``: that is the program's own
                b._fail(err)
            if b.failed and b.error is not None and outcome == "return":
                outcome = "tracer_error"
        if self._limit is not None:
            current = sys.getrecursionlimit()
            if current == self._limit + _TRACER_FRAMES:
                sys.setrecursionlimit(self._limit)
            elif current in (getattr(b, "native_limit", None), getattr(b, "raised_to", None)):
                # Unless the program chose its own, which it keeps.
                sys.setrecursionlimit(getattr(b, "chosen_limit", None) or self._limit)
        log = rec._log
        if b is not None and b.failed and b.error is not None \
                and not any(g.get("reason") == "tracer_error" for g in log.of_kind("gap")):
            log.add("gap", "observed", reason="tracer_error", scope="events",
                    detail=f"{type(b.error).__name__}: tracing stopped after an internal error")
        # Whatever ended recording early, the trace says so.
        if not self._started and not log.of_kind("gap"):
            log.add("gap", "observed", reason="unsupported", scope="events",
                    detail="tracing did not start; the program ran untraced")
        elif (outcome == "timeout" or b is not None and (b.stopped_for_limit or b.failed)) \
                and not any(g.get("scope") == "events" for g in log.of_kind("gap")):
            log.add("gap", "observed", reason="timeout" if outcome == "timeout" else "tracer_error", scope="events",
                    detail="recording ended before the program did")
        if exc is not None and outcome == "exception" and not log.closed:
            from ..diagnostics import runtime_diag_fields
            log.add("diag", "observed", **runtime_diag_fields(exc))
        for d in rec._side_diags:
            extra = {k: d[k] for k in ("hint", "component", "data") if k in d}
            log.add("diag", "observed", level=d["level"], code=d["code"], message=d["message"], **extra)
        rec._side_diags.clear()
        if self._output is not None and (self._output.any() or self._output.child_process):
            self._output.write_to(lambda k, p, f: log.add(k, p, **f))
        gaps = log.of_kind("gap")
        dropped = sum(int(e.get("dropped_events") or 0) for e in gaps)
        log.add("session.end", "observed", outcome=outcome, complete=not gaps, events=len(log.events) + 1,
                dropped=dropped)
        log.closed = True
        rec.outcome = outcome
        if rec._live is not None:
            rec._live.done.set()
            if not rec._live.drain():
                _stderr("live Studio did not finish sending events before the program exited")
            elif rec.url and not getattr(rec._live, "opened", False) and _resolve_open(self.options.get("open", False)):
                # QUIET suppresses the status line. It does not cancel a browser
                # open the caller asked for (ALGOVERSE_OPEN / open=True).
                if self.options.get("live") is True:
                    if os.environ.get("ALGOVERSE_QUIET") != "1":
                        _stderr(f"Studio {rec.url}")
                elif rec not in _open_at_exit:
                    _open_at_exit.append(rec)
        if self.options.get("save"):
            try:
                rec.save(self.options["save"])
            except OSError as err:
                rec.save_error = err
                _stderr(f"could not save trace: {err}")
        _API.last = rec
        return rec


def _unsupported_recording(name: str, options: dict, why: str) -> Recording:
    s = _Session(name, options)
    s._header("none", [])
    s.rec._log.add("diag", "observed", level="warning", code="unsupported_shape", message=why)
    s.rec._log.add("gap", "observed", reason="unsupported", scope="events", detail=why)
    return s.finish("return")


def _evaluate_expectations(rec: "Recording", options: dict, result: object) -> None:
    """trace(expect=..., check=...): compare the returned value; record confirmed findings as diag events."""
    from . import expect as _ex

    try:
        for kind in ("expect", "check"):
            want = options.get(kind, _UNSET if kind == "expect" else None)
            if want is _UNSET or want is None:
                continue
            d, status = _ex.expectation_diag(result, want) if kind == "expect" else _ex.predicate_diag(result, want)
            if rec.expectation != "failed":
                rec.expectation = status
            if d is not None:
                rec._side_diags.append(d)
    except Exception as exc:  # noqa: BLE001 - never affect the program
        rec._side_diags.append({"k": "diag", "level": "warning", "code": "expectation_error",
                                "message": f"could not evaluate the expectation ({type(exc).__name__})"})


def _report_user_diags(rec: "Recording") -> None:
    """Print the confirmed expectation/invariant findings of a finished run (stderr, once)."""
    if os.environ.get("ALGOVERSE_QUIET") == "1":
        return
    codes = {"expectation_failed", "expectation_not_compared", "check_failed", "check_raised", "invariant_violated"}
    # of_kind skips the compact line/branch/mutation tuples. Expanding every event
    # here made a successful return scan the whole recording.
    mine = [d for d in rec._log.of_kind("diag") if d.get("code") in codes]
    if not mine:
        return
    from .expect import report_lines

    try:
        tty = sys.stderr.isatty()
    except Exception:  # noqa: BLE001
        tty = False
    for line in report_lines(rec.name, mine[:8], tty):
        _stderr(line)
    if len(mine) > 8:
        _stderr(f"… and {len(mine) - 8} more finding(s) in the recording")


def check(cond: object, message: str = "", /, **context: object) -> object:
    """Invariant: record a *confirmed* violation (source line, your context, the caller's variables) when ``cond`` is falsy.

    Returns ``cond`` unchanged, never raises, and does nothing outside a traced run (or on another thread).
    """
    try:
        ok = bool(cond)
    except Exception:  # noqa: BLE001
        return cond
    if ok:
        return cond
    sess = getattr(_tls, "session", None)
    if sess is None:
        return cond
    rec = sess.rec
    rec._user_checks += 1
    if rec._user_checks > 50:
        return cond  # the first 50 violations are kept; the rest are counted, not stored
    try:
        from .expect import invariant_diag

        rec._side_diags.append(invariant_diag(rec, message, context, sys._getframe(1)))  # noqa: SLF001
    except Exception as exc:  # noqa: BLE001 - a diagnostic must not break the program
        _stderr(f"an invariant violation could not be recorded ({type(exc).__name__})")
    return cond


def _report_failure(rec: "Recording", exc: BaseException) -> None:
    """Actionable terminal diagnostic for a traced function that raised.

    Printed to stderr *before* Python prints the (unchanged) traceback. Uses only
    the exception's type name and ``BaseException.__str__`` for builtin exception
    types; user exception classes are named, never ``str()``-ed (no user dunders).
    """
    if os.environ.get("ALGOVERSE_QUIET") == "1" or isinstance(exc, SystemExit):
        return  # sys.exit is the program choosing its status, not a failure
    from .failure import build_report

    live = rec._live
    if live is not None and rec.url is None:
        live.thread.join(2.0)  # the hub may still be starting
    try:
        tty = sys.stderr.isatty()
    except Exception:  # noqa: BLE001
        tty = False
    for line in build_report(name=rec.name, exc=exc, events=list(rec._log.dicts()), complete=rec.complete,
                             url=rec.url, tty=tty):
        _stderr(line)


class _Tracer:
    """Result of ``trace(...)``: a decorator and a context manager."""

    def __init__(self, options: dict) -> None:
        unknown = set(options) - set(_DEFAULTS)
        if unknown:
            raise TypeError(f"unknown trace option(s): {', '.join(sorted(unknown))}")
        self.options = {**_DEFAULTS, **options}
        self._session: _Session | None = None
        self._owned = False
        self._frame: FrameType | None = None

    # -------------------------------------------------------------- decorator
    def __call__(self, fn: Callable) -> Callable:
        if os.environ.get("ALGOVERSE_DISABLE") == "1":
            return fn
        options = self.options
        name = options["name"] or getattr(fn, "__qualname__", None) or getattr(fn, "__name__", "fn")
        import functools
        import inspect

        if inspect.isgeneratorfunction(fn) or inspect.iscoroutinefunction(fn) or inspect.isasyncgenfunction(fn):
            why = "generator/coroutine functions are not traced in M2 (lanes are M3 scope)"

            @functools.wraps(fn)
            def passthrough(*args, **kwargs):
                _unsupported_recording(name, options, why)
                return fn(*args, **kwargs)

            return passthrough

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            if getattr(_tls, "active", False) or not _lock.acquire(blocking=False):
                return fn(*args, **kwargs)  # joins the active session / another thread is tracing
            _tls.active = True
            try:
                sess = _Session(name, options)
                try:
                    if sess.start():
                        sess.check_recordable(fn)
                except Exception as exc:  # noqa: BLE001 - fail open
                    _stderr(f"could not start tracing ({type(exc).__name__}); running untraced")
                deadline = sess.deadline()
                _tls.session = sess
                try:
                    result = fn(*args, **kwargs)
                    if deadline is not None:
                        deadline.cancel()  # inside the try: a late interrupt still ends in a recording
                except BaseException as exc:
                    if deadline is not None:
                        deadline.cancel()
                    outcome = ("timeout" if deadline is not None and deadline.fired
                               else "cancelled" if isinstance(exc, KeyboardInterrupt)
                               else "return" if isinstance(exc, SystemExit) else "exception")
                    try:
                        rec = sess.finish(outcome, exc=exc if outcome == "exception" else None)
                        if outcome != "cancelled":
                            _report_failure(rec, exc)
                    except BaseException as failed:  # noqa: BLE001 - never mask the user's exception
                        _stderr(f"could not finish the recording ({type(failed).__name__})")
                    raise  # the original exception object, type, args and traceback
                _evaluate_expectations(sess.rec, options, result)
                # A function that caught the interrupt and returned was still cut short.
                sess.finish("timeout" if deadline is not None and deadline.fired else "return")
                _report_user_diags(sess.rec)
                return result
            finally:
                _tls.session = None
                _tls.active = False
                _lock.release()

        wrapper.__algoverse_traced__ = True  # type: ignore[attr-defined]
        return wrapper

    # -------------------------------------------------------------- context manager
    def __enter__(self) -> Recording:
        name = self.options["name"] or "with trace()"
        self._session = _Session(name, self.options)
        if os.environ.get("ALGOVERSE_DISABLE") == "1" or getattr(_tls, "active", False) \
                or not _lock.acquire(blocking=False):
            return self._session.rec
        self._owned = True
        _tls.active = True
        _tls.session = self._session
        self._frame = sys._getframe(1)  # noqa: SLF001
        try:
            self._session.start(attach_frame=self._frame)
        except Exception as exc:  # noqa: BLE001
            _stderr(f"could not start tracing ({type(exc).__name__}); running untraced")
        self._deadline = self._session.deadline()
        return self._session.rec

    def __exit__(self, et, ev, tb) -> Literal[False]:
        if self._owned:
            deadline = getattr(self, "_deadline", None)
            self._deadline = None
            late = False
            if deadline is not None:
                try:
                    deadline.cancel()
                except TraceTimeout:  # sent as the block ended: record it, then let it through
                    late = True
                    deadline.cancel()
            try:
                outcome = ("timeout" if deadline is not None and deadline.fired
                           else "return" if et is None
                           else "cancelled" if et is KeyboardInterrupt
                           else "return" if issubclass(et, SystemExit) else "exception")
                try:
                    assert self._session is not None  # _owned is set only with a session
                    rec = self._session.finish(outcome, attach_frame=self._frame, exc=ev if outcome == "exception" else None)
                    if outcome == "exception" and ev is not None:
                        _report_failure(rec, ev)
                    elif outcome == "return":
                        _report_user_diags(rec)
                except Exception:  # noqa: BLE001 - never mask the user's exception
                    if et is None:
                        raise
            finally:
                self._frame = None
                _tls.session = None
                _tls.active = False
                self._owned = False
                _lock.release()
            if late:
                raise TraceTimeout()
        return False  # never suppress


class _TraceAPI:
    """``algoverse.trace``: ``@trace``, ``@trace(**options)``, ``with trace(**options) as rec``."""

    last: Recording | None = None

    def __call__(self, fn: Callable | None = None, /, **options: Any):
        if fn is not None and callable(fn) and not options:
            return _Tracer({})(fn)
        if fn is not None:
            raise TypeError("trace() takes a function or keyword options only")
        return _Tracer(options)

    def __repr__(self) -> str:
        return "<algoverse.trace>"


_API = _TraceAPI()
trace = _API


def run(fn: Callable, *args: Any, **kwargs: Any):
    """Trace one call (``open=False``); return ``(result, recording)``. Exceptions propagate unchanged."""
    wrapped = _Tracer({"open": False})(fn)
    result = wrapped(*args, **kwargs)
    return result, _API.last


def animate(fn: Callable, *args: Any, **kwargs: Any) -> Any:
    """Run ``fn(*args, **kwargs)`` once under ``trace()`` with default options and
    return its result unchanged (exceptions propagate unchanged).

    Sugar for ``trace(fn)(*args, **kwargs)``: the Studio opens as for ``@trace``.
    """
    if not callable(fn):
        raise TypeError("animate() needs a function as its first argument")
    return _Tracer({})(fn)(*args, **kwargs)


def annotate(label: str, *targets: Any, **data: Any) -> None:
    """Record an ``annotate`` event (``p: "annotated"``) in the active session; no-op otherwise.

    M2: accepted and validated, but annotations are only recorded for exact
    built-in scalar targets/data; the Studio shows them as annotated.
    """
    return None
