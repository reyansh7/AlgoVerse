"""Regressions found by an independent review of the C++ identity and loop work."""
from __future__ import annotations

import json

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _trace_here(tmp_path, source, monkeypatch):
    """Record in this process, so that a test can stand in for the debugger."""
    from algoverse.adapters.cpp import run_cpp

    path = tmp_path / "main.cpp"
    path.write_text(source, encoding="utf-8")
    out = tmp_path / "t.avtrace"
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    run_cpp(path, [], save=str(out), open_browser=False)
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]


def _entered(events, name):
    return [e["fr"] for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == name]


def _bound(events, fr, name):
    """Every object id ``name`` was bound to in frame ``fr``."""
    return {e["v"]["oid"] for e in events
            if e["k"] == "var.set" and e.get("fr") == fr and e["name"] == name and e["v"].get("t") == "ref"}


def _attribute(events, oid, name):
    """The values the member ``name`` of object ``oid`` was set to."""
    return [e["v"] for e in events
            if e["k"] == "obj.mut" and e.get("oid") == oid and e.get("path") == [{"t": "str", "v": name}]]


TWO_TURNS = """#include <iostream>
int main() {
    int t = 0;
    for (int i = 0; i < 0; i++) t += i;
    for (int i = 0; i < 2; i++) t += i;
    int j = 0;
    while (j < 0) j += 1;
    while (j < 2) j += 1;
    std::cout << t << j << std::endl;
    return 0;
}
"""


@needs_cxx
def test_loops_that_cannot_be_followed_make_the_trace_incomplete(tmp_path, monkeypatch):
    from algoverse.adapters.gdbmi import GdbSession

    real = GdbSession.cmd_many

    def refuse(self, commands, **kwargs):
        if commands and commands[0].startswith("-break-insert *"):
            return [[{"kind": "^", "cls": "error", "results": {"msg": "refused"}}] for _ in commands]
        return real(self, commands, **kwargs)

    monkeypatch.setattr(GdbSession, "cmd_many", refuse)
    events = _trace_here(tmp_path, TWO_TURNS, monkeypatch)
    assert any(e["k"] == "gap" and "one line" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False
