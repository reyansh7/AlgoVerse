"""A local is recorded only while it exists, and only a value it was given (L-04).

The debugger lists every variable of a block from the block's start, so a slot
not yet declared, or left by an earlier turn of a loop, has something in it.
"""
from __future__ import annotations

import json
import os
import subprocess

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_scopes import Scopes, declarators
from algoverse.adapters.gdbmi import unset_on_arrival
from algoverse.adapters.gdbmi import trace_native

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")


@pytest.mark.parametrize("statement,expected", [
    ("int x", [("x", False)]),
    ("int a = 1, b, c{2}", [("a", True), ("b", False), ("c", True)]),
    ("const auto& [u, v] = edges[i]", [("u", True), ("v", True)]),
    ("vector<pair<int,int>> adj(n + 1), rev", [("adj", True), ("rev", False)]),
    ("Node* cur = head, *next = nullptr", [("cur", True), ("next", True)]),
    ("std::map<int, std::vector<int>> groups", [("groups", False)]),
    ("unsigned count = 0", [("count", True)]),
    ("long long int big[100]", [("big", False)]),
    ("case 1: int y = 2", [("y", True)]),
    ("else int z", [("z", False)]),
    ("return x", []),
    ("x = 1", []),
    ("cin >> x", []),
    ("swap(a, b)", []),
    ("delete p", []),
    ("a[i] = 1", []),
])
def test_what_a_statement_declares(statement, expected):
    assert declarators(statement) == expected


SHADOW = """int main() {
    int total = 0;
    for (int i = 0; i < 3; i++) {
        int r = i * 2;
        total += r;
    }
    int r = total, c;
    auto twice = [&](int v) {
        int w = v * 2;
        return w;
    };
    c = twice(r);
    int late = c;
    return late;
}
"""


@pytest.mark.parametrize("name,line,returning,visible", [
    ("r", 4, False, False),  # on its own declaration, also on a later turn
    ("r", 5, False, True),
    ("r", 7, False, False),  # the loop is over; the outer r is not declared yet
    ("r", 8, False, True),
    ("i", 3, False, False),
    ("i", 3, True, True),
    ("i", 5, False, True),
    ("i", 7, False, False),
    ("w", 8, False, False),
    ("w", 10, False, True),
    ("total", 10, False, True),  # declared before the lambda: it may capture it
    ("late", 10, False, False),
    ("c", 13, False, True),
    ("twice", 9, False, False),
    ("twice", 12, False, True),
])
def test_where_a_declaration_is_in_scope(name, line, returning, visible):
    assert bool(Scopes(SHADOW).declaration(name, line, returning)) is visible


def test_a_name_the_reader_cannot_place_is_not_judged():
    source = "#define EACH(v) for (auto v : all)\nint main() {\n    EACH(item) {\n        use(item);\n    }\n}\n"
    assert Scopes(source).declaration("nothing", 4) is None
    counted = "#define rep(i, n) for (int i = 0; i < n; i++)\nint main() {\n    rep(k, 3) {\n        use(k);\n    }\n}\n"
    assert Scopes(counted).declaration("k", 4)
    assert Scopes(counted).declaration("k", 6) is False


# Every value the program really gives a scalar is below 1000.
PROGRAM = """#include <cstdio>
#include <utility>
#include <vector>
int main() {
    std::vector<std::pair<int, int>> cells;
    for (int k = 0; k < 3; k++) cells.push_back({k + 1, k + 2});
    int best = 0;
    for (int i = 0; i < 3; i++) {
        auto [r, c] = cells[i];
        int b = r + c;
        if (b > 4) {
            break;
        }
        best = b;
    }
    int seen;
    if (best > 100) seen = 7;
    best += 1;
    for (int t = 0; t < 2; t++) {
        int held;
        best += 1;
        held = t + 40;
        best += held;
    }
    switch (best % 3) {
        case 0: { int zero = 50; best += zero; break; }
        default: {
            int other = 60;
            best += other;
        }
    }
    int r = best, c = best + 1;
    int later;
    later = r + c;
    std::printf("%d\\n", later);
    return 0;
}
"""


def _record(tmp_path, name: str, extra: list[str]):
    source = tmp_path / "t.cpp"
    source.write_text(PROGRAM)
    cxx = find_cxx()
    assert cxx is not None
    exe = tmp_path / (name + (".exe" if os.name == "nt" else ""))
    env = dict(os.environ, PATH=os.path.dirname(cxx) + os.pathsep + os.environ.get("PATH", ""))
    subprocess.run([cxx, "-g", "-O0", "-std=c++17", *extra, "-o", str(exe), str(source),
                    *(["-static"] if os.name == "nt" else [])], check=True, capture_output=True, env=env)
    out = tmp_path / (name + ".avtrace")
    empty = tmp_path / "in.txt"
    empty.write_text("")
    gdb = find_gdb()
    assert gdb is not None
    code = trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp",
                        adapter="algoverse-cpp", runtime="test", catch_exceptions=True, std="c++17", stdin_path=empty)
    assert code == 0
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    return [(e["name"], e["v"].get("v") if e["v"]["t"] != "none" else None, e["loc"].get("l"))
            for e in events if e["k"] == "var.set" and e["v"]["t"] in {"int", "none"}]


