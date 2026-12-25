"""The recording budget ends a Java recording, not the program.

``--timeout T`` stays the hard limit (exit 124). Recording stops earlier, at
``ALGOVERSE_RECORD_BUDGET`` or ``T - max(2, T/4)``; the program then runs on by
itself, and its output and exit status are those of an untraced run.
"""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_java, find_javac
from test_trace_fidelity import ENV

needs_java = pytest.mark.skipif(not (find_java() and find_javac()), reason="needs a JDK")

# Far more calls than a few seconds of stepping can record.
BUSY = """public class Main {
    static int add(int x) {
        int y = x % 7;
        return y;
    }
    public static void main(String[] args) {
        System.out.println("before the cut");
        long total = 0;
        for (int i = 0; i < 200000; i++) {
            total += add(i);
        }
        System.err.println("on stderr");
        System.out.println("after the cut " + total);
        System.exit(3);
    }
}
"""


@needs_java
def test_a_recording_that_runs_out_of_time_lets_the_program_finish(tmp_path):
    (tmp_path / "Main.java").write_text(BUSY, encoding="utf-8")
    env = {k: v for k, v in ENV.items() if k not in {"ALGOVERSE_RECORD_BUDGET", "ALGOVERSE_RUN_TIMEOUT"}}
    env["ALGOVERSE_RECORD_BUDGET"] = "1"
    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(tmp_path / "Main.java"), "--no-open",
         "--save", str(tmp_path / "t.avtrace"), "--timeout", "90"],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=250, env=env)
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]

    assert done.returncode == 3, done.stderr
    assert done.stdout.replace(b"\r\n", b"\n") == b"before the cut\nafter the cut 599994\n"
    assert b"on stderr" in done.stderr
    end = events[-1]
    assert end["k"] == "session.end" and end["complete"] is False and end["outcome"] != "timeout"
    gaps = [(e["reason"], e["scope"]) for e in events if e["k"] == "gap"]
    assert ("timeout", "events") in gaps, gaps
