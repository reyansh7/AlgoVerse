"""One live object has one id, however the program reaches it.

Re-creations of findings from an independent QA run; its programs were not available.
"""
from __future__ import annotations

from typing import Any

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _replay(events):
    """Objects, latest frame bindings and latest global bindings after the recording."""
    objects: dict[int, Any] = {}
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


def _frames(events, name):
    return [e["fr"] for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == name]


def _refs(events, fr, name):
    """Every object id ``name`` was bound to in frame ``fr``."""
    return {e["v"]["oid"] for e in events
            if e["k"] == "var.set" and e.get("fr") == fr and e["name"] == name and e["v"].get("t") == "ref"}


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
    (main,) = _frames(events, "main")
    solution = bindings[main, "s"]
    assert _plain(objects, solution)["graph"] == [[1], [0, 2, 3], [1], [1]]
    # ``this`` is the Solution, never its first member, which shares its address.
    for fr in _frames(events, "run") + _frames(events, "addEdge"):
        assert _refs(events, fr, "this") == {solution["oid"]}
    assert events[-1]["complete"] is True


BOARD_POINTER = """#include <iostream>
#include <vector>
using namespace std;
class Solution {
    vector<vector<char>>* board;
    int count;
public:
    void mark(int r, int c) {
        (*board)[r][c] = 'x';
        count += 1;
    }
    void solve(vector<vector<char>>& b) {
        board = &b;
        count = 0;
        mark(0, 0);
        mark(1, 1);
    }
};
int main() {
    vector<vector<char>> board(2, vector<char>(2, '.'));
    Solution s;
    s.solve(board);
    cout << board[0][0] << board[1][1] << endl;
    return 0;
}
"""


@needs_cxx
def test_a_member_pointer_names_the_callers_container(tmp_path):
    events, result = _record(tmp_path, "main.cpp", BOARD_POINTER)
    assert result.split() == [b"xx"]
    objects, bindings = _replay(events)
    (main,) = _frames(events, "main")
    board, solution = bindings[main, "board"], bindings[main, "s"]
    assert not [e for e in events if e["k"] == "var.set" and e.get("scope") == "global"]
    assert objects[solution["oid"]]["board"] == board
    for fr in _frames(events, "solve") + _frames(events, "mark"):
        assert _refs(events, fr, "this") == {solution["oid"]}
    # The board changes while ``mark`` runs, not only once ``main`` is back.
    exit_of_first_mark = next(i for i, e in enumerate(events)
                              if e["k"] == "frame.exit" and e["fr"] == _frames(events, "mark")[0])
    then, _ = _replay(events[:exit_of_first_mark])
    assert _plain(then, board) == [["x", "."], [".", "."]]
    assert _plain(objects, board) == [["x", "."], [".", "x"]]
    assert events[-1]["complete"] is True


MEMBER_REFERENCES = """#include <iostream>
#include <vector>
using namespace std;
struct Solution {
    vector<vector<int>> rows;
    vector<int>& out;
    void add(vector<int>& row) { row.push_back(5); out.push_back(1); }
    void run() {
        rows.resize(2);
        vector<int>& second = rows[1];
        second.push_back(4);
        add(rows[1]);
        for (auto& e : rows) {
            e.push_back(9);
        }
    }
};
int main() {
    vector<int> seen;
    Solution s{{}, seen};
    s.run();
    cout << seen.size() << endl;
    return 0;
}
"""


@needs_cxx
def test_references_to_members_and_rows_share_their_ids(tmp_path):
    events, result = _record(tmp_path, "main.cpp", MEMBER_REFERENCES)
    assert result.split() == [b"1"]
    objects, bindings = _replay(events)
    (main,) = _frames(events, "main")
    (run,) = _frames(events, "run")
    (add,) = _frames(events, "add")
    solution = objects[bindings[main, "s"]["oid"]]
    assert solution["out"] == bindings[main, "seen"]
    row0, row1 = (item["oid"] for item in objects[solution["rows"]["oid"]])
    assert _refs(events, run, "second") == {row1}
    assert _refs(events, add, "row") == {row1}
    assert _refs(events, run, "e") == {row0, row1}
    assert _plain(objects, solution["rows"]) == [[9], [4, 5, 9]]
    assert events[-1]["complete"] is True


REUSED_STACK = """#include <iostream>
#include <vector>
struct Box { int v; };
int use(int k) {
    Box b{k};
    std::vector<int> held{k};
    return b.v + held[0];
}
int main() {
    int a = use(1);
    int c = use(2);
    std::cout << a + c << std::endl;
    return 0;
}
"""


@needs_cxx
def test_a_reused_address_is_a_new_object(tmp_path):
    events, result = _record(tmp_path, "main.cpp", REUSED_STACK)
    assert result.split() == [b"6"]
    first, second = _frames(events, "use")
    for name in ("b", "held"):
        assert _refs(events, first, name) and _refs(events, second, name)
        assert not _refs(events, first, name) & _refs(events, second, name)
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
