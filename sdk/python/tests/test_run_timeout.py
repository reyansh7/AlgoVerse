"""``algoverse run --timeout N`` stops a runaway program and still saves an honest recording.

The recording must say what happened: outcome ``timeout``, a ``timeout`` gap, ``complete`` false,
and the lines seen so far. The exit status is 124 (the convention of ``timeout(1)``).
"""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.java import find_javac

LOOPS = {
    "inf.py": "a = [3, 1, 2]\ni = 0\nprint('start', flush=True)\nwhile True:\n    a[i % 3] += 1\n    i += 1\n",
    "inf.cpp": '#include <cstdio>\n#include <vector>\nint main(){ std::vector<int> a{3,1,2}; long i = 0; std::puts("start"); std::fflush(stdout);\n  while (true) { a[i % 3] += 1; i++; } }\n',
    "Inf.java": "public class Inf { public static void main(String[] x){ int[] a = {3,1,2}; long i = 0; System.out.println(\"start\");\n  while (true) { a[(int)(i % 3)] += 1; i++; } } }\n",
}
NEEDS = {
    "inf.py": True,
    "inf.cpp": bool(find_cxx() and find_gdb()),
    "Inf.java": bool(find_javac()),
}


@pytest.mark.parametrize("name", sorted(LOOPS))
def test_runaway_program_is_stopped_and_recorded(tmp_path, name):
    if not NEEDS[name]:
        pytest.skip("toolchain not available")
    src = tmp_path / name
    src.write_text(LOOPS[name], encoding="utf-8")
    rec = tmp_path / "rec.avtrace"
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--timeout", "8", "--save", str(rec), str(src)],
        capture_output=True, text=True, timeout=180, stdin=subprocess.DEVNULL,
    )
    assert proc.returncode == 124, proc.stdout + proc.stderr
    assert "start" in proc.stdout  # the program's own output before it was stopped
    assert rec.is_file(), proc.stderr
    events = [json.loads(line) for line in rec.read_text(encoding="utf-8").splitlines()]
    end = events[-1]
    assert end["k"] == "session.end" and end["outcome"] == "timeout" and end["complete"] is False, end
    assert any(e["k"] == "gap" and e["reason"] == "timeout" for e in events)
    assert any(e["k"] == "line" or e["k"] == "var.set" for e in events), "nothing observed before the stop"
