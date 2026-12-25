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
from algoverse.adapters.gdbmi import GdbSession, starts_a_process, trace_native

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


@pytest.mark.parametrize("line, starts", [
    ('system("dir");', True),
    ('int rc = std::system(cmd.c_str());', True),
    ('FILE* p = _popen("sort", "r");', True),
    ('::CreateProcessA(nullptr, cmd, 0, 0, 0, 0, 0, 0, &si, &pi);', True),
    ('puts("system(1)"); // popen(', False),
    ('solver.system(3); other->popen(2); Grid::system(1);', False),
    ('if (system(nullptr)) ready = true;', False),
    ('int subsystem(int x) { return x; }', False),
])
def test_calls_that_start_a_process_are_read_from_the_line(line, starts):
    assert starts_a_process(line, set()) is starts


def test_a_function_of_the_programs_own_is_not_the_library_one():
    assert not starts_a_process("system(state);", {"system"})


SPAWNED = """\
#include <cstdio>
#include <cstdlib>

int main(int argc, char**) {
    printf("before\\n");
    fflush(stdout);
    if (argc > %d) {
        system("echo from-the-child");
    }
    printf("system(1) is only text here\\n");
    return 0;
}
"""


@pytest.mark.skipif(sys.platform != "win32" or find_cxx() is None or find_gdb() is None,
                    reason="Windows GDB says nothing about children; needs g++ and gdb")
@pytest.mark.parametrize("threshold, runs", [(0, True), (5, False)])
def test_on_windows_the_line_that_starts_a_process_says_so(tmp_path, threshold, runs):
    (tmp_path / "t.cpp").write_text(SPAWNED % threshold, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0, run.stderr[-800:]
    assert (b"from-the-child" in run.stdout) is runs
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    noted = [e for e in events if e["k"] == "gap" and "another process" in e["detail"]]
    assert bool(noted) is runs, [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is not runs
