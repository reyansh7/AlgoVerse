"""A method written on one line reports what it returned, whatever precedes the return."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <iostream>
#include <vector>
struct Stack {
    std::vector<int> d;
    void push(int x) { d.push_back(x); }
    int pop() { int v = d.back(); d.pop_back(); return v; }
    int size() { return (int)d.size(); }
    int both(int x) { x++; return x + size(); }
};
int main() {
    Stack s;
    s.push(4);
    s.push(5);
    int b = s.pop();
    int f = s.both(1);
    std::cout << b << f << std::endl;
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_one_line_methods_report_their_return_values(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    names = {e["fr"]: e["fn"]["name"] for e in events if e["k"] == "frame.enter"}
    returned = {names[e["fr"]]: (e.get("v") or {}).get("v") for e in events if e["k"] == "frame.exit"}
    assert returned["pop"] == 5
    assert returned["both"] == 3
    assert not [e for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
