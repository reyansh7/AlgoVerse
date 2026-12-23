"""A call's line is its own, not that of whatever library method the debugger stopped in."""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_java, find_javac
from test_trace_fidelity import ENV

needs_java = pytest.mark.skipif(not (find_java() and find_javac()), reason="needs a JDK")

SOURCE = """import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, List<String>> groups = new HashMap<>();
        for (String w : new String[] {"eat", "tea"}) {
            char[] c = w.toCharArray();
            Arrays.sort(c);
            groups.computeIfAbsent(new String(c), k -> new ArrayList<>()).add(w);
        }
        System.out.println(groups);
    }
}
"""


@needs_java
def test_every_line_in_a_recording_is_a_line_of_the_program(tmp_path):
    (tmp_path / "Main.java").write_text(SOURCE, encoding="utf-8")
    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(tmp_path / "Main.java"), "--no-open",
         "--save", str(tmp_path / "t.avtrace")],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=250, env=ENV)
    assert done.returncode == 0, done.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    lines = SOURCE.count("\n")
    lambdas = [e for e in events if e["k"] == "frame.enter" and e["fn"]["name"].startswith("lambda$")]
    assert lambdas, "the lambda is traced"
    assert [e["fn"]["line"] for e in lambdas] == [9] * len(lambdas)
    beyond = [e for e in events if isinstance(e.get("loc"), dict) and e["loc"].get("l", 1) > lines]
    assert not beyond, beyond[:3]
