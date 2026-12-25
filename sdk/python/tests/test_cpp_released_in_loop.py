"""Memory released by a one-line loop is not read again as if it still held values."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <iostream>
#include <vector>
struct Node { int val; Node* next; Node(int v) : val(v), next(nullptr) {} };
int main() {
    Node* nodes[4];
    for (int i = 0; i < 4; i++) nodes[i] = new Node(i * 10);
    for (int i = 0; i < 3; i++) nodes[i]->next = nodes[i + 1];
    Node* head = nodes[0];
    %s
    std::cout << "done" << std::endl;
    return 0;
}
"""

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _values(events):
    return {e["v"]["v"] for e in events
            if e["k"] == "obj.mut" and e.get("path") == [{"t": "str", "v": "val"}] and e["v"].get("t") == "int"}


@needs_cxx
def test_a_counted_release_loop_keeps_the_last_values(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM % "for (int i = 0; i < 4; i++) delete nodes[i];")
    assert _values(events) <= {0, 10, 20, 30}
    assert events[-1]["complete"] is True


@needs_cxx
def test_an_untracked_release_loop_is_reported(tmp_path):
    # A loop the tracer cannot list the releases of (a ``while`` with a moving index) stays a declared gap.
    body = "int k = 0; while (k < 4) delete nodes[k++];"
    events, _ = _record(tmp_path, "main.cpp", PROGRAM % body)
    assert any(e["k"] == "gap" and "released" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False


@needs_cxx
def test_a_range_for_release_loop_over_a_vector_of_pointers_is_followed(tmp_path):
    # This program was the example of an untracked loop until the pointers of a range-for were read from the
    # vector before the loop runs. Now every release is known, nothing is read afterwards, and the recording is whole.
    body = "std::vector<Node*> all(nodes, nodes + 4);\n    for (Node* p : all) delete p;"
    events, _ = _record(tmp_path, "main.cpp", PROGRAM % body)
    assert _values(events) <= {0, 10, 20, 30}
    assert not any(e["k"] == "gap" for e in events)
    assert events[-1]["complete"] is True
