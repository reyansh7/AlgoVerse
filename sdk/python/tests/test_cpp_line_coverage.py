"""Every line a C++ function runs is recorded, and what a call writes is its own.

A one-line guard, ``if (x) { ...; return; }``, is not the whole body of its function:
finishing from it would run the rest of the function without recording it.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")

PROGRAM = """#include <cstdio>
int cells[8];
void build(int node, int l, int r) {
    if (l == r) { cells[node] = l + 1; return; }
    int mid = (l + r) / 2;
    build(node * 2, l, mid);
    build(node * 2 + 1, mid + 1, r);
    cells[node] = cells[node * 2] + cells[node * 2 + 1];
}
void fill(int n) {
    if (n < 0) { return; }
    int twice = n * 2;
    cells[5] = twice;
}
int clamp(int n) {
    if (n > 100) { return 100; }
    int same = n;
    return same;
}
int sum(int a, int b) { return a + b; }
int main() {
    build(1, 0, 1);
    fill(4);
    int v = clamp(7);
    v = sum(v, cells[1]);
    int w = clamp(200);
    std::printf("%d %d %d\\n", v, cells[5], w);
    return 0;
}
"""


@pytest.fixture(scope="module")
def events(tmp_path_factory):
    where = tmp_path_factory.mktemp("cover")
    (where / "t.cpp").write_text(PROGRAM)
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=where, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.stdout.split() == [b"10", b"8", b"100"], run.stderr[-500:]
    return [json.loads(line) for line in (where / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _lines_by_frame(events):
    lines: dict[int, list[int]]
    names, lines = {}, {}
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "line":
            lines.setdefault(event["fr"], []).append(event["loc"]["l"])
    return [(names[fr], lines.get(fr, [])) for fr in sorted(names)]


@needs_cxx
def test_every_line_that_ran_is_recorded(events):
    assert _lines_by_frame(events)[1:] == [
        ("build", [4, 5, 6, 7, 8, 9]),
        ("build", [4, 9]),  # 9 is the closing brace a return jumps to
        ("build", [4, 9]),
        ("fill", [11, 12, 13, 14]),
        ("clamp", [16, 17, 18]),
        ("sum", [20]),
        ("clamp", [16, 19]),  # the guard was taken
    ]
    assert events[-1]["outcome"] == "return" and events[-1]["complete"] is True


@needs_cxx
def test_a_write_belongs_to_the_call_and_line_that_made_it(events):
    writes, names = [], {}
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "obj.mut":
            writes.append((names[event["fr"]], event["fr"], event["loc"]["l"]))
    build = sorted(fr for fr, name in names.items() if name == "build")
    fill = next(fr for fr, name in names.items() if name == "fill")
    assert writes == [("build", build[1], 4), ("build", build[2], 4), ("build", build[0], 8), ("fill", fill, 13)], writes


@needs_cxx
def test_a_value_returned_after_a_guard_is_recorded(events):
    returns = [e["v"]["v"] for e in events if e["k"] == "frame.exit" and e.get("v", {}).get("t") == "int"]
    assert returns == [7, 10, 100], returns


RETURNING = """#include <cstdio>
int memo[4];
int seen[4];
int out[4];
int total;
int keep(int n) {
    return memo[n] = n * 10;
}
void bump() { total++; }
int mark(int i) {
    seen[i] = 1;
    return i + 5;
}
int main() {
    keep(2);
    bump();
    out[1] = mark(3);
    std::printf("%d %d %d\\n", memo[2], total, out[1] + seen[3]);
    return 0;
}
"""


@needs_cxx
def test_what_a_returning_line_writes_belongs_to_the_callee(tmp_path):
    (tmp_path / "t.cpp").write_text(RETURNING)
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.stdout.split() == [b"20", b"1", b"9"], run.stderr[-500:]
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert [e["seq"] for e in events] == list(range(len(events)))
    names, gone, writes = {}, set(), []
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "frame.exit":
            gone.add(event["fr"])
        elif event["k"] == "obj.mut" or (event["k"] == "var.set" and event["name"] == "total" and event["v"]["v"]):
            assert event["fr"] not in gone, event  # before its frame closes
            writes.append((names.get(event["fr"]), event["loc"]["l"]))
    assert writes == [("keep", 7), ("bump", 9), ("mark", 11), ("main", 17)], writes


@needs_cxx
def test_code_in_a_local_header_is_not_claimed_as_recorded(tmp_path):
    (tmp_path / "helper.h").write_text("inline int twice(int n) {\n    int r = n * 2;\n    return r;\n}\n")
    (tmp_path / "plain.h").write_text("#define LIMIT 3\nstruct Pair { int a; int b; };\n")
    (tmp_path / "t.cpp").write_text(
        '#include <cstdio>\n#include "helper.h"\n#include "plain.h"\n'
        "int main() {\n    std::printf(\"%d\\n\", twice(LIMIT));\n    return 0;\n}\n")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.stdout.split() == [b"6"], run.stderr[-500:]
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    [gap] = [e for e in events if e["k"] == "gap"]
    assert gap["detail"].endswith(": helper.h") and events[-1]["complete"] is False, (gap, events[-1])


@needs_cxx
def test_a_body_below_its_header_still_gives_its_value(tmp_path):
    (tmp_path / "t.cpp").write_text(
        "#include <cstdio>\nint plus(int a)\n{ return a + 1; }\n"
        "int main() {\n    int v = plus(4);\n    std::printf(\"%d\\n\", v);\n    return 0;\n}\n")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.stdout.split() == [b"5"], run.stderr[-500:]
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert [e["v"]["v"] for e in events if e["k"] == "frame.exit" and e.get("v", {}).get("t") == "int"] == [5]
