"""G3: containers owned through smart pointers, string parameters, and memory released by a one-line loop.

Generic programs written for these tests; the expectations are what each program does.
"""
from __future__ import annotations

import json
import subprocess
import sys
from typing import Any

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import reads_only
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")


def _record(tmp_path, source: str) -> list[dict[str, Any]]:
    (tmp_path / "t.cpp").write_text(source)
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "t.cpp"), "--no-open", "--save", str(tmp_path / "t.avtrace")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=250, check=True, env=ENV)
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _gaps(events):
    return [e["detail"] for e in events if e["k"] == "gap"]


def test_the_commas_of_a_library_type_are_not_a_comma_operator():
    assert reads_only("(*((std::vector<int, std::allocator<int> > *) 0xc6))._M_impl._M_finish-1")
    assert reads_only("(*((std::map<int, std::vector<int, std::allocator<int> >, std::less<int> > *) 0x10))._M_t")
    assert not reads_only("a, b")
    assert not reads_only("x = 3")
    assert not reads_only("f(1)")
    assert not reads_only("a<b, c>d")


SHARED = """#include <iostream>
#include <memory>
#include <vector>
using namespace std;
typedef shared_ptr<vector<int>> Row;
vector<Row> swapRows(vector<Row> m, int i, int j) {
    Row a = m[i];
    Row b = m[j];
    m[i] = b;
    m[j] = a;
    Row c = m[j];
    (*a)[0] = -1;
    return m;
}
int main() {
    vector<Row> m(3);
    for (int x = 0; x < 3; x++) { m[x] = make_shared<vector<int>>(2); (*m[x])[0] = x + 5; }
    for (auto& row : swapRows(m, 0, 2)) cout << (*row)[0] << " ";
    cout << endl;
}
"""


@needs_cxx
def test_every_pointer_to_one_owned_vector_names_the_same_object_and_sees_its_changes(tmp_path):
    events = _record(tmp_path, SHARED)
    assert not _gaps(events), _gaps(events)
    assert events[-1]["complete"] is True
    entered = {e["fr"]: e["fn"]["name"] for e in events if e["k"] == "frame.enter"}
    last: dict[str, Any] = {}
    for e in events:
        if e["k"] == "var.set" and entered.get(e["fr"]) == "swapRows" and e["name"] in {"a", "b", "c"}:
            last[e["name"]] = e["v"]
    assert last["a"]["t"] == "ref" and last["a"] == last["c"] and last["a"] != last["b"], last
    contents = {}
    for e in events:
        if e["k"] == "obj.new" and e["oid"] == last["a"]["oid"]:
            contents = e["snap"]
        elif e["k"] == "obj.mut" and e["oid"] == last["a"]["oid"] and e.get("op") == "replace":
            contents = e["snap"]
    assert contents["items"][0] == {"t": "int", "v": -1}, "the change made through a is seen through c"


STRING_PARAM = """#include <iostream>
#include <string>
using namespace std;
int count(const string& s, string t, char c) {
    int n = 0;
    for (char x : s) if (x == c) n++;
    return n + (int)t.size();
}
int main() {
    string word = "banana";
    cout << count(word, "xy", 'a') << endl;
}
"""


@needs_cxx
def test_a_string_parameter_is_recorded_as_its_text_by_reference_or_by_value(tmp_path):
    events = _record(tmp_path, STRING_PARAM)
    assert not _gaps(events), _gaps(events)
    assert events[-1]["complete"] is True
    entry = next(e for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "count")
    args = {a["name"]: a["v"] for a in entry["args"]}
    assert args["s"] == {"t": "str", "v": "banana"} and args["t"] == {"t": "str", "v": "xy"}, args


RELEASES = """#include <iostream>
#include <vector>
using namespace std;
struct Node { int val; Node* next; Node(int v) : val(v), next(nullptr) {} };
int main() {
    vector<Node*> keep;
    for (int v : {4, 5, 6, 7}) {
        Node* node = new Node(v);
        if (v % 2 == 0) keep.push_back(node);
        else delete node;
        node = nullptr;
    }
    int total = 0;
    for (Node* k : keep) total += k->val;
    for (Node* k : keep) delete k;
    cout << total << endl;
}
"""


@needs_cxx
def test_memory_released_by_a_one_line_loop_over_pointers_is_followed(tmp_path):
    events = _record(tmp_path, RELEASES)
    assert not _gaps(events), _gaps(events)
    assert events[-1]["complete"] is True
    made = [e for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Node"]
    firsts = []
    for node in made:
        mut = next(e for e in events if e["k"] == "obj.mut" and e["oid"] == node["oid"] and e["path"][0]["v"] == "val")
        firsts.append(mut["v"]["v"])
    assert firsts == [4, 5, 6, 7], "each allocation is its own object holding its own value, though addresses are reused"
