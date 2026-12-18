"""M3: a failing traced script never leaks hub processes.

Three failing scripts in a row (live Studio on, no browser) must share ONE hub,
which exits by itself after its idle timeout. Real processes, private
ALGOVERSE_HOME, short idle so the test is bounded.

Root cause of the CI flake that tempted a wider wait: after idle exit the hub
unlinks hub.json, then the OS can recycle that PID. Polling ``os.kill(pid, 0)``
alone then reports a stranger process as "hub still alive". The wait budget
stays 4 + 20 — measured exit is ~4.27s (15/15 local). Identity is hub.json for
this home plus cmdline containing ``algoverse.runtime.hub``, not bare PID
liveness. Cmdline uses ``/proc`` on Linux and ``ps`` elsewhere (macOS has no
``/proc``).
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


def _cmdline(pid: int) -> str:
    """Process argv string, or empty if the process is gone / unreadable."""
    if os.name == "nt":
        r = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-CimInstance Win32_Process -Filter \"ProcessId={pid}\").CommandLine"],
            capture_output=True, text=True)
        return (r.stdout or "").strip()
    # Linux: /proc. macOS/BSD: no /proc cmdline — use ps.
    proc = Path(f"/proc/{pid}/cmdline")
    if proc.exists():
        try:
            return proc.read_text().replace("\x00", " ").strip()
        except OSError:
            pass
    r = subprocess.run(["ps", "-p", str(pid), "-o", "args="], capture_output=True, text=True)
    return (r.stdout or "").strip()


def _same_hub_alive(pid: int, home: Path) -> bool:
    """True only while *this* home's hub process is still the idle-timeout subject.

    hub.json is unlinked on clean idle exit. A recycled PID must not count as the hub.
    """
    hub = home / "hub.json"
    if not hub.exists():
        return False
    try:
        if json.loads(hub.read_text()).get("pid") != pid:
            return False
    except (OSError, ValueError, json.JSONDecodeError):
        return False
    if not _alive(pid):
        return False
    cmd = _cmdline(pid)
    if not cmd:
        # Process listed as alive but argv gone — treat as exited (race with reap).
        return False
    return "algoverse.runtime.hub" in cmd


def _diag(pid: int, home: Path) -> str:
    bits = [f"pid={pid}", f"hub.json={'yes' if (home / 'hub.json').exists() else 'no'}"]
    if (home / "hub.json").exists():
        try:
            bits.append(f"hub.json={ (home / 'hub.json').read_text().strip() }")
        except OSError as exc:
            bits.append(f"hub.json_read={exc}")
    bits.append(f"alive={_alive(pid)}")
    bits.append(f"cmdline={_cmdline(pid)!r}")
    return "; ".join(bits)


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
    # Idle=4s + 20s slack. Measured exit ~4.27s; do not widen — fix identity checks instead.
    deadline = time.monotonic() + 4 + 20
    while time.monotonic() < deadline and _same_hub_alive(pid, home):
        time.sleep(0.25)
    assert not _same_hub_alive(pid, home), "hub did not exit after its idle timeout: " + _diag(pid, home)
    assert not (home / "hub.json").exists(), "hub.json left behind after idle exit: " + _diag(pid, home)
