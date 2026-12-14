"""One-line operators that build the value they return report it."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <iostream>

struct Vec2 {
    double x, y;
    Vec2(double a = 0, double b = 0) : x(a), y(b) {}
    Vec2 operator+(const Vec2& o) const { return Vec2(x + o.x, y + o.y); }
    Vec2 operator*(double k) const { return Vec2(x * k, y * k); }
};

int main() {
    Vec2 pos(0, 0), vel(2, 1);
    for (int i = 0; i < 3; i++) {
        pos = pos + vel * 0.5;
    }
    std::cout << pos.x << " " << pos.y << std::endl;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_operators_returning_a_new_object_report_it(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    assert not [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
    objects = {e["oid"]: e["snap"] for e in events if e["k"] == "obj.new"}
    assert len(objects) >= 1
    exits = [e for e in events if e["k"] == "frame.exit" and e.get("v", {}).get("t") == "ref"]
    assert len(exits) == 6  # operator* and operator+, three times each
