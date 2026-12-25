"""A std::pair or std::tuple is recorded as a tuple object, as Python records its own (L-06)."""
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
#include <map>
#include <queue>
#include <set>
#include <tuple>
#include <vector>
int main() {
    std::vector<std::vector<std::pair<int, int>>> adj(2);
    adj[0].push_back({1, 5});
    std::vector<std::tuple<int, long long, int>> edges;
    edges.push_back({2, 1, 0});
    std::tuple<int, int, int> triple{4, 5, 6};
    std::set<std::pair<int, int>> seen;
    seen.insert({2, 3});
    std::map<std::pair<int, int>, std::pair<int, int>> moves;
    moves[{1, 2}] = {3, 4};
    std::queue<std::pair<std::pair<int, int>, int>> todo;
    todo.push({{7, 7}, 9});
    std::printf("%d\\n", adj[0][0].second + std::get<0>(triple));
    return 0;
}
"""


def _plain(value: dict, objects: dict) -> object:
    """A recorded value with its references followed."""
    if value["t"] != "ref":
        return value.get("v")
    snap = objects[value["oid"]]
    if snap["kind"] == "dict":
        return {_plain(k, objects): _plain(v, objects) for k, v in snap["entries"]}
    items = [_plain(v, objects) for v in snap["items"]]
    return tuple(items) if snap["kind"] == "tuple" else items


@needs_cxx
def test_pairs_and_tuples_are_tuple_objects(tmp_path):
    (tmp_path / "t.cpp").write_text(PROGRAM)
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0, run.stderr[-800:]
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    objects: dict[int, dict] = {}
    names: dict[str, dict] = {}
    for event in events:
        if event["k"] == "obj.new":
            objects[event["oid"]] = json.loads(json.dumps(event["snap"]))
        elif event["k"] == "obj.mut" and event["op"] == "replace":
            objects[event["oid"]] = event["snap"]
        elif event["k"] == "obj.mut" and event["op"] == "insert":
            objects[event["oid"]]["items"].append(event["v"])
        elif event["k"] == "obj.mut" and event["op"] == "set" and objects[event["oid"]]["kind"] == "dict":
            objects[event["oid"]]["entries"].append([event["path"][0], event["v"]])
        elif event["k"] == "var.set":
            names[event["name"]] = event["v"]
    shown = {name: _plain(value, objects) for name, value in names.items()}
    assert shown["adj"] == [[(1, 5)], []]
    assert shown["edges"] == [(2, 1, 0)]
    assert shown["triple"] == (4, 5, 6)
    assert shown["seen"] == [(2, 3)]
    assert shown["moves"] == {(1, 2): (3, 4)}
    assert shown["todo"] == [((7, 7), 9)]
    assert not [e for e in events if e["k"] == "gap"]
