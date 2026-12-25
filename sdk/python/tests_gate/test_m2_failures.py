"""M2: failures, limits and the opt-in timeout policy on the ``trace`` path.

Real CPython execution only. Exceptions must reach the caller unchanged
(type, object identity, args, traceback); limits only reduce recording.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import time
import traceback
from pathlib import Path

import pytest

from _ir import materialise, replay, validate_lines

pytestmark = [pytest.mark.trace_m2,
              pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+ (settrace on 3.11, sys.monitoring on 3.12+)")]
ROOT = Path(__file__).resolve().parents[3]
SDK = ROOT / "sdk" / "python"


def _load(name: str):
    path = ROOT / "examples" / "m2" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"m2f_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


def _last():
    from algoverse import trace

    return trace.last, list(trace.last.events())


def _vals(args):
    return [(a["t"], a.get("v")) for a in args]


# ------------------------------------------------------------------ exceptions
@pytest.mark.parametrize("name, exc_type, call", [
    ("failing_index", IndexError, lambda m: m.pairwise_gaps([3, 8, 9, 15, 22])),
    ("failing_zero", ZeroDivisionError, lambda m: m.bucket_means([4, 9, 14, 6, 11, 21], 5)),
])
def test_failing_examples_raise_the_original_exception_and_keep_history(name, exc_type, call):
    mod = _load(name)
    with pytest.raises(exc_type) as ei:
        call(mod)
    rec, ev = _last()
    assert rec.outcome == "exception"
    assert validate_lines(ev) == []
    end = ev[-1]
    assert end["k"] == "session.end" and end["outcome"] == "exception" and end["complete"] is True
    raises = [e for e in ev if e["k"] == "exc.raise"]
    assert raises and raises[-1]["exc"]["type"] == exc_type.__name__
    assert _vals(raises[-1]["exc"]["args"]) == [("str", str(ei.value))]
    exits = [e for e in ev if e["k"] == "frame.exit"]
    assert exits[-1]["how"] == "unwind"
    assert all(e.get("p") != "inferred" for e in ev)
    tb = traceback.extract_tb(ei.value.__traceback__)
    assert tb[-1].filename.endswith(f"{name}.py")


def test_exception_object_identity_type_args_preserved():
    from algoverse import trace

    made = {}

    class Custom(ValueError):
        def __str__(self):  # must never be called by Algoverse
            raise AssertionError("Algoverse called a user dunder")

    @trace
    def boom(xs):
        xs.append(1)
        made["e"] = Custom("bad", 42)
        raise made["e"]

    data: list[int] = []
    with pytest.raises(Custom) as ei:
        boom(data)
    assert ei.value is made["e"]
    assert type(ei.value) is Custom and ei.value.args == ("bad", 42)
    assert data == [1]
    rec, ev = _last()
    exc = [e for e in ev if e["k"] == "exc.raise"][-1]["exc"]
    assert exc["type"] == "Custom" and _vals(exc["args"]) == [("str", "bad"), ("int", 42)]


def _run(script: Path, disable: bool) -> subprocess.CompletedProcess:
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "PYTHONUTF8": "1"}
    env.pop("ALGOVERSE_DISABLE", None)
    env.pop("ALGOVERSE_QUIET", None)
    if disable:
        env["ALGOVERSE_DISABLE"] = "1"
    return subprocess.run([sys.executable, str(script)], capture_output=True, text=True, env=env, timeout=60,
                          cwd=str(ROOT))


def _traceback_block(stderr: str) -> list[str]:
    lines = stderr.splitlines()
    start = lines.index("Traceback (most recent call last):")
    return lines[start:]


@pytest.mark.parametrize("name", ["failing_index", "failing_zero"])
def test_traceback_identical_to_untraced_except_one_documented_frame(name):
    script = ROOT / "examples" / "m2" / f"{name}.py"
    plain = _run(script, disable=True)
    traced = _run(script, disable=False)
    assert plain.returncode == traced.returncode == 1
    a = _traceback_block(plain.stderr)
    b = _traceback_block(traced.stderr)
    # the only difference: one frame from the decorator wrapper (documented in api.md)
    i = next(k for k, l in enumerate(b) if "tracing/api.py" in l.replace("\\", "/"))
    j = i + 1
    while j < len(b) and b[j].startswith("    "):
        j += 1
    assert b[:i] + b[j:] == a
    assert b[-1] == a[-1]
    head = traced.stderr.split("Traceback (most recent call last):")[0]
    assert "algoverse: ERROR " + a[-1] in head  # e.g. "ERROR IndexError: list index out of range"
    assert f'{name}.py", line ' in head and "^" in head
    assert "confirmed (observed)" in head
    assert traced.stdout == plain.stdout


EXPECT_REPORT = {
    "failing_index": ("values[i + 1]: index i + 1 == 5, but len(values) == 5", "i = 4", 15),
    "failing_zero": ("divisor counts[b] == 0", "counts = [0, 3, 0, 0, 3]", 19),
}


@pytest.mark.parametrize("name", sorted(EXPECT_REPORT))
def test_terminal_report_shape_caret_locals_and_labelled_heuristic(name):
    hint, local, line = EXPECT_REPORT[name]
    r = _run(ROOT / "examples" / "m2" / f"{name}.py", disable=False)
    head = r.stderr.split("Traceback (most recent call last):")[0]
    rows = head.splitlines()
    assert all(x.startswith("algoverse: ") for x in rows)
    assert "\x1b[" not in head  # non-TTY: no ANSI colour
    assert any(f", line {line}, in " in x for x in rows)
    src = next(k for k, x in enumerate(rows) if f"{line:>5} |" in x)
    caret = rows[src + 1]
    assert set(caret.split("|", 1)[1].strip()) == {"^"}
    assert any("locals on this line (observed" in x and local in x for x in rows)
    assert any(x.startswith("algoverse:   heuristic (") and hint in x for x in rows)
    assert any("recording preserved" in x for x in rows)


def test_terminal_report_never_calls_user_dunders(tmp_path):
    script = tmp_path / "dunder_probe.py"
    script.write_text(
        "from algoverse import trace\n"
        "class Loud:\n"
        "    def __repr__(self): raise RuntimeError('repr called')\n"
        "    def __str__(self): raise RuntimeError('str called')\n"
        "    def __len__(self): raise RuntimeError('len called')\n"
        "    def __eq__(self, o): raise RuntimeError('eq called')\n"
        "    __hash__ = object.__hash__\n"
        "class Boom(Exception):\n"
        "    def __str__(self): raise RuntimeError('exc str called')\n"
        "@trace\n"
        "def f(xs):\n"
        "    thing = Loud()\n"
        "    raise Boom(thing, xs[0])\n"
        "f([7])\n", encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "PYTHONUTF8": "1", "NO_COLOR": "1"}
    env.pop("ALGOVERSE_DISABLE", None)
    env.pop("ALGOVERSE_QUIET", None)
    r = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, env=env, timeout=60)
    head = r.stderr.split("Traceback (most recent call last):")[0]
    assert "algoverse: ERROR Boom" in head
    assert "thing = <Loud>" in head and "xs = [7]" in head
    assert "called" not in head


# ------------------------------------------------------------------ limits
def test_max_events_stops_recording_not_the_program():
    from algoverse import trace

    mod = _load("bubble_sort")
    data = list(range(60, 0, -1))
    f = trace(max_events=300)(mod.bubble_sort.__wrapped__)
    out = f(data)
    assert out is data and data == sorted(data)
    rec, ev = _last()
    assert rec.outcome == "return"
    assert [g["reason"] for g in ev if g["k"] == "gap"] == ["max_events"]
    assert ev[-1]["complete"] is False
    assert len(ev) < 300 + 600  # stops within one limit stride
    assert any(e["k"] == "diag" and e["code"] == "limit_max_events" for e in ev)
    assert validate_lines(ev) == []


def test_max_bytes_stops_recording_not_the_program():
    from algoverse import trace
    from algoverse.ir.writer import dumps_line

    mod = _load("bubble_sort")
    data = list(range(80, 0, -1))
    f = trace(max_bytes=40_000)(mod.bubble_sort.__wrapped__)
    assert f(data) is data and data == sorted(data)
    rec, ev = _last()
    assert [g["reason"] for g in ev if g["k"] == "gap"] == ["max_bytes"]
    size = sum(len(dumps_line(e)) + 1 for e in ev)
    assert size < 40_000 + 120_000, size
    assert ev[-1]["outcome"] == "return" and ev[-1]["complete"] is False
    assert validate_lines(ev) == []


def test_limits_never_interrupt_a_slow_program_and_timeout_defaults_to_none():
    from algoverse import trace

    @trace(max_events=50)
    def slow(xs):
        for i in range(30):
            xs.append(i)
        time.sleep(1.2)
        return len(xs)

    xs: list[int] = []
    assert slow(xs) == 30 and xs == list(range(30))
    rec, ev = _last()
    assert rec.outcome == "return"
    assert ev[0]["limits"].get("timeout_s") is None


def test_timeout_is_an_opt_in_execution_policy():
    from algoverse import TraceTimeout, trace

    @trace(timeout=0.3)
    def spin(xs):
        t0 = time.monotonic()
        while time.monotonic() - t0 < 20:  # bounded so a broken policy cannot hang the suite
            xs.append(len(xs))
            if len(xs) > 50:
                xs.clear()
            time.sleep(0.002)  # keeps the trace small; the policy must interrupt sleeping code too
        return "not interrupted"

    t0 = time.monotonic()
    with pytest.raises(TraceTimeout):
        spin([])
    assert time.monotonic() - t0 < 5
    rec, ev = _last()
    assert rec.outcome == "timeout"
    assert ev[0]["limits"]["timeout_s"] == 0.3
    assert [g["reason"] for g in ev if g["k"] == "gap"] == ["timeout"]
    assert validate_lines(ev) == []

    @trace(timeout=5)
    def quick(xs):
        xs.append(1)
        return xs

    assert quick([]) == [1]
    time.sleep(0.1)


def test_failed_session_last_state_matches_reality():
    mod = _load("failing_zero")
    with pytest.raises(ZeroDivisionError):
        mod.bucket_means([4, 9, 14, 6, 11, 21], 5)
    rec, ev = _last()
    objs = replay(ev)
    lists = [materialise(objs, oid) for oid in objs]
    readings, n = [4, 9, 14, 6, 11, 21], 5
    sums, counts = [0] * n, [0] * n
    for r in readings:  # the real state at the moment of failure, computed untraced
        sums[r % n] += r
        counts[r % n] += 1
    assert counts in lists and sums in lists and counts[0] == 0
