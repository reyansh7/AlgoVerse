"""Only returns that happened are recorded as returns."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx, run_cpp
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")

EXIT = """#include <cstdlib>
#include <iostream>
void f(int n) {
    std::cout << n << std::endl;
    %s;
}
int main() {
    f(1);
    std::cout << "not reached" << std::endl;
    return 0;
}
"""


def _exits(events):
    return [(e["how"], e.get("x")) for e in events if e["k"] == "frame.exit"]


@needs_cxx
@pytest.mark.parametrize("call", ["std::exit(3)", "exit(3)", "_Exit(3)"])
def test_frames_left_by_exit_are_not_returns(tmp_path, call):
    events, result = _record(tmp_path, "main.cpp", EXIT % call)
    assert result.split() == [b"1"]
    assert _exits(events) == [("unwind", {"cpp": {"exit": 3}})] * 2
    end = events[-1]
    assert (end["outcome"], end["exit_code"], end["complete"]) == ("return", 3, True)


@needs_cxx
def test_exit_with_status_zero_is_still_not_a_return(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", EXIT % "std::exit(0)")
    assert _exits(events) == [("unwind", {"cpp": {"exit": 0}})] * 2
    assert events[-1]["complete"] is True


@needs_cxx
def test_returning_from_main_is_still_a_return(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", EXIT % "(void) 0")
    assert [how for how, _ in _exits(events)] == ["return", "return"]
    assert events[-1]["complete"] is True


DEEP = """int spin(int n) {
    volatile int x = 0;
    while (true) {
        x = x + 1;
    }
    return n;
}
int main() {
    return spin(1);
}
"""


@needs_cxx
def test_a_timeout_leaves_the_open_frames_open(tmp_path, monkeypatch):
    import test_trace_fidelity

    monkeypatch.setitem(test_trace_fidelity.ENV, "ALGOVERSE_RUN_TIMEOUT", "3")
    events, _ = _record(tmp_path, "main.cpp", DEEP)
    assert any(e["k"] == "gap" and e["reason"] == "timeout" for e in events)
    assert not _exits(events)
    assert events[-1]["complete"] is False


@needs_cxx
def test_the_step_cap_leaves_the_open_frames_open(tmp_path, monkeypatch):
    import algoverse.adapters.gdbmi as gdbmi
    from algoverse.adapters.cpp import run_cpp

    monkeypatch.setattr(gdbmi, "MAX_STEPS", 12)
    source = tmp_path / "main.cpp"
    source.write_text(DEEP.replace("while (true)", "for (int i = 0; i < 50; i++)\n"), encoding="utf-8")
    out = tmp_path / "t.avtrace"
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    run_cpp(source, [], save=str(out), open_browser=False)
    import json

    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert any(e["k"] == "gap" and e["reason"] == "max_events" for e in events)
    assert not _exits(events)
    assert events[-1]["complete"] is False


@needs_cxx
def test_a_tracer_failure_leaves_the_open_frames_open(tmp_path, monkeypatch):
    import json

    import algoverse.adapters.gdbmi as gdbmi
    from algoverse.adapters.cpp import run_cpp

    def broken(line):
        raise ValueError("stand-in for a tracer bug")

    monkeypatch.setattr(gdbmi, "through_loop", broken)
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    source = tmp_path / "main.cpp"
    source.write_text(
        "int spin(int n) {\n    for (int i = 0; i < 3; i++) n += i;\n    return n;\n}\n"
        "int main() {\n    return spin(1) - 4;\n}\n", encoding="utf-8")
    out = tmp_path / "t.avtrace"
    run_cpp(source, [], save=str(out), open_browser=False)
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert any(e["k"] == "frame.enter" for e in events)
    assert any(e["k"] == "gap" and e["reason"] == "tracer_error" for e in events)
    assert not _exits(events)
    assert events[-1]["complete"] is False


def test_the_breakpoint_answer_says_where_it_landed_or_why_not() -> None:
    from algoverse.adapters.gdbmi import _breakpoint_answer

    done = [{"kind": "^", "cls": "done", "results": {"bkpt": {"addr": "<PENDING>"}}}]
    assert _breakpoint_answer(done) == "set at <PENDING>"
    failed = [{"kind": "^", "cls": "error", "results": {"msg": "No symbol"}}]
    assert _breakpoint_answer(failed) == "No symbol"
    assert _breakpoint_answer([]) == "no reply"


@needs_cxx
def test_a_program_the_debugger_could_not_load_at_first_is_loaded_again(tmp_path: Path, monkeypatch) -> None:
    """A freshly compiled file can be unreadable for a moment (Windows scanners)."""
    from algoverse.adapters.gdbmi import GdbSession

    real, calls = GdbSession.load_program, []

    def flaky(self) -> None:
        calls.append(1)
        if len(calls) > 1:
            real(self)

    monkeypatch.setattr(GdbSession, "load_program", flaky)
    source, saved = tmp_path / "main.cpp", tmp_path / "t.avtrace"
    source.write_text("int main() {\n    int a = 1;\n    a += 2;\n    return 0;\n}\n", encoding="utf-8")
    assert run_cpp(source, [], save=str(saved), open_browser=False) == 0
    events = [json.loads(line) for line in saved.read_text(encoding="utf-8").splitlines()]
    assert len(calls) == 2
    assert [e for e in events if e["k"] == "line"]
    assert events[-1]["complete"] is True
