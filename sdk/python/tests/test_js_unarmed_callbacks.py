"""If the lines cannot be armed for code that runs after the script returns, the trace says so.

The tracer is run from a copy whose breakpoint requests are all refused.
"""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters import runtime_js_trace
from algoverse.adapters.javascript import find_node
from test_trace_fidelity import ENV

needs_node = pytest.mark.skipif(not find_node(), reason="needs Node")

PROGRAM = """function later() {
  const doubled = 21 * 2;
  console.log(doubled);
}
setTimeout(later, 0);
"""


@needs_node
def test_refused_breakpoints_are_a_gap(tmp_path):
    source = runtime_js_trace().read_text(encoding="utf-8")
    assert source.count('"Debugger.setBreakpoint"') == 1
    broken = tmp_path / "js_trace.mjs"
    broken.write_text(source.replace('"Debugger.setBreakpoint"', '"Debugger.noSuchMethod"'), encoding="utf-8")
    (tmp_path / "main.js").write_text(PROGRAM, encoding="utf-8")
    out = tmp_path / "t.avtrace"
    run = ("import sys, pathlib, algoverse.adapters.javascript as js\n"
           f"js.runtime_js_trace = lambda: pathlib.Path({str(broken)!r})\n"
           "from algoverse.cli import main\n"
           f"sys.exit(main(['run', {str(tmp_path / 'main.js')!r}, '--no-open', '--save', {str(out)!r}]))\n")
    done = subprocess.run([sys.executable, "-c", run], stdin=subprocess.DEVNULL, capture_output=True,
                          timeout=120, env=ENV)
    assert done.returncode == 0, done.stderr
    assert done.stdout.split() == [b"42"]
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert any(e.get("k") == "gap" and "callbacks" in e.get("detail", "") for e in events)
    assert events[-1].get("complete") is False
