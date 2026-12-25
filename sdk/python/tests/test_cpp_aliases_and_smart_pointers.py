"""N-C3: a name the program gave a library type (``typedef pair<..> PII``) and smart pointers held in a
container are recorded as the values they are, or the trace says they are not.

The expectations are the program's own literals. The programs are generic shapes, not benchmark problems.
"""
from __future__ import annotations

import json
import subprocess
import sys
from typing import Any

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_objects import library_name
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")


def _record(tmp_path, source: str) -> list[dict[str, Any]]:
    (tmp_path / "t.cpp").write_text(source)
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "t.cpp"), "--no-open", "--save", str(tmp_path / "t.avtrace")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=250, check=True, env=ENV)
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _final(events: list[dict[str, Any]]) -> dict[str, Any]:
    """Each variable's last value with every reference followed, rebuilt from the events alone."""
    objects: dict[int, Any] = {}
    names: dict[str, Any] = {}
    for e in events:
        if e["k"] == "obj.new":
            objects[e["oid"]] = json.loads(json.dumps(e["snap"]))
        elif e["k"] == "obj.mut" and e["oid"] in objects:
            o, op = objects[e["oid"]], e["op"]
            if op == "replace":
                objects[e["oid"]] = json.loads(json.dumps(e["snap"]))
            elif op == "attr.set":
                o.setdefault("attrs", {})[e["path"][0]["v"]] = e["v"]
        elif e["k"] == "var.set":
            names[e["name"]] = e["v"]

    def show(v: dict[str, Any], depth: int = 0) -> Any:
        if v.get("t") == "ref":
            o = objects.get(v["oid"])
            if o is None or depth > 6:
                return "<ref>"
            if "attrs" in o:
                return {k: show(x, depth + 1) for k, x in o["attrs"].items()}
            if "items" in o:
                return [show(x, depth + 1) for x in o["items"]]
            return "<" + str(o.get("kind")) + ">"
        return v.get("v", v.get("t"))

    return {n: show(v) for n, v in names.items()}


def test_a_typedef_of_a_library_type_names_that_type():
    described = "type = struct std::pair<int, int> [with _T1 = int, _T2 = int] {\n    _T1 first;\n    _T2 second;\n}"
    assert library_name(described) == "std::pair<int, int>"
    assert library_name("type = std::pair<int, std::vector<int, std::allocator<int> > >") == "std::pair<int, std::vector<int, std::allocator<int> > >"


@pytest.mark.parametrize("described", [
    "type = struct Point {\n    int x;\n    int y;\n}",   # the program's own class
    "type = int",
    "type = std::vector<int, std::allocator<int> >",       # read as a container elsewhere
])
def test_a_program_class_or_a_container_is_not_taken_for_an_alias(described):
    assert library_name(described) is None


ALIASES = """#include <iostream>
#include <utility>
using namespace std;
typedef pair<int, int> PII;
using PLL = pair<long long, long long>;
int main() {
    PII p = {4, 5};
    PLL r = {6, 7};
    pair<int, int> q = {1, 2};
    p.first = 40;
    cout << p.first + r.second + q.first << endl;
    return 0;
}
"""


