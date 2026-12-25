"""What a handler caught is shown inside it, when its body is on the lines below."""
from __future__ import annotations

import json
import os
import subprocess

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import trace_native

needs_cxx = pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="needs g++ and gdb")

CAUGHT = """\
#include <cstdio>

int main() {
    int s = 0;
    for (int i = 1; i <= 2; i++) {
        try {
            throw i;
        } catch (int e) {
            s += e;
            s += 0;
        }
    }
    printf("%d\\n", s);
}
"""


@needs_cxx
def test_the_caught_value_is_shown_while_the_handler_runs(tmp_path):
    source, exe, out, empty = (tmp_path / "t.cpp", tmp_path / "t.exe", tmp_path / "t.avtrace", tmp_path / "in")
    source.write_text(CAUGHT, encoding="utf-8")
    empty.write_text("", encoding="utf-8")
    cxx, gdb = find_cxx(), find_gdb()
    assert cxx and gdb
    env = {**os.environ, "PATH": os.path.dirname(cxx) + os.pathsep + os.environ["PATH"]}
    subprocess.run([cxx, "-g", "-O0", "-std=c++17", "-o", str(exe), str(source),
                    *(["-static"] if os.name == "nt" else [])], check=True, capture_output=True, env=env)
    assert trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp",
                        adapter="algoverse-cpp", runtime="test", catch_exceptions=True, std="c++17",
                        stdin_path=empty) == 0
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    caught = [e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == "e" and e["v"]["t"] == "int"]
    assert [int(v) for v in caught] == [1, 2], caught
