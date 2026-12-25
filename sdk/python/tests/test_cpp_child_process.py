"""A process the program starts is not recorded, and the recording says so."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import GdbSession, trace_native

forks = pytest.mark.skipif(
    sys.platform == "win32" or find_cxx() is None or find_gdb() is None, reason="needs fork, g++ and gdb")

FORKED = """\
#include <cstdio>
#include <sys/wait.h>
#include <unistd.h>

int work(int x) {
    int y = x * 2;
    return y;
}

int main() {
    int status = 0;
    if (fork() == 0) {
        printf("child %d\\n", work(21));
        return 0;
    }
    wait(&status);
    printf("parent\\n");
}
"""


@pytest.mark.parametrize("kind", ["fork", "vfork"])
def test_the_debugger_saying_it_left_a_child_is_noticed(kind):
    session = GdbSession(gdb="gdb", binary=Path("unused"))
    session._follow({"kind": "~", "text": f"[Detaching after {kind} from child process 494]\n"})
    assert session.started_process


def test_other_debugger_messages_are_not_taken_for_a_child():
    session = GdbSession(gdb="gdb", binary=Path("unused"))
    session._follow({"kind": "~", "text": "Reading symbols from ./a.out...\n"})
    assert not session.started_process


@forks
def test_a_program_that_forks_is_not_called_complete(tmp_path):
    source, exe, out, empty = (tmp_path / "t.cpp", tmp_path / "t.exe", tmp_path / "t.avtrace", tmp_path / "in")
    source.write_text(FORKED, encoding="utf-8")
    empty.write_text("", encoding="utf-8")
    cxx, gdb = find_cxx(), find_gdb()
    assert cxx and gdb
    env = {**os.environ, "PATH": os.path.dirname(cxx) + os.pathsep + os.environ["PATH"]}
    subprocess.run([cxx, "-g", "-O0", "-std=c++17", "-o", str(exe), str(source)],
                   check=True, capture_output=True, env=env)
    assert trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp",
                        adapter="algoverse-cpp", runtime="test", catch_exceptions=True, std="c++17",
                        stdin_path=empty) == 0
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    gaps = [e["detail"] for e in events if e["k"] == "gap"]
    assert any("another process" in detail for detail in gaps), gaps
    assert events[-1]["complete"] is False
    assert not [e for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "work"]
