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
    # ``r`` and ``c`` are bound in the loop, then declared again after it: the later ones
    # show nothing before their own declaration.
    assert values["r"] == [values["best"][-1]] and values["c"] == [values["best"][-1] + 1]
    assert values["b"] == [3, 5]
