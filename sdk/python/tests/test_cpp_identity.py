"""One live object has one id, however the program reaches it.

Re-creations of findings from an independent QA run; its programs were not available.
"""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _replay(events):
    """Objects, latest frame bindings and latest global bindings after the recording."""
    objects: dict[int, object] = {}
    bindings: dict[tuple, dict] = {}
    for e in events:
        if e["k"] == "obj.new":
            snap = e["snap"]
            objects[e["oid"]] = (
                {} if snap["kind"] == "object"
                else list(snap["items"]) if "items" in snap
                else {k["v"]: v for k, v in snap["entries"]}
            )
        elif e["k"] == "obj.mut":
            if e["op"] == "attr.set":
                objects[e["oid"]][e["path"][0]["v"]] = e["v"]
            elif e["op"] == "replace":
                snap = e["snap"]
                objects[e["oid"]] = list(snap["items"]) if "items" in snap else {k["v"]: v for k, v in snap["entries"]}
            elif e["op"] == "set":
                path = e["path"][0]
                target = objects[e["oid"]]
                target[path["v"] if isinstance(path, dict) else path] = e["v"]
        elif e["k"] == "var.set":
            where = "global" if e["scope"] == "global" else e["fr"]
            bindings[where, e["name"]] = e["v"]
    return objects, bindings


def _plain(objects, value):
    if value.get("t") == "ref":
        held = objects[value["oid"]]
        if isinstance(held, dict):
            return {k: _plain(objects, v) for k, v in held.items()}
        return [_plain(objects, v) for v in held]
    return value.get("v")


MEMBER_GRAPH = """#include <iostream>
#include <vector>
using namespace std;
class Solution {
    vector<vector<int>> graph;
public:
    void addEdge(int u, int v) {
        graph[u].push_back(v);
        graph[v].push_back(u);
    }
    int run(int n) {
        graph.resize(n);
        addEdge(0, 1);
        addEdge(1, 2);
        addEdge(1, 3);
        return graph[1].size();
    }
};
int main() {
    Solution s;
    int r = s.run(4);
    cout << r << endl;
    return 0;
}
"""


@needs_cxx
def test_a_member_used_by_its_bare_name_is_not_also_a_global(tmp_path):
    events, result = _record(tmp_path, "main.cpp", MEMBER_GRAPH)
    assert result.split() == [b"3"]
    assert not [e for e in events if e["k"] == "var.set" and e.get("scope") == "global"]
    objects, bindings = _replay(events)
    (main,) = {e["fr"] for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "main"}
    solution = bindings[main, "s"]
    assert _plain(objects, solution)["graph"] == [[1], [0, 2, 3], [1], [1]]
    assert events[-1]["complete"] is True


TYPEDEF_GLOBAL = """#include <iostream>
#include <vector>
using Grid = std::vector<std::vector<int>>;
Grid grid(2);
void add() {
    grid[0].push_back(3);
}
int main() {
    add();
    std::cout << grid[0].size() << std::endl;
    return 0;
}
"""


@needs_cxx
def test_a_typedefed_global_container_is_still_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", TYPEDEF_GLOBAL)
    objects, bindings = _replay(events)
    assert _plain(objects, bindings["global", "grid"]) == [[3], []]
    assert events[-1]["complete"] is True
