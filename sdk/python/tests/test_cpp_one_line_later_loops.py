"""A later loop's variable on the same line is not read before that loop has set it."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_loops import inner_names, later_loop_names
from test_native_value_capture import _record


@pytest.mark.parametrize("line, names", [
    ("for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) cin >> g[i][j];", {"j": 2}),
    ("for (int i = 0; i < n; i++) { for (int j = 0, k = 1; j < n; j++) { for (size_t q = 0; q < k; q++) t++; } }",
     {"j": 2, "k": 2, "q": 3}),
    ("while (x) x--; for (int k = 0; k < 2; k++) t++;", {"k": 2}),
    ("for (int i = 0; i < 2; i++) a++; for (int i = 0; i < 2; i++) b++;", {}),
    ("for (int i = 0; i < n; i++) t++;", {}),
    ('puts("for (int z = 0;;)"); for (int i = 0; i < n; i++) t++;', {}),
])
def test_the_variables_of_loops_after_the_first_are_listed(line, names):
    assert later_loop_names(line) == names


PROGRAM = """#include <cstdio>
int total = 0;
int main() {
    int g[2][2] = {{1, 2}, {3, 4}};
    for (int turn = 0; turn < 2; turn++) {
        for (int r = 0; r < 2; r++) for (int c = 0; c < 2; c++) total += g[r][c];
    }
    for (int i = 0; i < 2; i++) total += i; for (int k = 0; k < 3; k++) total += k;
    for (int a = 0; a < 2; a++) { for (int b = 0; b < 2; b++) { for (int d = 0; d < 2; d++) total++; } }
    printf("%d\\n", total);
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_nothing_is_read_from_a_loop_that_has_not_started(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    read = {name: {e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == name} - {None}
            for name in ("r", "c", "i", "k", "a", "b", "d")}
    assert (read["r"], read["i"], read["a"]) == ({0, 1}, {0, 1}, {0, 1}), read
    for name, most in (("c", 2), ("b", 2), ("d", 2), ("k", 3)):
        assert {0, 1} <= read[name] <= set(range(most + 1)), (name, read)


@pytest.mark.parametrize("line, names", [
    ("do { int w = m + 7; total += w; m++; } while (m < 2);", {"w"}),
    ("do { if (m) { int a = 1, b = 2; } } while (--m); int after = 0;", {"a", "b"}),
    ("do { total++; } while (--m > 0); int after = 0;", set()),
])
def test_what_a_one_line_do_body_declares_is_listed(line, names):
    assert inner_names(line) == names


DO = """#include <cstdio>
int total = 0;
int main() {
    int m = 0;
    do { int w = m + 7; total += w; m++; } while (m < 2);
    printf("%d\\n", total);
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_a_variable_of_a_one_line_do_body_is_not_dropped_silently(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", DO)
    assert [e["detail"] for e in events if e["k"] == "gap"] == [
        "a variable declared inside a loop written on one line (line 5) is not recorded"]
    assert events[-1]["complete"] is False


# The loop the count waits for may never stop the debugger: a branch not taken, or a
# ``while (true)`` left by ``break``. A variable held back for that reason must not be silent.
BROKEN_OUT = """#include <cstdio>
int total = 0;
int main() {
    while (true) { for (int j = 0; j < 3; j++) total++; break; }
    printf("%d\\\\n", total);
    return 0;
}
"""
BRANCH = """#include <cstdio>
int total = 0;
int main() {
    int n = 3;
    if (n > 5) for (int i = 0; i < n; i++) total += i; else for (int k = 0; k < n; k++) total++;
    printf("%d\\\\n", total);
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
@pytest.mark.parametrize("source, name", [(BROKEN_OUT, "j"), (BRANCH, "k")])
def test_a_held_back_loop_variable_is_recorded_or_named(tmp_path, source, name):
    events, _ = _record(tmp_path, "main.cpp", source)
    read = {e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == name}
    named = [e["detail"] for e in events if e["k"] == "gap" and f"loop variable {name} " in e["detail"]]
    assert {0, 1, 2} <= read or (named and events[-1]["complete"] is False), (read, named)
