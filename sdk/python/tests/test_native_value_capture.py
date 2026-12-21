"""Every value a C or C++ program holds is recorded with its own type, or the trace says it is not.

The expectations are the program's own literals, so they are independent of the tracer.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import jsonschema
import pytest

from algoverse.adapters import gdbmi
from algoverse.adapters.c import find_gdb
from algoverse.adapters.csharp import find_dotnet, find_netcoredbg
from algoverse.adapters.go import find_dlv, find_go
from algoverse.adapters.rust import find_rustc
from test_trace_fidelity import _record, needs_cxx, needs_java, oracle

SCALARS = """#include <cstdint>
#include <cstddef>
typedef long long ll;
using real = double;
enum Color { RED, GREEN, BLUE };
enum class Mode : char { OFF, ON };
void take(double a, bool b, char c, Color e, ll n) {
    a = a + 1;
}
int main() {
    double d = 1.5;
    double whole = 2;
    float f = 0.25f;
    bool flag = true;
    char ch = 'x';
    unsigned char byte = 200;
    char newline = '\\n';
    Color color = GREEN;
    Mode mode = Mode::ON;
    unsigned int u = 4000000000u;
    short small = -7;
    ll big = 9000000000LL;
    real r = 3.5;
    const double k = 6.5;
    size_t count = 12;
    take(d, flag, ch, color, big);
    d = 2.5;
    flag = false;
    ch = 'y';
    color = BLUE;
    return 0;
}
"""

FINAL = {
    "d": ("float", 2.5), "whole": ("float", 2.0), "f": ("float", 0.25), "flag": ("bool", False),
    "ch": ("str", "y"), "byte": ("int", 200), "newline": ("str", "\n"), "color": ("str", "BLUE"),
    "mode": ("str", "Mode::ON"), "u": ("int", 4000000000), "small": ("int", -7), "big": ("int", 9000000000),
    "r": ("float", 3.5), "k": ("float", 6.5), "count": ("int", 12),
}
ARGS = {"a": ("float", 2.5), "b": ("bool", True), "c": ("str", "x"), "e": ("str", "GREEN"), "n": ("int", 9000000000)}

FIELDS = """#include <functional>
#include <string>
#include <utility>
enum Color { RED, GREEN, BLUE };
struct Base { int inherited; };
struct Gear : Base {
    double ratio;
    bool live;
    char mark;
    Color color;
    int grid[2][2];
    std::string names[2];
    std::pair<int, int> at;
};
int main() {
    Gear g{};
    g.inherited = 9;
    g.ratio = 0.5;
    g.live = true;
    g.mark = 'q';
    g.color = BLUE;
    g.grid[1][0] = 7;
    g.names[1] = "b";
    g.at.second = 4;
    std::pair<int, double> pr{1, 2.5};
    int board[2][3] = {{1, 2, 3}, {4, 5, 6}};
    pr.first = 3;
    board[1][2] = 60;
    return 0;
}
"""

HIDDEN = """#include <functional>
#include <variant>
struct Hooks { std::function<int(int)> op; int (*fp)(int); int* slot; };
int twice(int v) { return 2 * v; }
int main() {
    int x = 3;
    Hooks h{twice, twice, &x};
    std::variant<int, double> pair{2.5};  // no decoder reads a variant
    x = h.op(x);
    return x - 6;
}
"""

C_SCALARS = """#include <stdbool.h>
enum Color { RED, GREEN, BLUE };
int main(void) {
    double d = 1.5;
    bool flag = true;
    char ch = 'x';
    enum Color color = GREEN;
    d = 2.5;
    color = BLUE;
    return 0;
}
"""


def _replay(events: list[dict]) -> tuple[oracle.Replay, dict[str, dict]]:
    """The final state, and the last value bound to each name."""
    replay, last = oracle.Replay(), {}
    for event in events:
        replay.apply(event)
        if event["k"] == "var.set":
            last[event["name"]] = event["v"]
        elif event["k"] == "frame.enter":
            for arg in event.get("args") or []:
                last.setdefault(arg["name"], arg["v"])
    return replay, last


def _typed(value: dict) -> tuple[str, object]:
    return value["t"], value.get("v")


def _items(replay: oracle.Replay, value: dict) -> list:
    """A recorded sequence, nested ones included, as plain Python values."""
    return [_items(replay, v) if v["t"] == "ref" else v.get("v") for v in replay.items[value["oid"]]]


def _mapping(replay: oracle.Replay, value: dict) -> dict:
    return {k: v.get("v") for k, v in replay.maps[value["oid"]].items()}


def _gaps(events: list[dict]) -> str:
    return " ".join(e.get("detail", "") for e in events if e["k"] == "gap")


SCHEMA = Path(__file__).resolve().parents[3] / "docs/architecture/ir-v1/avtrace-v1.schema.json"

@needs_cxx
def test_cxx_scalars_and_arguments_keep_their_type(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", SCALARS)
    _, last = _replay(events)
    wrong = {n: (last.get(n), want) for n, want in {**FINAL, **ARGS}.items()
             if n not in last or _typed(last[n]) != want}
    assert not wrong, wrong
    assert events[-1]["complete"] is True, _gaps(events)


@needs_cxx
def test_cxx_members_pairs_and_2d_arrays_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", FIELDS)
    replay, last = _replay(events)
    g = replay.attrs[last["g"]["oid"]]
    assert _typed(g["inherited"]) == ("int", 9)
    assert _typed(g["ratio"]) == ("float", 0.5)
    assert _typed(g["live"]) == ("bool", True)
    assert _typed(g["mark"]) == ("str", "q")
    assert _typed(g["color"]) == ("str", "BLUE")
    assert _items(replay, g["grid"]) == [[0, 0], [7, 0]]
    assert _items(replay, g["names"]) == ["", "b"]
    assert _items(replay, g["at"]) == [0, 4]
    assert _items(replay, last["pr"]) == [3, 2.5]
    assert _items(replay, last["board"]) == [[1, 2, 3], [4, 5, 60]]
    assert events[-1]["complete"] is True, _gaps(events)


@needs_cxx
def test_cxx_values_that_cannot_be_read_are_reported(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", HIDDEN)
    assert events[-1]["complete"] is False
    assert "slot" in _gaps(events) and "pair" in _gaps(events)
    # A callable is outside the capture scope, and the recording says so.
    assert any(e.get("code") == "capture_scope" for e in events if e["k"] == "diag")


@needs_cxx
def test_c_scalars_keep_their_type(tmp_path):
    events, _ = _record(tmp_path, "main.c", C_SCALARS)
    _, last = _replay(events)
    assert _typed(last["d"]) == ("float", 2.5)
    assert _typed(last["flag"]) == ("bool", True)
    assert _typed(last["ch"]) == ("str", "x")
    assert _typed(last["color"]) == ("str", "BLUE")


POINTERS = """#include <map>
#include <queue>
#include <utility>
#include <vector>
struct Node { int val; std::map<char, Node*> next; };
int main() {
    Node a{1, {}};
    Node b{2, {}};
    a.next['b'] = &b;
    std::vector<Node*> line{&a, &b};
    std::queue<std::pair<Node*, int>> todo;
    todo.push({&b, 5});
    return line.size() + todo.size() - 3;
}
"""


@needs_cxx
def test_pointers_held_in_containers_refer_to_the_objects(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", POINTERS)
    replay, last = _replay(events)
    a, b = last["a"]["oid"], last["b"]["oid"]
    assert [v.get("oid") for v in replay.items[last["line"]["oid"]]] == [a, b]
    assert replay.maps[replay.attrs[a]["next"]["oid"]]["b"] == {"t": "ref", "oid": b}
    pair = replay.items[last["todo"]["oid"]][0]["oid"]
    assert [v.get("oid", v.get("v")) for v in replay.items[pair]] == [b, 5]
    assert events[-1]["complete"] is True, _gaps(events)


GLOBALS = """#include <map>
#include <set>
int count;
double ratio = 0.5;
int memo[3];
std::map<int, int> seen;
std::set<int> used;
int main() {
    int *none = nullptr;
    const char *word = "hi";
    count = 4;
    memo[2] = 9;
    seen[1] = 2;
    used.insert(5);
    return 0;
}
"""


@needs_cxx
def test_globals_null_pointers_and_c_strings_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", GLOBALS)
    replay, last = _replay(events)
    scopes = {e["name"]: e["scope"] for e in events if e["k"] == "var.set"}
    assert {n: scopes.get(n) for n in ("count", "ratio", "memo", "seen", "used")} == dict.fromkeys(
        ("count", "ratio", "memo", "seen", "used"), "global")
    assert _typed(last["count"]) == ("int", 4) and _typed(last["ratio"]) == ("float", 0.5)
    assert _items(replay, last["memo"]) == [0, 0, 9]
    assert replay.maps[last["seen"]["oid"]][1]["v"] == 2
    assert _items(replay, last["used"]) == [5]
    assert _typed(last["none"]) == ("none", None) and _typed(last["word"]) == ("str", "hi")
    assert events[-1]["complete"] is True, _gaps(events)


SHAPES = """#include <iostream>
struct Node { int val; Node* next; };
Node pool[3];
void bump(int* a) {
    a[0] = a[0] + 1;
}
int main() {
    int data[3] = {1, 2, 3};
    bump(data);
    Node* nodes[2];
    nodes[0] = &pool[0];
    nodes[1] = &pool[1];
    pool[0].next = &pool[1];
    int edges[][2] = {{0, 1}, {2, 3}};
    for (auto& e : edges) e[0] += 10;
    for (int i = 1; i <= 2; i++)
        data[i] = i * 100;
    int i = 7, j = i;
    j = j + 1;
    return 0;
}
"""


@needs_cxx
def test_pointer_arrays_struct_arrays_and_reused_loop_names(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", SHAPES)
    replay, last = _replay(events)
    pool = [v["oid"] for v in replay.items[last["pool"]["oid"]]]
    assert [v["oid"] for v in replay.items[last["nodes"]["oid"]]] == pool[:2]
    assert replay.attrs[pool[0]]["next"] == {"t": "ref", "oid": pool[1]}
    bound = {e["name"]: e["v"] for e in events if e["k"] == "var.set" and e["name"] in {"a", "data"}}
    assert bound["a"] == bound["data"], "a pointer to the first element is the array"
    assert _items(replay, last["data"]) == [2, 100, 200]
    assert _items(replay, last["edges"]) == [[10, 1], [12, 3]]
    values = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "i" and e["v"]["t"] == "int"]
    assert values[-1] == 7 and {1, 2} <= set(values)
    assert _typed(last["j"]) == ("int", 8)
    # ``for (auto& e : edges)`` on one line names a row of the array, and its turns are not recorded:
    # that is the one gap, and the recording says it is incomplete.
    gaps = [e["detail"] for e in events if e["k"] == "gap"]
    assert len(gaps) == 1 and "range-for on line" in gaps[0] and "names an element of the range" in gaps[0], gaps
    assert events[-1]["complete"] is False


RETURNS = """int scale(int v) {
    return v;
}
double scale(double v) {
    return 2;
}
double half(double v) {
    return v / 2;
}
double two() { return 2; }
bool odd(int v) {
    return v % 2;
}
char first() {
    return 'h';
}
int sum(int a, int b) { return a + b; }
int keep(int v) {
    return v;
}
int guarded(int n) {
    if (n < 0) return n;
    int twice = keep(n) * 2;
    return twice + 1;
}
int fib(int n) {
    if (n < 2) return n;
    return fib(n - 1) + fib(n - 2);
}
int main() {
    double h = half(3);
    double t = two();
    bool o = odd(3);
    char f = first();
    int s = sum(1, 2);
    int g = guarded(5);
    int z = fib(4);
    int a = scale(7);
    double b = scale(1.5);
    return 0;
}
"""


@needs_cxx
def test_return_values_are_the_real_ones_or_reported_missing(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", RETURNS)
    names, got = {}, {}
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "frame.exit":
            got.setdefault(names[event["fr"]], []).append(event.get("v"))
    want = {
        "scale": [("int", 7), ("float", 2.0)], "half": [("float", 1.5)], "two": [("float", 2.0)], "odd": [("bool", True)], "first": [("str", "h")],
        "sum": [("int", 3)], "keep": [("int", 5)], "guarded": [("int", 11)],
        "fib": [("int", v) for v in (1, 0, 1, 1, 2, 1, 0, 1, 3)],
    }
    reported = _gaps(events)
    for name, values in want.items():
        seen = got[name]
        assert len(seen) == len(values), (name, seen)
        for value, expected in zip(seen, values):
            # Never a wrong value. A value that was not observed is named in a gap.
            assert value is not None or name in reported, (name, seen)
            assert value is None or _typed(value) == expected, (name, seen)
    missing = [n for n, v in got.items() if n != "main" and None in v]
    assert events[-1]["complete"] is not bool(missing)
    assert missing in ([], ["sum"]), (missing, reported)  # a whole body on one line has no return stop


DESTRUCTOR = """int closed = 0;
struct Guard {
    ~Guard() {
        closed += 1;
    }
};
int use() {
    Guard g;
    int out = 5;
    return out;
}
int main() {
    int r = use();
    return r - 5;
}
"""


@needs_cxx
def test_a_destructor_run_on_return_is_recorded_or_the_trace_says_incomplete(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", DESTRUCTOR)
    entered = [e["fn"]["name"] for e in events if e["k"] == "frame.enter"]
    assert any("~Guard" in n for n in entered) or events[-1]["complete"] is False, entered


COMPOUND_RETURNS = """#include <algorithm>
#include <stdexcept>
#include <string>
#include <vector>
using namespace std;
struct Node { int val; Node* next; };
Node* push(Node* head, int v) {
    Node* made = new Node{v, head};
    return made;
}
vector<int> squares(int n) {
    vector<int> out;
    for (int i = 0; i < n; i++)
        out.push_back(i * i);
    return out;
}
string greet() {
    string s = "hi";
    return s;
}
int risky(int x) {
    if (x == 0)
        throw runtime_error("zero");
    return 100 / x;
}
int main() {
    Node* head = push(nullptr, 1);
    vector<int> sq = squares(3);
    string g = greet();
    sort(sq.begin(), sq.end(), [](int a, int b) { return a > b; });
    try {
        risky(0);
    } catch (const runtime_error&) {
        head->val = 2;
    }
    return 0;
}
"""


@needs_cxx
def test_pointer_container_string_and_unwound_returns(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", COMPOUND_RETURNS)
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    validator = jsonschema.validators.validator_for(schema)(schema)
    assert [e for e in events if not validator.is_valid(e)] == []
    replay, _last = _replay(events)
    names, exits = {}, {}
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "frame.exit":
            exits.setdefault(names[event["fr"]], []).append((event["how"], event.get("v")))
    assert exits["push"][0][1]["t"] == "ref"
    assert _items(replay, exits["squares"][0][1]) == [0, 1, 4]
    assert exits["greet"][0][1] == {"t": "str", "v": "hi"}
    assert exits["risky"] == [("unwind", None)]
    lambdas = [v for name, got in exits.items() if "lambda" in name for _how, v in got]
    assert lambdas and all(v and v["t"] == "bool" for v in lambdas), lambdas
    assert events[-1]["complete"] is True, _gaps(events)


JAVA_VALUES = """import java.util.*;
public class Main {
    enum Color { RED, GREEN }
    static char first(String s) { return s.charAt(0); }
    public static void main(String[] args) {
        char c = 'h';
        char[] cs = {'a', 'b'};
        Integer boxed = 5;
        Double bd = 2.5;
        Color color = Color.GREEN;
        Color[] colors = {Color.RED};
        double nan = 0.0 / 0.0;
        StringBuilder sb = new StringBuilder("hey");
        sb.append('!');
        Map<String, Integer> m = new HashMap<>();
        m.put("k", 1);
        Map.Entry<String, Integer> entry = m.entrySet().iterator().next();
        Runnable quiet = () -> {};
        Iterator<String> it = m.keySet().iterator();
        char got = first("abc");
        Object lock = new Object();
        List<Integer> view = Arrays.asList(4, 5);
        BitSet bits = new BitSet();
        bits.set(2);
        bits.set(70);
        java.time.Duration maybe = java.time.Duration.ofSeconds(3);
        System.out.println(c);
    }
}
"""


@needs_java
def test_java_values_keep_their_types_or_are_reported(tmp_path):
    events, _ = _record(tmp_path, "Main.java", JAVA_VALUES)
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    validator = jsonschema.validators.validator_for(schema)(schema)
    assert [e for e in events if not validator.is_valid(e)] == []
    replay, last = _replay(events)
    assert _typed(last["c"]) == ("str", "h") and _typed(last["got"]) == ("str", "a")
    assert _items(replay, last["cs"]) == ["a", "b"]
    assert _typed(last["boxed"]) == ("int", 5) and _typed(last["bd"]) == ("float", 2.5)
    assert _typed(last["color"]) == ("str", "GREEN") and _items(replay, last["colors"]) == ["RED"]
    assert last["nan"] == {"t": "float", "s": "nan"}
    assert _typed(last["sb"]) == ("str", "hey!")
    assert _items(replay, last["entry"]) == ["k", 1]
    assert "quiet" not in last and "it" not in last
    assert any(e["k"] == "diag" and e.get("code") == "capture_scope" for e in events)
    assert _items(replay, last["view"]) == [4, 5] and _items(replay, last["bits"]) == [2, 70]
    assert last["lock"] == {"t": "opaque", "type": "java.lang.Object"}
    # A value the tracer cannot read is named, and the trace says it is partial.
    assert last["maybe"] == {"t": "opaque", "type": "java.time.Duration"}
    assert _gaps(events) == "a value of type java.time.Duration is not recorded"
    assert events[-1]["complete"] is False


PY_VALUES = """import array
import collections