@needs_cxx
def test_a_typedef_of_a_pair_is_recorded_with_its_values(tmp_path):
    events = _record(tmp_path, ALIASES)
    state = _final(events)
    assert state["q"] == [1, 2]
    assert state["p"] == [40, 5]
    assert state["r"] == [6, 7]
    assert not [e for e in events if e["k"] == "gap"], [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True


SMART = """#include <iostream>
#include <memory>
#include <vector>
using namespace std;
struct Node {
    int val;
    shared_ptr<Node> next;
    Node(int v) : val(v) {}
};
int main() {
    auto a = make_shared<Node>(1);
    auto b = make_shared<Node>(2);
    a->next = b;
    vector<shared_ptr<Node>> pool;
    pool.push_back(a);
    pool.push_back(b);
    b->val = 20;
    cout << pool[0]->next->val << endl;
    return 0;
}
"""


@needs_cxx
def test_shared_pointers_in_a_vector_refer_to_the_objects_they_own(tmp_path):
    events = _record(tmp_path, SMART)
    text = json.dumps([e.get("snap") for e in events if e["k"] in {"obj.new", "obj.mut"}])
    assert "_M_ptr" not in text and "_Sp_counted" not in text and "__shared_ptr" not in text, "the debugger's dump of a smart pointer was recorded as a value"
    state = _final(events)
    assert state["pool"] == [{"val": 1, "next": {"val": 20, "next": "none"}}, {"val": 20, "next": "none"}], state["pool"]
    refs = [i for e in events if e["k"] in {"obj.new", "obj.mut"} for i in (e.get("snap") or {}).get("items", []) if i.get("t") == "ref"]
    assert refs, "the vector's elements should be references to the nodes, not copies"


NESTED = """#include <iostream>
#include <map>
#include <string>
using namespace std;
int main() {
    map<string, map<string, int>> nested;
    nested["x"]["y"] = 1;
    cout << nested.size() << endl;
    return 0;
}
"""


@needs_cxx
def test_a_map_held_in_a_map_is_never_recorded_as_a_printout(tmp_path):
    events = _record(tmp_path, NESTED)
    text = json.dumps([e.get("v") for e in events if e["k"] == "obj.mut"])
    assert "_M_t" not in text and "_Rb_tree" not in text, "the debugger's dump of a library object was recorded as a value"
    gaps = [e for e in events if e["k"] == "gap"]
    assert gaps and events[-1]["complete"] is False, "a value that could not be read must be a gap, and the trace incomplete"


REFERENCE_LOOPS = """#include <cstdio>
#include <vector>
struct P { int a; int b; };
int main() {
    std::vector<int> v{1, 2, 3};
    int t = 0;
    for (int& y : v) t += y;
    std::vector<P> ps{{1, 2}, {3, 4}};
    for (auto& q : ps) t += q.a;
    printf("%d\\n", t);
}
"""


@needs_cxx
def test_a_one_line_range_for_over_numbers_by_reference_records_each_turn(tmp_path):
    events = _record(tmp_path, REFERENCE_LOOPS)
    turns = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "y" and e["v"]["t"] == "int"]
    assert turns == [1, 2, 3], turns


@needs_cxx
def test_a_one_line_range_for_over_objects_by_reference_names_each_element(tmp_path):
    events = _record(tmp_path, REFERENCE_LOOPS)
    assert not [e for e in events if e["k"] == "gap"], [e for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
    named = [e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == "q" and e["v"]["t"] == "ref"]
    assert len(named) == 2 and len(set(named)) == 2, named
    garbage = [e["v"]["v"] for e in events if e["k"] == "obj.mut" and e["v"].get("t") == "int" and abs(e["v"]["v"]) > 1000]
    assert not garbage, garbage


PAIRS_IN_MAPS = """#include <cstdio>
#include <map>
#include <set>
#include <unordered_map>
#include <utility>
using namespace std;
int main() {
    map<int, pair<int, int>> byId;
    byId[1] = {2, 3};
    unordered_map<int, pair<int, int>> hashed;
    hashed[4] = {5, 6};
    set<pair<int, int>> seen;
    seen.insert({7, 8});
    map<pair<int, int>, int> cost;
    cost[{9, 10}] = 11;
    printf("%d\\n", (int)(byId.size() + hashed.size()));
    return 0;
}
"""


@needs_cxx
def test_pairs_in_maps_and_sets_are_recorded_like_pairs_in_sequences(tmp_path):
    events = _record(tmp_path, PAIRS_IN_MAPS)
    # A pair is a tuple object; follow its reference to the numbers it holds.
    tuples = {e["oid"]: tuple(i["v"] for i in e["snap"]["items"]) for e in events
              if e["k"] == "obj.new" and e["snap"]["kind"] == "tuple"}

    def held(value: dict) -> object:
        return tuples[value["oid"]] if value.get("t") == "ref" else value.get("v")

    written = [(held(e.get("path", [{}])[0]), held(e.get("v", {}))) for e in events if e["k"] == "obj.mut"]
    assert (1, (2, 3)) in written and (4, (5, 6)) in written and ((9, 10), 11) in written, written
    assert (None, (7, 8)) in written, written
    assert not [e for e in events if e["k"] == "gap"], [e["detail"] for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
