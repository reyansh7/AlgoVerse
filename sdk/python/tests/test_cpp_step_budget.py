"""The C/C++ recording budget (``ALGOVERSE_MAX_STEPS``) ends a recording honestly: a gap, an incomplete trace,
and the program still runs to its real end with its real output."""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")

LOOP = """#include <cstdio>
int main() {
    long total = 0;
    for (int i = 0; i < 400; i++) {
        total += i;
    }
    std::printf("%ld\\n", total);
    return 0;
}
"""


def _run(tmp_path, budget: str | None):
    (tmp_path / "t.cpp").write_text(LOOP)
    env = dict(ENV)
    env.pop("ALGOVERSE_MAX_STEPS", None)  # "the default" must not be whatever the caller's shell has set
    if budget is not None:
        env["ALGOVERSE_MAX_STEPS"] = budget
    done = subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "t.cpp"), "--no-open", "--save", str(tmp_path / "t.avtrace")],
                          stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=250, env=env)
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    return done, events


@needs_cxx
def test_a_small_step_budget_stops_the_recording_with_a_gap_and_the_program_finishes(tmp_path):
    done, events = _run(tmp_path, "100")
    gaps = [e for e in events if e["k"] == "gap"]
    assert any(g["reason"] == "max_events" for g in gaps), gaps
    assert events[-1].get("complete") is False
    # The program was not cut short: its output is the full sum, 0 + 1 + ... + 399.
    assert "79800" in done.stdout


@needs_cxx
def test_the_default_budget_records_the_same_program_whole(tmp_path):
    done, events = _run(tmp_path, None)
    assert not [e for e in events if e["k"] == "gap" and e["reason"] == "max_events"]
    assert events[-1].get("complete") is True
    assert "79800" in done.stdout


@pytest.mark.parametrize("value,expected", [("abc", 20000), ("-5", 20000), ("10", 20000), ("2000000", 20000), ("100", 100), ("5000", 5000), ("", 20000)])
def test_a_budget_out_of_range_or_not_a_number_is_ignored_not_trusted(value, expected, monkeypatch):
    from algoverse.adapters.gdbmi import _budget
    monkeypatch.setenv("ALGOVERSE_STEP_BUDGET_PROBE", value)
    assert _budget("ALGOVERSE_STEP_BUDGET_PROBE", 20000, 100, 1_000_000) == expected
