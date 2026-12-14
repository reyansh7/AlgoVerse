"""A variable declared again is unset until its line has run, whatever an earlier one held."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <iostream>
static int noise() { volatile int junk[64]; for (int k = 0; k < 64; k++) junk[k] = 77777; return junk[3]; }
int total() {
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        int step = i + 1;
        sum += step;
    }
    noise();
    for (int i = 3; i < 5; i++) {
        int step = i;
        sum += step;
    }
    for (int i = 5; i < 6; i++) sum += i;
    return sum;
}
int main() {
    std::cout << total() << std::endl;
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_a_redeclared_loop_variable_never_shows_a_leftover(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    seen: dict[str, set[int]] = {}
    for event in events:
        if event["k"] == "var.set" and event["v"].get("t") == "int" and event["name"] in {"i", "step"}:
            seen.setdefault(event["name"], set()).add(event["v"]["v"])
    assert seen["i"] <= {0, 1, 2, 3, 4, 5, 6}
    assert seen["step"] <= {1, 2, 3, 4}
    assert {0, 1, 3, 4} <= seen["i"] and {1, 2, 3, 4} <= seen["step"]
