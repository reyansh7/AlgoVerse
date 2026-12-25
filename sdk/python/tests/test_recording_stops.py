"""Every way recording can stop early must leave a ``gap`` and ``complete: false``.

``--timeout T`` is the hard limit (outcome ``timeout``, exit 124). Recording itself ends
earlier, at the recording budget, so that a slow-to-trace program can still finish
untraced with its own output and exit status.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

SDK = Path(__file__).resolve().parents[1]
BACKENDS = ["settrace"] if sys.version_info < (3, 12) else ["", "settrace"]

# Loops until the tracer is gone, then ends at once: the case where the end of the run
# races with the record of why recording stopped.
UNTIL_UNTRACED = """
import sys, time

def recording():
    if hasattr(sys, "monitoring"):
        for i in range(6):
            if sys.monitoring.get_tool(i) == "algoverse":
                return True
    return sys.gettrace() is not None

n = 0
while recording():
    n += 1
    time.sleep(0.002)
print("done")
sys.exit(3)
"""


def _env(**extra: str) -> dict[str, str]:
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "NO_COLOR": "1"}
    env.pop("ALGOVERSE_RECORD_BUDGET", None)
    env.pop("ALGOVERSE_BACKEND", None)
    env.update(extra)
    return env


def _run(tmp_path: Path, source: str, *options: str, **env: str):
    (tmp_path / "prog.py").write_text(textwrap.dedent(source), encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "run.avtrace", *options, "prog.py"],
        cwd=tmp_path, env=_env(**env), capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL,
    )
    saved = tmp_path / "run.avtrace"
    assert saved.is_file(), proc.stderr
    events = [json.loads(line) for line in saved.read_text(encoding="utf-8").splitlines() if line]
    assert events[-1]["k"] == "session.end", events[-1]
    assert [e["seq"] for e in events] == list(range(len(events)))
    return proc, events


def _gaps(events: list[dict], reason: str) -> list[dict]:
    return [e for e in events if e["k"] == "gap" and e["reason"] == reason]


def _assert_cut(events: list[dict], reason: str) -> None:
    assert _gaps(events, reason), [e for e in events if e["k"] in ("gap", "session.end")]
    assert events[-1]["complete"] is False, events[-1]
    cut = events.index(_gaps(events, reason)[0])
    assert not [e for e in events[cut:] if e["k"] in ("line", "var.set", "frame.enter", "frame.exit")]


@pytest.mark.parametrize("backend", BACKENDS)
def test_the_recording_budget_ends_recording_and_lets_the_program_finish(tmp_path, backend):
    proc, events = _run(tmp_path, UNTIL_UNTRACED, "--timeout", "30",
                        ALGOVERSE_RECORD_BUDGET="0.5", ALGOVERSE_BACKEND=backend)
    assert proc.returncode == 3, proc.stderr
    assert proc.stdout == "done\n"
    assert events[-1]["outcome"] == "return"
    _assert_cut(events, "timeout")
    assert len(_gaps(events, "timeout")) == 1


def test_the_budget_defaults_to_a_margin_inside_the_timeout(tmp_path):
    proc, events = _run(tmp_path, UNTIL_UNTRACED, "--timeout", "6")  # budget 4 s
    assert proc.returncode == 3, proc.stderr
    assert proc.stdout == "done\n"
    assert events[-1]["outcome"] == "return"
    _assert_cut(events, "timeout")


def test_the_budget_applies_without_a_timeout(tmp_path):
    proc, events = _run(tmp_path, UNTIL_UNTRACED, ALGOVERSE_RECORD_BUDGET="0.5")
    assert proc.returncode == 3, proc.stderr
    _assert_cut(events, "timeout")


@pytest.mark.parametrize("handler", ["except Exception:", "except:"])
def test_a_program_that_catches_the_timeout_is_still_stopped(tmp_path, handler):
    source = f"""
    print("start", flush=True)
    n = 0
    while True:
        try:
            while True:
                n += 1
        {handler}
            pass
    """
    started = time.monotonic()
    proc, events = _run(tmp_path, source, "--timeout", "3")
    assert time.monotonic() - started < 60
    assert proc.returncode == 124, proc.stderr
    assert proc.stdout == "start\n"
    assert events[-1]["outcome"] == "timeout"
    _assert_cut(events, "timeout")


def test_a_program_blocked_in_a_native_call_is_stopped(tmp_path):
    started = time.monotonic()
    proc, events = _run(tmp_path, 'import time\nprint("start")\ntime.sleep(90)\n', "--timeout", "3")
    assert time.monotonic() - started < 60
    assert proc.returncode == 124, proc.stderr
    assert proc.stdout == "start\n"  # buffered output is not lost
    assert events[-1]["outcome"] == "timeout"
    assert events[-1]["complete"] is False
    assert _gaps(events, "timeout")


def test_a_budget_past_the_timeout_leaves_the_timeout_in_charge(tmp_path):
    proc, events = _run(tmp_path, "i = 0\nwhile True:\n    i += 1\n", "--timeout", "3",
                        ALGOVERSE_RECORD_BUDGET="100")
    assert proc.returncode == 124, proc.stderr
    assert events[-1]["outcome"] == "timeout"
    _assert_cut(events, "timeout")


def test_after_recording_stops_the_program_behaves_as_untraced(tmp_path):
    source = """
    import sys, time

    def recording():
        return any(sys.monitoring.get_tool(i) == "algoverse" for i in range(6)) if hasattr(sys, "monitoring") \\
            else sys.gettrace() is not None

    class Noisy:
        def __init__(self, name):
            self.name = name
        def __del__(self):
            print("released", self.name)

    def depth():
        n = 0
        def down():
            nonlocal n
            n += 1
            down()
        try:
            down()
        except RecursionError:
            pass
        return n

    sys.setrecursionlimit(200)
    held = [Noisy("a")]
    while recording():
        time.sleep(0.002)
    held.clear()
    print("after clear")
    print(depth() < 200, sys.getrecursionlimit() < 210)
    """
    proc, events = _run(tmp_path, source, ALGOVERSE_RECORD_BUDGET="0.5")
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == "released a\nafter clear\nTrue True\n"
    _assert_cut(events, "timeout")


@pytest.mark.parametrize("backend", BACKENDS)
def test_a_program_that_removes_the_tracer_leaves_a_gap(tmp_path, backend):
    source = """
    import sys
    total = 0
    if sys.gettrace() is not None:
        sys.settrace(None)
    else:
        for i in range(6):
            if sys.monitoring.get_tool(i) == "algoverse":
                sys.monitoring.set_events(i, 0)
                sys.monitoring.free_tool_id(i)
    for i in range(5):
        total += i
    print(total)
    """
    proc, events = _run(tmp_path, source, ALGOVERSE_BACKEND=backend)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == "10\n"
    assert events[-1]["complete"] is False, events[-1]
    assert _gaps(events, "detached")


@pytest.mark.parametrize("backend", BACKENDS)
def test_a_tracer_taken_off_and_put_back_leaves_a_gap(tmp_path, backend):
    source = """
    import sys
    seen = [1]
    hook = sys.gettrace()
    if hook is not None:
        sys.settrace(None)
        seen.append(2)
        sys.settrace(hook)
    else:
        mine = [i for i in range(6) if sys.monitoring.get_tool(i) == "algoverse"][0]
        events = sys.monitoring.get_events(mine)
        sys.monitoring.set_events(mine, 0)
        sys.monitoring.free_tool_id(mine)
        seen.append(2)
        sys.monitoring.use_tool_id(mine, "algoverse")
    print(seen)
    """
    proc, events = _run(tmp_path, source, ALGOVERSE_BACKEND=backend)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == "[1, 2]\n"
    assert events[-1]["complete"] is False, events[-1]
    assert len(_gaps(events, "detached")) == 1, events


def test_a_recorder_that_cannot_start_leaves_a_gap(monkeypatch):
    from algoverse.tracing import api, monitoring, settrace

    def boom(self, attach_frame=None):
        raise RuntimeError("no hooks today")

    backend = monitoring.MonitoringBackend if sys.version_info >= (3, 12) else settrace.SettraceBackend
    monkeypatch.setattr(backend, "start", boom)

    @api.trace(open=False, live=False)
    def work():
        return 1

    assert work() == 1
    assert api.trace.last is not None
    assert api.trace.last.complete is False
    assert [e for e in api.trace.last.events() if e["k"] == "gap"]


def test_a_timed_out_run_has_a_gap_even_if_stopping_the_recorder_failed(monkeypatch):
    from algoverse.tracing import api, monitoring

    def broken(self, seconds):
        raise RuntimeError("cannot detach")

    monkeypatch.setattr(monitoring.MonitoringBackend, "detach_for_timeout", broken)
    monkeypatch.setenv("ALGOVERSE_RECORD_BUDGET", "60")

    @api.trace(open=False, live=False, timeout=0.5)
    def slow():
        time.sleep(1.5)

    with pytest.raises(api.TraceTimeout):
        slow()
    assert api.trace.last is not None
    events = list(api.trace.last.events())
    assert events[-1]["outcome"] == "timeout" and events[-1]["complete"] is False, events[-1]
    assert any(e["k"] == "gap" and e["reason"] == "timeout" for e in events)


def test_the_next_traced_call_after_a_timeout_does_not_hang(tmp_path):
    """On 3.11 withdrawing the interrupt left the interpreter signalled, and tracing then never moved."""
    source = textwrap.dedent("""
        import time
        from algoverse import trace

        def step(i):
            return i + 1

        @trace(open=False, live=False, timeout=0.5)
        def blocked():
            step(1)
            time.sleep(1.5)

        for attempt in range(2):
            try:
                blocked()
            except TimeoutError:
                print("raised", flush=True)

        with trace(open=False, live=False):
            step(1)
        print("done", flush=True)
    """)
    done = subprocess.run([sys.executable, "-c", source], cwd=tmp_path, env=_env(), capture_output=True, text=True,
                          timeout=60, stdin=subprocess.DEVNULL)
    assert (done.returncode, done.stdout) == (0, "raised\nraised\ndone\n"), done.stderr
