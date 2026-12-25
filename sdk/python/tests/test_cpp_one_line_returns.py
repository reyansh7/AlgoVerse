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


# Union-find as it is usually written: the loop's own braces and the return share the line.
FIND = """#include <cstdio>
#include <vector>
struct DSU {
    std::vector<int> p{1, 2, 3, 3};
    int find(int x) { while (p[x] != x) { p[x] = p[p[x]]; x = p[x]; } return x; }
    int fill(int n) { for (int i = 0; i < n; i++) { p[i] = i; } return p[n - 1]; }
};
int main() {
    DSU d;
    int a = d.find(0);
    int b = d.find(3);
    int c = d.fill(4);
    printf("%d %d %d %d\\n", a, b, c, d.p[0]);
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_a_one_line_method_with_a_braced_loop_reports_what_it_returned(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", FIND)
    names = {e["fr"]: e["fn"]["name"] for e in events if e["k"] == "frame.enter"}
    returned = [(names[e["fr"]], (e.get("v") or {}).get("v")) for e in events
                if e["k"] == "frame.exit" and names[e["fr"]] in ("find", "fill")]
    assert returned == [("find", 3), ("find", 3), ("fill", 3)]
    locals_of = {name: [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == name] for name in "abcix"}
    assert (locals_of["a"], locals_of["b"], locals_of["c"]) == ([3], [3], [3])
    assert locals_of["x"] == [2, 3] and locals_of["i"] == [0, 1, 2, 3], locals_of  # the turns are still recorded
    assert not [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
