"""M3: a failing traced script never leaks hub processes.

Three failing scripts in a row (live Studio on, no browser) must share ONE hub,
which exits by itself after its idle timeout. Real processes, private
ALGOVERSE_HOME, short idle so the test is bounded.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+ (settrace on 3.11, sys.monitoring on 3.12+)")
SDK = Path(__file__).resolve().parents[1]

_SCRIPT = """
from algoverse import trace

@trace(open=False, live=True)
def last(xs):
    return xs[len(xs)]

last([1, 2, 3])
"""


def _alive(pid: int) -> bool:
    if os.name == "nt":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"],
                             capture_output=True, text=True).stdout
        return f'"{pid}"' in out
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # a zombie is not a leak, but report it as alive only if it is not one
    try:
        with open(f"/proc/{pid}/stat", encoding="ascii") as fh:
            return fh.read().split(") ", 1)[1][0] != "Z"
    except OSError:
        return True


def test_failing_scripts_share_one_hub_that_idles_out(tmp_path):
    home = tmp_path / "home"
    script = tmp_path / "fails.py"
    script.write_text(_SCRIPT, encoding="utf-8")
    env = {**os.environ, "ALGOVERSE_HOME": str(home), "ALGOVERSE_HUB_IDLE": "4", "ALGOVERSE_OPEN": "0",
           "PYTHONPATH": str(SDK), "NO_COLOR": "1"}
    pids = []
    for _ in range(3):
        r = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, env=env, timeout=90,
                           cwd=str(tmp_path))
        assert r.returncode == 1, r.stderr[-2000:]
        assert "IndexError" in r.stderr.splitlines()[-1]
        pids.append(json.loads((home / "hub.json").read_text())["pid"])
    assert len(set(pids)) == 1, pids  # reused, never one hub per run
    pid = pids[0]
    # Idle is 4s; allow generous slack under CI load (apt/setup contention).
    deadline = time.monotonic() + 4 + 60
    while time.monotonic() < deadline and _alive(pid):
        time.sleep(0.25)
    assert not _alive(pid), "hub did not exit after its idle timeout"
    assert not (home / "hub.json").exists()
