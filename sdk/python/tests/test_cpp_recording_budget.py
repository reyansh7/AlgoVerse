"""The recording budget ends a C++ recording, not the program.

``--timeout T`` stays the hard limit (exit 124). Recording stops earlier, at
``ALGOVERSE_RECORD_BUDGET`` or ``T - max(2, T/4)`` (never under ``T/2``); the program then
runs on by itself, and its output and exit status are those of an untraced run.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_budget import Limits
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")

# Far more calls than a few seconds of stepping can record.
BUSY = """#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>
int add(int x) {
    int y = x % 7;
    return y;
}
int main(int argc, char** argv) {
    std::cout << "before the cut" << std::endl;
    std::printf("left in a buffer, ");
    long long total = 0;
    for (int i = 0; i < 100000; i++) {
        total += add(i);
    }
    std::cerr << "on stderr\\n";
    std::cout << "after the cut " << total << "\\n";
    ENDING
}
"""


def _trace(tmp_path, source: str, *, budget: str | None = None, timeout: str | None = None):
    path = tmp_path / "t.cpp"
    path.write_text(source)
    env = {k: v for k, v in ENV.items() if k not in {"ALGOVERSE_RECORD_BUDGET", "ALGOVERSE_RUN_TIMEOUT"}}
    if budget is not None:
        env["ALGOVERSE_RECORD_BUDGET"] = budget
    command = [sys.executable, "-m", "algoverse", "run", str(path), "--no-open", "--save", str(tmp_path / "t.avtrace")]
    if timeout is not None:
        command += ["--timeout", timeout]
    done = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, timeout=250, env=env)
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    return done, events


def _native(tmp_path, *, limit: float = 60):
    exe = tmp_path / ("native.exe" if os.name == "nt" else "native")
    cxx = find_cxx()
    assert cxx is not None
    env = dict(os.environ, PATH=os.path.dirname(cxx) + os.pathsep + os.environ.get("PATH", ""))
    subprocess.run([cxx, "-O0", "-o", str(exe), str(tmp_path / "t.cpp"), *(["-static"] if os.name == "nt" else [])],
                   check=True, capture_output=True, env=env)
    return subprocess.run([str(exe)], stdin=subprocess.DEVNULL, capture_output=True, timeout=limit)


def _lines(data: bytes) -> bytes:
    return data.replace(b"\r\n", b"\n")


def _program_stderr(data: bytes) -> bytes:
    return b"".join(line for line in _lines(data).splitlines(True) if not line.startswith(b"algoverse: "))


def _cut(events):
    return [e for e in events if e["k"] == "gap" and e["reason"] == "timeout" and "recording budget" in e["detail"]]


@needs_cxx
@pytest.mark.parametrize("ending", [
    "return 3;",
    'throw std::runtime_error("boom");',
    "std::abort();",
    "int* p = nullptr; return *p;",
], ids=["exit-status", "uncaught-throw", "abort", "segfault"])
def test_the_program_ends_as_it_would_have_after_recording_stops(tmp_path, ending):
    done, events = _trace(tmp_path, BUSY.replace("ENDING", ending), budget="3")
    native = _native(tmp_path)
    assert _cut(events), [e for e in events if e["k"] in {"gap", "diag"}]
    assert _lines(done.stdout) == _lines(native.stdout)
    assert done.returncode == native.returncode
    assert _lines(native.stderr) in _program_stderr(done.stderr)
    end = events[-1]
    assert end["complete"] is False
    assert end["outcome"] == ("return" if ending == "return 3;" else "exception")
    # Nobody saw the open frames end.
    assert not [e for e in events[events.index(_cut(events)[0]):] if e["k"] == "frame.exit"]


@needs_cxx
def test_a_single_long_step_is_interrupted_and_the_program_finishes(tmp_path):
    source = """#include <chrono>
#include <cstdio>
#include <thread>
int main() {
    std::puts("asleep");
    std::this_thread::sleep_for(std::chrono::seconds(8));
    std::puts("awake");
    return 0;
}
"""
    done, events = _trace(tmp_path, source, budget="3")
    assert _cut(events), [e for e in events if e["k"] in {"gap", "diag"}]
    assert _lines(done.stdout) == b"asleep\nawake\n"
    assert done.returncode == 0
    assert events[-1]["outcome"] == "return" and events[-1]["complete"] is False


@needs_cxx
def test_a_program_that_never_ends_is_stopped_at_the_timeout(tmp_path):
    source = """#include <cstdio>
int main() {
    std::puts("start");
    std::fflush(stdout);
    volatile long long n = 0;
    for (;;) {
        n = n + 1;
    }
}
"""
    done, events = _trace(tmp_path, source, timeout="10")
    assert done.returncode == 124
    assert _lines(done.stdout) == b"start\n"
    assert _cut(events)
    assert any("the program was stopped" in e["detail"] for e in events if e["k"] == "gap")
    assert events[-1]["outcome"] == "timeout" and events[-1]["complete"] is False


@pytest.mark.parametrize("timeout,budget,expected", [
    (None, None, (None, None)),
    ("60", None, (60, 45)),
    ("10", None, (10, 7.5)),
    ("6", None, (6, 4)),
    ("2", None, (2, 1)),
    ("60", "5", (60, 5)),
    (None, "5", (None, 5)),
    ("abc", "-1", (None, None)),
])
def test_both_limits_are_read_from_the_environment(monkeypatch, timeout, budget, expected):
    for name, value in (("ALGOVERSE_RUN_TIMEOUT", timeout), ("ALGOVERSE_RECORD_BUDGET", budget)):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    limits = Limits.from_environment()
    assert (limits.timeout, limits.record) == expected
