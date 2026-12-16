"""A block traced with ``with trace()`` has not returned when recording stops at a limit."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

SDK = Path(__file__).resolve().parents[1]

CUT = """from algoverse import trace

def work():
    with trace(save="run.avtrace", open=False, %s):
        total = 0
        for i in range(100000):
            total += i
        return total

print(work())
"""


@pytest.mark.parametrize("backend", ["", "settrace"])
@pytest.mark.parametrize("option, reason", [("max_events=200", "max_events"), ("timeout=0.2", "timeout")])
def test_no_return_is_reported_after_a_limit(tmp_path: Path, option: str, reason: str, backend: str) -> None:
    source = CUT % option
    if reason == "timeout":
        source = source.replace("range(100000)", "range(10**9)").replace("print(work())", """try:
    work()
except BaseException as exc:
    print(type(exc).__name__)""")
    (tmp_path / "prog.py").write_text(source, encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "ALGOVERSE_BACKEND": backend}
    subprocess.run([sys.executable, "prog.py"], cwd=tmp_path, env=env, check=True, capture_output=True, timeout=300)
    events = [json.loads(line) for line in (tmp_path / "run.avtrace").read_text(encoding="utf-8").splitlines() if line]
    assert reason in [e["reason"] for e in events if e["k"] == "gap"]
    cut = next(i for i, e in enumerate(events) if e["k"] == "gap" and e["reason"] == reason)
    assert not [e for e in events[cut:] if e["k"] == "frame.exit"]
    assert events[-1]["complete"] is False