class Slots:
    __slots__ = ("a",)
    def __init__(self):
        self.a = 1

Point = collections.namedtuple("Point", "x y")

def main():
    counts = collections.Counter("aa")
    counts["a"] += 1
    counts["b"] += 1
    graph = collections.defaultdict(list)
    graph[1].append(2)
    graph[1].append(3)
    seen = graph[9]
    order = collections.OrderedDict()
    order["k"] = 1
    nums = array.array("d", [1.5, 2.5])
    nums[0] = 9.5
    raw = bytearray(b"ab")
    raw[0] = 66
    point = Point(1, 2)
    slot = Slots()
    slot.a = 5
    nothing = object()
    step = lambda v: v
    return 0

main()
"""


def test_python_library_containers_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.py", PY_VALUES)
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    validator = jsonschema.validators.validator_for(schema)(schema)
    assert [e for e in events if not validator.is_valid(e)] == []
    replay, last = _replay(events)
    assert _mapping(replay, last["counts"]) == {"a": 3, "b": 1}
    assert _mapping(replay, last["order"]) == {"k": 1}
    assert sorted(_mapping(replay, last["graph"])) == [1, 9]
    assert _items(replay, last["nums"]) == [9.5, 2.5]
    assert _items(replay, last["raw"]) == [66, 98]
    assert _items(replay, last["point"]) == [1, 2]
    assert _typed(replay.attrs[last["slot"]["oid"]]["a"]) == ("int", 5)
    assert events[-1]["complete"] is True, _gaps(events)


PY_UNREADABLE = """from decimal import Decimal

