"""The recorded history must match what the program did, not only its result.

The oracle programs (``benchmarks/oracle``) log their own calls, returns and
container contents; the cases here are the ones that once recorded something else.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "benchmarks" / "unseen"))
sys.path.insert(0, str(ROOT / "benchmarks" / "oracle"))
pytest.importorskip("jsonschema")
import oracle  # noqa: E402

from algoverse.adapters.c import find_gdb  # noqa: E402
from algoverse.adapters.cpp import find_cxx  # noqa: E402
from algoverse.adapters.java import find_javac  # noqa: E402

ENV = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(ROOT / "sdk" / "python")}
needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")
needs_java = pytest.mark.skipif(not find_javac(), reason="needs a JDK")


def _cases():
    for lang, names, mark in (
        ("py", None, ()),
        ("cpp", {"permute", "coins", "dijkstra", "reverse"}, needs_cxx),
        ("java", {"permute", "dijkstra"}, needs_java),
    ):
        for name, source, stdin in oracle.programs(lang):
            if names is None or name in names:
                yield pytest.param(lang, name, source, stdin, marks=mark, id=f"{lang}-{name}")


@pytest.mark.parametrize("lang,name,source,stdin", list(_cases()))
def test_history_matches_the_program(lang, name, source, stdin):
    assert oracle.check(lang, name, source, stdin, ENV, None) == []


def _record(tmp_path: Path, name: str, source: str) -> tuple[list[dict], bytes]:
    (tmp_path / name).write_text(source, encoding="utf-8")
    run = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", name],
        cwd=tmp_path, input=b"", capture_output=True, timeout=280, env=ENV)
    trace = (tmp_path / "t.avtrace").read_text(encoding="utf-8")
    return [json.loads(line) for line in trace.splitlines()], run.stdout


LOOP = {
    "main.py": "def f(x):\n    return x\ndef main():\n    xs = [70, 30, 20]\n    for v in xs: f(v)\nmain()\n",
    "main.cpp": "int f(int x) {\n    return x;\n}\nint main() {\n    int xs[] = {70, 30, 20};\n    for (int v : xs) f(v);\n}\n",
    "Main.java": ("public class Main {\n    static int f(int x) {\n        return x;\n    }\n"
                  "    public static void main(String[] args) {\n        int[] xs = {70, 30, 20};\n"
                  "        for (int v : xs) f(v);\n    }\n}\n"),
}


@pytest.mark.parametrize("name", [
    "main.py",
    pytest.param("main.cpp", marks=needs_cxx),
    pytest.param("Main.java", marks=needs_java),
])
def test_caller_values_are_current_when_a_one_line_loop_calls(tmp_path, name):
    events, _ = _record(tmp_path, name, LOOP[name])
    held, seen = None, []
    for e in events:
        if e["k"] == "var.set" and e["name"] == "v":
            held = e["v"].get("v")
        if e["k"] == "frame.enter" and e["fn"]["name"] == "f":
            seen.append((held, [a["v"].get("v") for a in e["args"]]))
    assert seen == [(70, [70]), (30, [30]), (20, [20])]


@needs_cxx
def test_cpp_references_share_the_callers_objects(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """#include <map>
#include <vector>
using namespace std;
void walk(int d, vector<int>& cur, vector<vector<int>>& out, map<int, int>& hits, int& total) {
    if (d == 2) {
        out.push_back(cur);
        return;
    }
    for (int b = 0; b < 2; b++) {
        cur.push_back(b);
        hits[b]++;
        total += b;
        walk(d + 1, cur, out, hits, total);
        cur.pop_back();
    }
}
int main() {
    vector<int> cur;
    vector<vector<int>> out;
    map<int, int> hits;
    int total = 0;
    walk(0, cur, out, hits, total);
}
""")
    # cur, out, hits and out's four rows: a reference never makes another object.
    assert sum(e["k"] == "obj.new" for e in events) == 7
    entered = [e for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "walk"]
    assert len({a["v"]["oid"] for e in entered for a in e["args"] if a["name"] == "cur"}) == 1
    totals = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "total" and e["v"]["t"] == "int"]
    assert totals[-1] == 3 and set(totals) == {0, 1, 2, 3}


@needs_cxx
def test_cpp_changed_parameters_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """int half(int n) {
    while (n > 1) {
        n /= 2;
    }
    return n;
}
int main() {
    return half(20) - 1;
}
""")
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "n"] == [10, 5, 2, 1]


@needs_cxx
def test_cpp_output_ending_in_digits_without_a_newline_is_kept(tmp_path):
    _, out = _record(tmp_path, "main.cpp", "#include <iostream>\nint main() {\n    std::cout << 3;\n}\n")
    assert out == b"3"


@needs_cxx
def test_cpp_containers_are_not_read_before_they_exist(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """#include <vector>
int main() {
    for (int t = 0; t < 3; t++) {
        std::vector<int> dist(4, t);
        dist[0] = 9;
    }
}
""")
    seen = [x["v"] for e in events if e["k"] in {"obj.new", "obj.mut"}
            for x in (e.get("snap") or {}).get("items", [])]
    assert set(seen) <= {0, 1, 2, 9}
    assert events[-1]["complete"] is True


@needs_cxx
def test_cpp_strings_and_adapters_show_their_contents(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """#include <deque>
#include <list>
#include <map>
#include <queue>
#include <set>
#include <stack>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std;
int main() {
    vector<string> v = {"ab", "a longer string over sixteen"};
    deque<string> d = {"cd"};
    list<string> l = {"ef"};
    set<string> s = {"gh"};
    map<string, int> m = {{"ij", 1}};
    unordered_map<string, int> h = {{"kl", 2}};
    vector<pair<string, int>> p = {{"mn", 3}};
    queue<int> q;
    q.push(4);
    q.push(5);
    stack<int> st;
    st.push(6);
    return 0;
}
""")
    names, held = {}, {}
    for e in events:
        if e["k"] == "var.set" and e["v"].get("t") == "ref":
            names[e["v"]["oid"]] = e["name"]
        if e["k"] == "obj.new" or (e["k"] == "obj.mut" and "snap" in e):
            held[e["oid"]] = e["snap"]
    contents = {names[o]: s.get("items", s.get("entries")) for o, s in held.items() if o in names}
    text = lambda *words: [{"t": "str", "v": w} for w in words]
    assert contents["v"] == text("ab", "a longer string over sixteen")
    assert contents["d"] == text("cd")
    assert contents["l"] == text("ef")
    assert contents["s"] == text("gh")
    assert contents["m"] == [[*text("ij"), {"t": "int", "v": 1}]]
    assert contents["h"] == [[*text("kl"), {"t": "int", "v": 2}]]
    [pair] = contents["p"]  # a std::pair is a tuple object, as Python's is
    assert held[pair["oid"]] == {"kind": "tuple", "items": [*text("mn"), {"t": "int", "v": 3}], "len": 2}
    assert contents["q"] == [{"t": "int", "v": 4}, {"t": "int", "v": 5}]
    assert contents["st"] == [{"t": "int", "v": 6}]
    assert events[-1]["complete"] is True


@needs_cxx
def test_cpp_containers_of_structs_show_their_fields(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """#include <deque>
#include <set>
#include <vector>
struct P {
    int x, y;
    bool operator<(const P& o) const { return x < o.x; }
};
struct Three { int first, second, third; };
int main() {
    std::vector<P> v = {{1, 2}, {3, 4}};
    std::set<P> s(v.begin(), v.end());
    std::deque<P> d;
    d.push_back({5, 6});
    std::vector<Three> t = {{7, 8, 9}};
    return 0;
}
""")
    shown = json.dumps(events)
    for text in ("{x=1, y=2}", "{x=3, y=4}", "{x=5, y=6}", "{first=7, second=8, third=9}"):
        assert json.dumps({"t": "str", "v": text}) in shown  # composites are recorded as text
    assert events[-1]["complete"] is True


def test_abandoned_and_closed_generators_keep_frames_paired(tmp_path):
    events, _ = _record(tmp_path, "main.py", """def gen(xs):
    try:
        for x in xs:
            yield x
    finally:
        done = True
