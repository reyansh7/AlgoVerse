"""A value the Java tracer failed to read is a gap, never a silent omission or a made-up one.

Each case compiles a copy of the tracer with one read forced to fail.
"""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_java, find_javac, runtime_java_trace
from test_trace_fidelity import ENV

needs_java = pytest.mark.skipif(not (find_java() and find_javac()), reason="needs a JDK")

PROGRAM = """public class Main {
    static int twice(int n) {
        int doubled = n * 2;
        return doubled;
    }

    public static void main(String[] args) {
        try {
            throw new IllegalStateException();
        } catch (IllegalStateException e) {
            System.out.println(twice(21));
        }
    }
}
"""

FAIL = 'if (Boolean.TRUE) throw new IllegalStateException("injected"); '

# name -> (the statement the failure is put in front of, what the gap says was not recorded)
READS = {
    "arguments": ("List<LocalVariable> vars = new ArrayList<>();\n            List<Value> values", "arguments"),
    "stack": ("for (StackFrame frame : thread.frames()) {\n                Location loc = frame.location();\n                if (loc != null && isUserLocation", "call stack"),
    "locals": ("if (state != null && state.looks++ == 0)", "locals"),
    "exception": ('Value v = ex.getValue(ex.referenceType().fieldByName("detailMessage"));', "exception"),
}


def _record(tmp_path, tracer):
    (tmp_path / "Main.java").write_text(PROGRAM, encoding="utf-8")
    out = tmp_path / "t.avtrace"
    run = ("import sys, pathlib, algoverse.adapters.java as java\n"
           f"java.runtime_java_trace = lambda: pathlib.Path({str(tracer)!r})\n"
           "from algoverse.cli import main\n"
           f"sys.exit(main(['run', {str(tmp_path / 'Main.java')!r}, '--no-open', '--save', {str(out)!r}]))\n")
    done = subprocess.run([sys.executable, "-c", run], stdin=subprocess.DEVNULL, capture_output=True,
                          timeout=250, env=ENV)
    assert done.returncode == 0, done.stderr
    assert done.stdout.split() == [b"42"]
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]


@needs_java
@pytest.mark.parametrize("read", sorted(READS))
def test_a_failed_read_is_a_gap(tmp_path, read):
    anchor, what = READS[read]
    source = runtime_java_trace().read_text(encoding="utf-8").replace("\r\n", "\n")
    assert source.count(anchor) == 1, anchor
    tracer = tmp_path / "tracer" / "JavaTrace.java"
    tracer.parent.mkdir()
    tracer.write_text(source.replace(anchor, FAIL + anchor), encoding="utf-8")

    events = _record(tmp_path, tracer)

    assert events[-1]["complete"] is False
    details = [e["detail"] for e in events if e["k"] == "gap"]
    assert any(what in detail for detail in details), details


@needs_java
def test_an_exception_without_a_message_is_not_given_one(tmp_path):
    events = _record(tmp_path, runtime_java_trace())

    assert events[-1]["complete"] is True, [e for e in events if e["k"] == "gap"]
    raised = [e["exc"] for e in events if e["k"] == "exc.raise"]
    assert raised and raised[0]["type"] == "IllegalStateException"
    assert "msg" not in raised[0]
