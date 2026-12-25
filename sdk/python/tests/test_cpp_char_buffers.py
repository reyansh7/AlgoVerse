"""A ``char`` array holds its text up to the terminator; what lies after it is not the text."""
from __future__ import annotations

import json
import os
import subprocess

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import trace_native

needs_cxx = pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="needs g++ and gdb")

BUFFERS = """\
#include <cstdio>
#include <cstring>

char shared[12];

int main() {
    char buf[16];
    memset(buf, 0xff, sizeof buf);
    memset(shared, 0xff, sizeof shared);
    int a = 1;
    strcpy(buf, "hello");
    strcpy(shared, "world");
    int b = 2;
    printf("%s %s %d\\n", buf, shared, a + b);
}
"""


@needs_cxx
def test_junk_after_the_terminator_does_not_hide_the_text(tmp_path):
    source, exe, out, empty = (tmp_path / "t.cpp", tmp_path / "t.exe", tmp_path / "t.avtrace", tmp_path / "in")
    source.write_text(BUFFERS, encoding="utf-8")
    empty.write_text("", encoding="utf-8")
    cxx, gdb = find_cxx(), find_gdb()
    assert cxx and gdb
    env = {**os.environ, "PATH": os.path.dirname(cxx) + os.pathsep + os.environ["PATH"]}
    subprocess.run([cxx, "-g", "-O0", "-std=c++17", "-o", str(exe), str(source),
                    *(["-static"] if os.name == "nt" else [])], check=True, capture_output=True, env=env)
    assert trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp", adapter="algoverse-cpp",
                        runtime="test", catch_exceptions=True, std="c++17", stdin_path=empty) == 0
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    last = {e["name"]: e["v"].get("v") for e in events if e["k"] == "var.set"}
    assert last["buf"] == "hello" and last["shared"] == "world", last
