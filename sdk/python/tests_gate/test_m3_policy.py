"""M3: limits degrade before they stop; the opt-in timeout never hangs.

Real CPython execution only. Limits only ever reduce *recording* (never the
program); the timeout is a separate, opt-in execution policy.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import textwrap
import threading
import time
from pathlib import Path

import pytest

from _ir import validate_lines

pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+ (settrace on 3.11, sys.monitoring on 3.12+)")
ROOT = Path(__file__).resolve().parents[3]
SDK = ROOT / "sdk" / "python"


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


def _bubble():
    spec = importlib.util.spec_from_file_location("m3p_bubble", ROOT / "examples" / "m2" / "bubble_sort.py")
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.bubble_sort.__wrapped__


def test_limit_degrades_line_detail_before_it_stops():
    from algoverse import trace

    # n=40 used to exceed 2500 after degrade when each swap was two obj.mut
    # sets plus var.set for the range() induction vars; one op:"swap" and the
    # structure-mode-like post-degrade stream now finishes n=40 just under the
    # cap. A slightly longer input still exercises degrade-then-stop.
    data = list(range(60, 0, -1))
    out = trace(max_events=2500)(_bubble())(data)
    assert out is data and data == sorted(data)
    ev = list(trace.last.events())
    assert validate_lines(ev) == []
    gaps = [i for i, e in enumerate(ev) if e["k"] == "gap"]
    assert [ev[i]["reason"] for i in gaps] == ["max_events", "max_events"]
    first, second = (ev[i] for i in gaps)
    assert first["detail"].startswith("degraded at 3/4 of max_events=2500")
    assert "recording stopped" in second["detail"]
    between = ev[gaps[0] + 1: gaps[1]]
    assert not any(e["k"] in ("line", "branch") for e in between)
    assert any(e["k"] == "obj.mut" for e in between), "mutations keep being recorded after the degrade"
    assert ev[gaps[0] + 2]["k"] == "checkpoint"  # gap, diag, then a re-anchoring checkpoint
    assert any(e["k"] == "diag" and e["code"] == "degrade_max_events" for e in ev)
    assert ev[-1]["outcome"] == "return" and ev[-1]["complete"] is False


def test_structure_detail_has_nothing_to_degrade_and_still_stops_cleanly():
    from algoverse import trace

    data = list(range(60, 0, -1))
    assert trace(max_events=1500, detail="structure")(_bubble())(data) is data
    ev = list(trace.last.events())
    assert [g["reason"] for g in ev if g["k"] == "gap"] == ["max_events"]
    assert validate_lines(ev) == []


def test_no_timeout_thread_unless_asked():
    from algoverse import trace

    seen: list[str] = []

    @trace
    def f(xs):
        seen.extend(t.name for t in threading.enumerate())
        xs.append(1)
        return xs

    assert f([]) == [1]
    assert "algoverse-timeout" not in seen


_SPIN = """
import sys
from algoverse import trace

@trace(timeout=0.3)
def spin():
    n = 0
    while True:      # a real infinite loop: only the opt-in policy can end it
        n += 1

try:
    spin()
except TimeoutError as e:
    print("caught", type(e).__name__, flush=True)
    raise
"""


@pytest.mark.parametrize("attempt", range(5))
def test_opt_in_timeout_ends_a_true_infinite_loop_with_the_original_exit_status(tmp_path, attempt):
    script = tmp_path / "spin.py"
    script.write_text(textwrap.dedent(_SPIN), encoding="utf-8")
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(SDK), "NO_COLOR": "1"}
    t0 = time.monotonic()
    r = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, env=env, timeout=60,
                       cwd=str(tmp_path))
    assert time.monotonic() - t0 < 30
    assert "caught TraceTimeout" in r.stdout
    assert r.returncode == 1
    assert "Traceback (most recent call last):" in r.stderr
    assert "TraceTimeout" in r.stderr.splitlines()[-1]