def main():
    found = any(x > 1 for x in [1, 2, 3])
    g = gen([1, 2, 3])
    next(g)
    g.close()
    first = all(v < 1 for v in [5, 6])
main()
""")
    assert oracle.bench.invariants(events) is None


def test_a_detour_to_the_closing_brace_is_recognised():
    from algoverse.adapters.gdbmi import detour_to_end

    source = [
        "int main() {",                  # 1
        "    set<string> s = {\"}\"};",  # 2
        "    if (x)",                    # 3
        "        y = 1;",                # 4
        "    else",                      # 5
        "        y = 2;",                # 6
        "    while (y) {",               # 7
        "        y--;",                  # 8
        "    }",                         # 9
        "    return 0;",                 # 10
        "}",                             # 11
    ]
    assert detour_to_end(source, "main", 2, 11) is True
    for prev in (4, 7, 8, 10):  # each can really reach the end, or jumps there
        assert detour_to_end(source, "main", prev, 11) is False
    assert detour_to_end(source, "main", 8, 9) is False  # a loop's brace, not the function's


@needs_cxx
def test_cpp_lines_never_jump_ahead_to_the_closing_brace(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", """#include <map>
#include <set>
#include <string>
int main() {
    std::set<std::string> s = {"gh"};
    std::map<std::string, int> m = {{"ij", 1}};
    int done = 1;
    return 0;
}
""")
    lines = [e["loc"]["l"] for e in events if e["k"] == "line"]
    assert lines == sorted(lines)
    assert not [e for e in events if e["k"] == "obj.mut"]  # built whole, never filled afterwards


BY_VALUE = """struct Point { int x; int y; };
struct Box { Point lo; int data[3]; char tag[8]; };
void shift(Point& r) {
    r.x = r.x + 10;
}
int main() {
    Point p{1, 2};
    shift(p);
    Box box{{3, 4}, {7, 8, 9}, "hi"};
    box.data[1] = 80;
    box.lo.x = 30;
    Point both[2] = {{5, 6}, {7, 8}};
    both[1].x = 70;
    return 0;
}
"""


@needs_cxx
def test_structs_held_by_value_are_recorded(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", BY_VALUE)
    replay = oracle.Replay()
    for e in events:
        replay.apply(e)
    assert replay.field("p.x") == 11 and replay.field("p.y") == 2
    assert replay.bound["r"] == replay.bound["p"], "a reference is the caller's object"
    box = replay.attrs[replay.bound["box"]]
    assert [v["v"] for v in replay.items[box["data"]["oid"]]] == [7, 80, 9]
    assert replay.attrs[box["lo"]["oid"]]["x"]["v"] == 30
    assert box["tag"] == {"t": "str", "v": "hi"}
    second = replay.items[replay.bound["both"]][1]["oid"]
    assert replay.attrs[second]["x"]["v"] == 70
    assert events[-1]["complete"] is True