class Bag(list):
    pass

def main():
    z = 1 + 2j
    price = Decimal("1.5")
    held = Bag()
    held.append(1)

main()
"""


def test_python_values_the_tracer_cannot_read_are_named(tmp_path):
    events, _ = _record(tmp_path, "main.py", PY_UNREADABLE)
    for name in ("complex", "decimal.Decimal", "Bag"):
        assert name in _gaps(events)
    assert events[-1]["complete"] is False


PY_SUBCLASSED_SCALARS = """class Idx(int):
    pass

class Name(str):
    __slots__ = ()

class Tagged(int):
    pass

def main():
    k = Idx(2)
    who = Name("bo")
    held = [Idx(7)]
    return held

main()
"""


def test_python_scalar_subclasses_without_state_keep_their_value(tmp_path):
    events, _ = _record(tmp_path, "main.py", PY_SUBCLASSED_SCALARS)
    replay, last = _replay(events)
    assert _typed(last["k"]) == ("int", 2)
    assert _typed(last["who"]) == ("str", "bo")
    assert _items(replay, last["held"]) == [7]
    assert _gaps(events) == "" or not _gaps(events)
    assert events[-1]["complete"] is True

    stateful = PY_SUBCLASSED_SCALARS.replace("    k = Idx(2)", "    k = Tagged(2)\n    k.unit = 'm'")
    events, _ = _record(tmp_path, "other.py", stateful)
    assert "Tagged" in _gaps(events)
    assert events[-1]["complete"] is False

    slotted = PY_SUBCLASSED_SCALARS.replace('__slots__ = ()', '__slots__ = ("u",)').replace(
        '    who = Name("bo")', '    who = Name("bo")\n    who.u = 1')
    events, _ = _record(tmp_path, "slotted.py", slotted)
    assert "Name" in _gaps(events)
    assert events[-1]["complete"] is False


needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")

JS_VALUES = """const fs = require('fs');
const path = require('path');
class Node { constructor(v) { this.val = v; this.next = null; } }
function main() {
  const grid = [[0, 0], [0, 0]];
  grid[1][0] = 5;
  const head = new Node(1);
  head.next = new Node(2);
  head.next.val = 7;
  head.next.next = head;
  const tally = {};
  tally["a"] = 1;
  tally["a"] = 2;
  const heights = new Float64Array([1.5, 2.5]);
  heights[0] = 9.5;
  const byName = new Map();
  byName.set("xs", [3]);
  byName.get("xs").push(4);
  const shared = [1];
  const alias = shared;
  alias.push(2);
  return [grid, head];
}
main();
console.log("done");
"""


@needs_node
def test_javascript_nested_structures_are_recorded(tmp_path):
    events, result = _record(tmp_path, "main.js", JS_VALUES)
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    validator = jsonschema.validators.validator_for(schema)(schema)
    assert [e for e in events if not validator.is_valid(e)] == []
    replay, last = _replay(events)
    assert _items(replay, last["grid"]) == [[0, 0], [5, 0]]
    first = replay.attrs[last["head"]["oid"]]
    second = replay.attrs[first["next"]["oid"]]
    assert (first["val"]["v"], second["val"]["v"]) == (1, 7)
    assert second["next"]["oid"] == last["head"]["oid"]
    assert replay.attrs[last["tally"]["oid"]]["a"]["v"] == 2
    assert _items(replay, last["heights"]) == [9.5, 2.5]
    assert _items(replay, replay.maps[last["byName"]["oid"]]["xs"]) == [3, 4]
    assert last["shared"]["oid"] == last["alias"]["oid"]
    assert _items(replay, last["shared"]) == [1, 2]
    returned = next(e["v"] for e in events if e["k"] == "frame.exit" and e["v"]["t"] == "ref")
    assert returned["t"] == "ref"
    assert events[-1]["complete"] is True, _gaps(events)


JS_UNREADABLE = """class Box { #secret = 1; read() { return this.#secret; } }
function main() {
  const when = new Date(0);
  const hidden = new WeakMap();
  const box = new Box();
  return box.read();
}
main();
"""


@needs_node
def test_javascript_values_the_tracer_cannot_read_are_named(tmp_path):
    events, _ = _record(tmp_path, "main.js", JS_UNREADABLE)
    for name in ("Date", "WeakMap", "private"):
        assert name in _gaps(events)
    assert events[-1]["complete"] is False


JS_SUBCLASSED = """const EventEmitter = require('events');
const readline = require('readline');
class Invalid extends Error { constructor(at) { super("bad"); this.at = at; } }
class Counter extends EventEmitter { constructor() { super(); this.hits = 0; } }
function main() {
  const rl = readline.createInterface({ input: process.stdin });
  const plain = new EventEmitter();
  const failure = new Invalid(3);
  const counter = new Counter();
  counter.hits = 2;
  failure.at = 4;
  rl.close();
  return plain.listenerCount("x");
}
main();
"""


@needs_node
def test_javascript_fields_of_error_and_emitter_subclasses_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.js", JS_SUBCLASSED)
    replay, last = _replay(events)
    failure = replay.attrs[last["failure"]["oid"]]
    assert (failure["at"]["v"], failure["message"]["v"]) == (4, "bad")
    assert replay.attrs[last["counter"]["oid"]]["hits"]["v"] == 2
    assert events[-1]["complete"] is True, _gaps(events)


@needs_node
def test_javascript_stderr_has_no_inspector_text(tmp_path):
    source = tmp_path / "noisy.js"
    source.write_text('console.error("mine");\nfunction f() { return 1; }\nf();\n', encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(SCHEMA.parents[3] / "sdk/python"), "ALGOVERSE_OPEN": "0"}
    command = [sys.executable, "-m", "algoverse", "run", "--no-open", str(source)]
    for _ in range(6):
        traced = subprocess.run(command, capture_output=True, env=env, cwd=tmp_path,
                                stdin=subprocess.DEVNULL, timeout=60)
        assert traced.stderr.replace(b"\r", b"") == b"mine\n"


needs_rust = pytest.mark.skipif(find_rustc() is None or find_gdb() is None, reason="needs rustc and gdb")

RUST_VALUES = """fn main() {
    let big: u64 = 18446744073709551615;
    let mut grid = vec![vec![1, 2], vec![3, 4]];
    grid[1][0] = 9;
    let wide: Vec<i64> = vec![5000000000, -1];
    let name = String::from("hey");
    let flags = vec![true, false];
    let nums = vec![7, 8];
    println!("done");
}
"""


@needs_rust
def test_rust_records_no_wrong_value_and_names_what_it_skips(tmp_path):
    events, _ = _record(tmp_path, "main.rs", RUST_VALUES)
    replay, last = _replay(events)
    bound = [(e["name"], e["v"]) for e in events if e["k"] == "var.set"]
    assert {v["v"] for n, v in bound if n == "big" and v["t"] == "int"} == {18446744073709551615}
    assert _items(replay, last["wide"]) == [5000000000, -1]
    assert _items(replay, last["nums"]) == [7, 8]
    assert not [n for n, _ in bound if n in {"grid", "flags"}]  # no guessed contents
    for skipped in ("grid", "name", "flags"):
        assert skipped in _gaps(events)
    assert events[-1]["complete"] is False


C_FREED = """#include <stdio.h>
#include <stdlib.h>
struct Node { int val; struct Node *next; };
void release(struct Node *cur) {
    while (cur) {
        struct Node *next = cur->next;
        free(cur);
        cur = next;
    }
}
int main(void) {
    struct Node *head = NULL;
    for (int i = 1; i <= 3; i++) {
        struct Node *n = malloc(sizeof(struct Node));
        n->val = i;
        n->next = head;
        head = n;
    }
    release(head);
    printf("done\\n");
    return 0;
}
"""


@needs_cxx
def test_c_freed_objects_are_not_read_again(tmp_path):
    events, _ = _record(tmp_path, "main.c", C_FREED)
    release = next(i for i, e in enumerate(events) if e["k"] == "frame.enter" and e["fn"]["name"] == "release")
    before = [e["v"]["v"] for e in events[:release] if e["k"] == "obj.mut" and e["path"][0]["v"] == "val"]
    assert before[-1] == 3 and {1, 2, 3} <= set(before)
    assert [e for e in events[release:] if e["k"] == "obj.mut"] == []  # freed memory is not the object
    assert events[-1]["complete"] is True


GO_VALUES = """package main

import "fmt"

type Node struct{ Val int }

func main() {
	f := 2.5
	b := true
	s := "hey"
	grid := [][]int{{1, 2}, {3, 4}}
	nums := []int{7, 8}
	head := &Node{1}
	fmt.Println(f, b, s, grid, nums, head.Val)
}
"""

CSHARP_VALUES = """using System;
class Node { public int Val; }
class Program {
    static void Main() {
        ulong big = 18446744073709551615;
        double f = 2.5;
        bool b = true;
        string s = "hey";
        var head = new Node();
        Console.WriteLine("done");
    }
}
"""


@pytest.mark.skipif(find_go() is None or find_dlv() is None, reason="needs go and dlv")
def test_go_records_no_wrong_value_and_names_what_it_skips(tmp_path):
    events, _ = _record(tmp_path, "main.go", GO_VALUES)
    replay, last = _replay(events)
    assert (_typed(last["f"]), _typed(last["b"]), _typed(last["s"])) == (("float", 2.5), ("bool", True), ("str", "hey"))
    assert _items(replay, last["nums"]) == [7, 8]
    assert "grid" not in last and "head" not in last
    assert "grid" in _gaps(events) and "head" in _gaps(events)
    assert events[-1]["complete"] is False


@pytest.mark.skipif(find_dotnet() is None or find_netcoredbg() is None, reason="needs dotnet and netcoredbg")
def test_csharp_records_no_wrong_value_and_names_what_it_skips(tmp_path):
    events, _ = _record(tmp_path, "Program.cs", CSHARP_VALUES)
    values: dict[str, list] = {}
    for e in events:
        if e["k"] == "var.set":
            values.setdefault(e["name"], []).append(_typed(e["v"]))
    assert values["big"] == [("int", 18446744073709551615)]  # not the zero it held before
    assert values["f"] == [("float", 2.5)]
    assert values["b"] == [("bool", True)]
    assert values["s"] == [("str", "hey")]
    assert "head" not in values and "head" in _gaps(events)
    assert events[-1]["complete"] is False


def test_only_types_that_can_hold_elements_are_probed():
    from algoverse.adapters.gdbmi import may_hold_elements

    for text in ("", "type = int", "type = unsigned long long", "type = const double &", "type = int (int, int)"):
        assert not may_hold_elements(text), text
    for text in ("type = Graph", "type = std::vector<int, std::allocator<int> >", "type = char [10]",
                 "type = std::function<int (int)>", "type = int *"):
        assert may_hold_elements(text), text


def test_a_stack_path_is_resolved_once_however_deep_the_recursion(monkeypatch, tmp_path):
    """Every step asks about every frame: resolving each time made recursion quadratic."""
    source = tmp_path / "deep.cpp"
    source.write_text("int main() {}\n", encoding="utf-8")
    calls = []
    original = gdbmi.Path.resolve
    monkeypatch.setattr(gdbmi.Path, "resolve", lambda self, *a, **k: calls.append(self) or original(self, *a, **k))
    gdbmi._norm_path.cache_clear()
    mine, theirs = {"fullname": str(source)}, {"fullname": str(tmp_path / "vector.tcc")}
    for _ in range(200):
        assert gdbmi.is_user_frame(mine, {str(source)})
        assert not gdbmi.is_user_frame(theirs, {str(source)})
    assert len(calls) <= 2


METHODS = """#include <vector>
struct Vec2 {
    double x, y;
    Vec2(double a = 0, double b = 0) : x(a), y(b) {}
    Vec2 operator+(const Vec2& o) const { return Vec2(x + o.x, y + o.y); }
};
struct Stack {
    std::vector<int> d;
    bool empty() const { return d.empty(); }
    int pop() {
        int top = d.back();
        d.pop_back();
        return top;
    }
};
int main() {
    Stack s;
    s.d = {1, 2};
    int total = 0;
    while (!s.empty()) total += s.pop();
    Vec2 a(1, 2), b(3, 4.5);
    Vec2 c = a + b;
    return total + (int)c.x - 7;
}
"""


@needs_cxx
def test_methods_named_like_library_ones_and_class_returns(tmp_path):
    """``empty`` also names std::vector::empty, and ``operator+`` returns an object."""
    events, _ = _record(tmp_path, "main.cpp", METHODS)
    replay, _ = _replay(events)
    names, returned = {}, {}
    for event in events:
        if event["k"] == "frame.enter":
            names[event["fr"]] = event["fn"]["name"]
        elif event["k"] == "frame.exit":
            returned.setdefault(names[event["fr"]], []).append(event.get("v"))
    assert [v and _typed(v) for v in returned["empty"]] == [("bool", False), ("bool", False), ("bool", True)]
    [total] = returned["operator+"]
    assert total is not None, _gaps(events)
    fields = replay.attrs[total["oid"]]
    assert _typed(fields["x"]) == ("float", 4.0) and _typed(fields["y"]) == ("float", 6.5)
    assert events[-1]["complete"] is True, _gaps(events)


CAPTURED = """#include <functional>
#include <vector>
int main() {
    std::vector<std::vector<int>> next = {{1}, {2}, {}};
    std::vector<bool> done(3, false);
    std::function<void(int)> walk = [&](int at) {
        done[at] = true;
        for (int to : next[at])
            if (!done[to])
                walk(to);
    };
    walk(0);
    return 0;
}
"""


@needs_cxx
def test_a_name_out_of_scope_at_one_stop_is_not_an_unreadable_container(tmp_path):
    """Between two passes of a loop the debugger sees no locals of the lambda."""
    events, _ = _record(tmp_path, "main.cpp", CAPTURED)
    replay, last = _replay(events)
    assert _items(replay, last["done"]) == [True, True, True]
    assert events[-1]["complete"] is True, _gaps(events)


def test_the_body_holding_a_line_is_found():
    source = [
        "int main() {", "    std::function<void(int)> walk = [&](int at) {", "        done[at] = true;",
        "        for (int to : next[at])", "            if (!done[to]) {", "                walk(to);",
        "            }", "    };", "    return 0;", "}",
    ]
    assert gdbmi.body_start(source, 3) == 2
    assert gdbmi.body_start(source, 6) == 2
    assert gdbmi.body_start(source, 9) == 1
    assert gdbmi.body_start(["int f(int n)", "{", "    return n;", "}"], 3) == 2


NESTED = """#include <map>
#include <string>
#include <vector>
using namespace std;
struct Book { string title; int year; vector<string> tags; };
int main() {
    vector<Book> books = {{"Dune", 1965, {"scifi"}}, {"Emma", 1815, {"classic", "romance"}}};
    map<string, vector<string>> byTag;
    for (auto& b : books)
        for (auto& t : b.tags)
            byTag[t].push_back(b.title);
    for (auto& kv : byTag) {
        kv.second.push_back("end");
    }
    return 0;
}
"""


@needs_cxx
def test_vectors_of_structs_and_maps_of_vectors_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", NESTED)
    replay, last = _replay(events)
    books = [replay.attrs[v["oid"]] for v in replay.items[last["books"]["oid"]]]
    assert [_typed(b["title"]) for b in books] == [("str", "Dune"), ("str", "Emma")]
    assert [_typed(b["year"]) for b in books] == [("int", 1965), ("int", 1815)]
    assert _items(replay, books[1]["tags"]) == ["classic", "romance"]
    assert {k: _items(replay, v) for k, v in replay.maps[last["byTag"]["oid"]].items()} == {
        "classic": ["Emma", "end"], "romance": ["Emma", "end"], "scifi": ["Dune", "end"]}
    assert events[-1]["complete"] is True, _gaps(events)
