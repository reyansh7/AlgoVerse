"""A program that aborts did not return, even where ``abort`` is only an exit status
(Windows: status 3, no signal)."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")


def _record(tmp_path, body: str, **env: str):
    (tmp_path / "t.cpp").write_text(
        "#include <cassert>\n#include <cstdio>\n#include <cstdlib>\n"
        "int main() {\n    int x = 1;\n    std::printf(\"%d\\n\", x);\n    std::fflush(stdout);\n"
        f"    {body}\n    return 0;\n}}\n")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0", **env))
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    return run, events[-1]


@needs_cxx
@pytest.mark.parametrize("body", ["std::abort();", "assert(x == 2);"], ids=["abort", "assert"])
def test_an_abort_is_not_a_return(tmp_path, body):
    run, end = _record(tmp_path, body)
    assert run.stdout.split() == [b"1"]
    assert run.returncode != 0
    assert end["outcome"] == "exception", (end, run.stderr[-500:])
    assert end["exit_code"] == run.returncode


@needs_cxx
def test_an_abort_after_recording_stopped_is_not_a_return(tmp_path):
    run, end = _record(tmp_path, "std::abort();", ALGOVERSE_RECORD_BUDGET="0")
    assert run.stdout.split() == [b"1"]
    assert (end["outcome"], end["complete"]) == ("exception", False), (end, run.stderr[-500:])


@needs_cxx
def test_exit_with_the_same_status_is_a_return(tmp_path):
    run, end = _record(tmp_path, "std::exit(3);")
    assert run.returncode == 3 and end["outcome"] == "return", end