@needs_cxx
@pytest.mark.parametrize("extra", [[], ["-ftrivial-auto-var-init=pattern"]], ids=["plain", "pattern"])
def test_no_leftover_or_unwritten_slot_is_shown_as_a_number(tmp_path, extra):
    shown = _record(tmp_path, "t", extra)
    strange = [(n, v, line) for n, v, line in shown if v is not None and not -1 < int(v) < 1000]
    assert not strange, strange
    values: dict[str, list[int]] = {}
    for name, value, _ in shown:
        if value is not None:
            values.setdefault(name, []).append(int(value))
    assert "seen" not in values  # declared, written only by a branch that was not taken
    assert set(values["held"]) == {40, 41}
    assert values["best"][-1] == values["r"][-1] and values["later"] == [values["r"][-1] + values["c"][-1]]
    # ``r`` and ``c`` are bound in the loop (two turns, then it breaks) and declared again
    # after it: every value of both, and nothing before a declaration.
    assert values["r"] == [1, 2, values["best"][-1]] and values["c"] == [2, 3, values["best"][-1] + 1]
    assert values["b"] == [3, 5]


REUSED_LATER = """#include <cstdio>
#include <map>
#include <utility>
#include <vector>
int main() {
    std::vector<std::pair<int, int>> cells = {{1, 2}, {3, 4}};
    std::map<int, int> ages = {{5, 6}};
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        auto [r, c] = cells[i];
        sum += r * 10 + c;
    }
    for (const auto& [k, v] : ages) {
        sum += k + v;
    }
    for (int i = 0; i < 1; i++) {
        std::vector<int> width(2, 7);
        int height = width[0] + i;
        sum += height;
    }
    int r = 30, c = 40, k = 50, v = 60;
    int width = 70;
    printf("%d\\n", sum + r + c + k + v + width);
}
"""


def _events_of(tmp_path, program: str) -> list[dict]:
    source, out, empty = tmp_path / "t.cpp", tmp_path / "t.avtrace", tmp_path / "in.txt"
    source.write_text(program, encoding="utf-8")
    empty.write_text("")
    cxx, gdb = find_cxx(), find_gdb()
    assert cxx is not None and gdb is not None
    exe = tmp_path / ("t.exe" if os.name == "nt" else "t")
    env = dict(os.environ, PATH=os.path.dirname(cxx) + os.pathsep + os.environ.get("PATH", ""))
    subprocess.run([cxx, "-g", "-O0", "-std=c++17", "-o", str(exe), str(source),
                    *(["-static"] if os.name == "nt" else [])], check=True, capture_output=True, env=env)
    assert trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp", adapter="algoverse-cpp",
                        runtime="test", catch_exceptions=True, std="c++17", stdin_path=empty) == 0
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    return events


@needs_cxx
def test_a_name_declared_again_further_down_is_still_recorded(tmp_path):
    events = _events_of(tmp_path, REUSED_LATER)
    seen: dict[str, list] = {}
    for event in events:
        if event["k"] == "var.set":
            seen.setdefault(event["name"], []).append(event["v"].get("v", event["v"].get("t")))
    assert seen["r"] == [1, 3, 30]
    assert seen["c"] == [2, 4, 40]
    assert seen["k"] == [5, 50]
    assert seen["v"] == [6, 60]
    assert seen["width"][0] == "ref" and seen["width"][-1] == 70
    assert events[-1]["complete"] is True, [e for e in events if e["k"] == "gap"]


def _histories(events: list[dict]) -> dict[str, list]:
    """What each name of the first frame was set to, and where it was removed, in order."""
    out: dict[str, list] = {}
    for event in events:
        if event["k"] == "var.set":
            out.setdefault(event["name"], []).append(event["v"].get("v", event["v"].get("t")))
        elif event["k"] == "var.del":
            out.setdefault(event["name"], []).append("del")
    return out


SAME_VALUE_AGAIN = """#include <cstdio>
#include <utility>
#include <vector>
int main() {
    std::vector<std::pair<int, int>> cells = {{1, 2}, {3, 4}};
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        auto [r, c] = cells[i];
        int last = r;
        sum += last + c;
    }
    int r = 3, c = 4, last = 3;
    printf("%d\\n", sum + r + c + last);
}
"""


