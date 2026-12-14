"""`algoverse run` keeps the recursion limit a script has untraced."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = """import sys
def down(n):
    return 0 if n == 0 else 1 + down(n - 1)
def deepest():
    lo, hi = 1, 3000
    while lo < hi:
        mid = (lo + hi + 1) // 2
        try:
            down(mid); lo = mid
        except RecursionError:
            hi = mid - 1
    return lo
print(deepest(), sys.argv[1] if len(sys.argv) > 1 else "")
down(1000)
"""


@pytest.mark.skipif(sys.version_info < (3, 12), reason="exact limit needs sys.monitoring")
def test_run_reaches_the_same_depth_and_fails_the_same_way(tmp_path: Path):
    src = tmp_path / "deep.py"
    src.write_text(SCRIPT, encoding="utf-8")
    env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]), ALGOVERSE_OPEN="0")

    def run(*command):
        return subprocess.run([sys.executable, *command, str(src)], capture_output=True, text=True, env=env,
                              stdin=subprocess.DEVNULL, timeout=200, check=False)

    plain, traced = run(), run("-m", "algoverse", "run", "--no-open")
    assert traced.stdout == plain.stdout
    assert traced.returncode == plain.returncode == 1
    lines = [line for line in traced.stderr.splitlines() if not line.startswith("algoverse")]
    assert lines == plain.stderr.splitlines()