@needs_cxx
def test_a_later_variable_with_an_equal_value_is_recorded_again(tmp_path):
    events = _events_of(tmp_path, SAME_VALUE_AGAIN)
    seen = _histories(events)
    assert seen["r"] == [1, "del", 3, "del", 3]
    assert seen["last"] == [1, "del", 3, "del", 3]
    assert seen["c"] == [2, "del", 4, "del", 4]
    assert events[-1]["complete"] is True, [e for e in events if e["k"] == "gap"]


INNER_HIDES_OUTER = """#include <cstdio>
int main() {
    int x = 1;
    int y = x + 1;
    {
        int x = 9;
        printf("%d\\n", x + y);
    }
    printf("%d\\n", x);
}
"""


@needs_cxx
def test_the_outer_variable_is_shown_again_when_the_inner_one_ends(tmp_path):
    assert _histories(_events_of(tmp_path, INNER_HIDES_OUTER))["x"] == [1, "del", 9, "del", 1]


BLOCK_LOCALS = """#include <cstdio>
#include <string>
#include <vector>
struct Node { int val; Node* next; };
int main() {
    Node tail{2, nullptr};
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        Node* p = &tail;
        std::vector<int> row(2, i);
        int grid[2] = {i, i};
        std::string tag = "ab";
        sum += p->val + row[0] + grid[1] + (int)tag.size();
    }
    {
        int inside = sum;
        sum += inside;
    }
    printf("%d\\n", sum);
}
"""


@needs_cxx
def test_what_a_block_declares_is_removed_when_the_block_ends(tmp_path):
    events = _events_of(tmp_path, BLOCK_LOCALS)
    seen = _histories(events)
    left = {name for name, what in seen.items() if what[-1] != "del"}
    assert left == {"tail", "sum"}, seen
    for name in ("i", "p", "row", "grid", "tag", "inside"):
        assert "del" in seen[name], (name, seen)
    assert len([v for v in seen["row"] if v != "del"]) == 2, seen["row"]  # one vector for each turn
    assert events[-1]["complete"] is True, [e for e in events if e["k"] == "gap"]


AFTER_THE_CALL = """#include <cstdio>
int twice(int v) { return v * 2; }
int main() {
    int sum = 8;
    if (int y = twice(sum); y > 0) {
        sum += y;
    }
    twice(sum); int late = 5;
    printf("%d\\n", sum + late);
}
"""


@needs_cxx
def test_only_what_a_call_passes_is_taken_as_written_when_it_is_entered(tmp_path):
    seen = _histories(_events_of(tmp_path, AFTER_THE_CALL))
    assert seen["y"] == [16, "del"], seen
    assert seen["late"] == [5], seen


LAST_IN_BLOCK = """#include <cstdio>
int main() {
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        sum += i;
        int lastline = i + 100;
    }
    { int t = sum; sum = t + 8; }
    printf("%d\\n", sum);
}
"""


@needs_cxx
def test_a_variable_that_no_stop_can_show_makes_the_recording_incomplete(tmp_path):
    events = _events_of(tmp_path, LAST_IN_BLOCK)
    gaps = [e for e in events if e["k"] == "gap"]
    assert [g["detail"] for g in gaps] == [
        "lastline is declared where its block ends at once (line 6); its values are not recorded"
    ], gaps
    assert events[-1]["complete"] is False


RETURN_SKIPS = """#include <cstdio>
int f(int n) {
    for (int i = 0; i < n; i++) {
        int later = i * 2;
        if (later >= 2) return later;
    }
    int later = 100, after = 200;
    return later + after;
}
int main() {
    printf("%d\\n", f(3));
    printf("%d\\n", f(0));
}
"""


@needs_cxx
def test_a_return_that_jumps_over_a_declaration_records_nothing_for_it(tmp_path):
    seen = _histories(_events_of(tmp_path, RETURN_SKIPS))
    assert seen["after"] == [200], seen  # set only by the call that reaches its line
    assert [v for v in seen["later"] if v != "del"] == [0, 2, 100], seen


@pytest.mark.parametrize("line, unset", [
    ("int bit = (val >> b) & 1;", {"bit"}),  # ``>> b`` is a shift here, and b keeps its value
    ("int x = a[i++];", {"x"}),
    ("long long m = 1LL << k, n = m >> k;", {"m", "n"}),
    ("int n; std::cin >> n;", {"n"}),
    ("int a = 0; int c = a;", {"a", "c"}),
])
def test_arriving_on_a_declaration_forgets_only_what_it_declares(line, unset):
    assert unset_on_arrival(line, True) == unset
