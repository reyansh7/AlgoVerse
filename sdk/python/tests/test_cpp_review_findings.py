"""Regressions found by an independent review of the C++ identity and loop work."""
from __future__ import annotations

import json

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _trace_here(tmp_path, source, monkeypatch):
    """Record in this process, so that a test can stand in for the debugger."""
    from algoverse.adapters.cpp import run_cpp

    path = tmp_path / "main.cpp"
    path.write_text(source, encoding="utf-8")
    out = tmp_path / "t.avtrace"
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    run_cpp(path, [], save=str(out), open_browser=False)
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]


def _entered(events, name):
    return [e["fr"] for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == name]


def _bound(events, fr, name):
    """Every object id ``name`` was bound to in frame ``fr``."""
    return {e["v"]["oid"] for e in events
            if e["k"] == "var.set" and e.get("fr") == fr and e["name"] == name and e["v"].get("t") == "ref"}


def _attribute(events, oid, name):
    """The values the member ``name`` of object ``oid`` was set to."""
    return [e["v"] for e in events
            if e["k"] == "obj.mut" and e.get("oid") == oid and e.get("path") == [{"t": "str", "v": name}]]


TWO_TURNS = """#include <iostream>
int main() {
    int t = 0;
    for (int i = 0; i < 0; i++) t += i;
    for (int i = 0; i < 2; i++) t += i;
    int j = 0;
    while (j < 0) j += 1;
    while (j < 2) j += 1;
    std::cout << t << j << std::endl;
    return 0;
}
"""


@needs_cxx
def test_loops_that_cannot_be_followed_make_the_trace_incomplete(tmp_path, monkeypatch):
    from algoverse.adapters.gdbmi import GdbSession

    real = GdbSession.cmd_many

    def refuse(self, commands, **kwargs):
        if commands and commands[0].startswith("-break-insert *"):
            return [[{"kind": "^", "cls": "error", "results": {"msg": "refused"}}] for _ in commands]
        return real(self, commands, **kwargs)

    monkeypatch.setattr(GdbSession, "cmd_many", refuse)
    events = _trace_here(tmp_path, TWO_TURNS, monkeypatch)
    assert any(e["k"] == "gap" and "one line" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False


@needs_cxx
def test_the_test_that_ends_a_loop_is_not_a_turn(tmp_path):
    events, result = _record(tmp_path, "main.cpp", TWO_TURNS)
    assert result.split() == [b"12"]
    lines = [e["loc"]["l"] for e in events if e["k"] == "line"]
    # Arriving, then one for each turn taken, as Java records the same program.
    assert [lines.count(n) for n in (4, 5, 7, 8)] == [1, 3, 1, 3]
    assert events[-1]["complete"] is True


DEAD_ROWS = """#include <iostream>
#include <vector>
using namespace std;
void g(vector<int>& r) {
    r.push_back(9);
}
int main() {
    vector<vector<int>> grid(2, vector<int>(3, 1));
    g(grid[0]);
    vector<vector<int>> h;
    h.swap(grid);  // the buffer, rows and all, is h's now; grid holds nothing
    g(h[0]);
    cout << h[0].size() << grid.size() << endl;
    return 0;
}
"""


@needs_cxx
def test_a_buffer_is_not_the_rows_of_the_container_that_lost_it(tmp_path):
    events, result = _record(tmp_path, "main.cpp", DEAD_ROWS)
    assert result.split() == [b"50"]
    (main,) = _entered(events, "main")
    first, second = _entered(events, "g")
    assert _bound(events, first, "r") and _bound(events, second, "r")
    assert not _bound(events, first, "r") & _bound(events, second, "r")
    (h,) = _bound(events, main, "h")
    # h was made empty; its latest rows are the ones it took over.
    rows = [e["snap"]["items"] for e in events if e.get("oid") == h and e.get("snap", {}).get("items")][-1]
    assert _bound(events, second, "r") == {rows[0]["oid"]}


def test_rows_are_forgotten_when_their_buffer_is_emptied_or_taken_over():
    from algoverse.adapters.cxx_objects import Places

    places = Places()
    places.rows("1:grid", 1000, 24, 2, "row")
    places.rows("1:grid", 0, 24, 0, "row")
    assert places.find(1000, "row") is None
    places.rows("1:grid", 1000, 24, 2, "row")
    places.rows("1:h", 1000, 24, 1, "row")  # two live buffers cannot overlap
    assert places.find(1000, "row") == "1:h[0]"
    assert places.find(1024, "row") is None


FREED_HEAP = """#include <iostream>
#include <vector>
using namespace std;
struct S { vector<int> v; };
void use(vector<int>& r) {
    r.push_back(1);
}
int main() {
    S* a = new S;
    a->v.push_back(7);
    use(a->v);
    delete a;
    S* b = new S;
    b->v.push_back(8);
    use(b->v);
    cout << b->v.size() << endl;
    delete b;
    return 0;
}
"""


@needs_cxx
def test_a_reused_heap_block_holds_one_new_vector(tmp_path):
    events, result = _record(tmp_path, "main.cpp", FREED_HEAP)
    assert result.split() == [b"2"]
    (main,) = _entered(events, "main")
    first, second = _entered(events, "use")
    (b,) = _bound(events, main, "b")
    held = {v["oid"] for v in _attribute(events, b, "v")}
    assert _bound(events, second, "r") == held
    assert not _bound(events, first, "r") & held


SIBLINGS = """#include <iostream>
#include <vector>
using namespace std;
struct S {
    vector<int> v;
    void add(int n) {
        v.push_back(n);
    }
};
void use(vector<int>& r) {
    r.push_back(0);
}
void c(int n) { S s; s.add(n); use(s.v); }
int main() {
    c(7);
    c(8);
    cout << "ok" << endl;
    return 0;
}
"""


@needs_cxx
def test_sibling_calls_do_not_share_what_only_their_callees_saw(tmp_path):
    events, result = _record(tmp_path, "main.cpp", SIBLINGS)
    assert result.split() == [b"ok"]
    adds, uses = _entered(events, "add"), _entered(events, "use")
    first, second = (_bound(events, fr, "this") for fr in adds)
    assert first and second and not first & second
    for this, fr in zip((first, second), uses):
        (oid,) = this
        # The parameter names the member itself: one live vector, one id.
        assert _bound(events, fr, "r") == {v["oid"] for v in _attribute(events, oid, "v")}


AFTER_MAIN = """#include <iostream>
struct G {
    int n = 0;
    ~G() { for (int i = 0; i < 3; i++) n += i; }
} g;
int main() {
    int t = 0;
    for (int i = 0; i < 2; i++) t += i;
    std::cout << t << std::endl;
    %s
}
"""


@needs_cxx
@pytest.mark.parametrize("ending", ["return 0;", ""])
def test_loops_are_not_followed_once_main_has_returned(tmp_path, ending):
    events, result = _record(tmp_path, "main.cpp", AFTER_MAIN % ending)
    assert result.split() == [b"1"]
    assert [e["fn"]["name"] for e in events if e["k"] == "frame.enter"] == ["main"]


@needs_cxx
def test_the_turn_cap_says_it_counts_every_run_of_the_loop(tmp_path, monkeypatch):
    import algoverse.adapters.gdbmi as gdbmi

    monkeypatch.setattr(gdbmi, "MAX_LOOP_TURNS", 3)
    events = _trace_here(tmp_path, TWO_TURNS.replace("i < 2", "i < 9"), monkeypatch)
    (detail,) = [e["detail"] for e in events if e["k"] == "gap" and "line 5" in e.get("detail", "")]
    assert "all its runs" in detail
    assert events[-1]["complete"] is False


GROWING = """#include <iostream>
#include <map>
int main() {
    std::map<int, int> seen;
    for (int i = 0; i < 40; i++) seen[i] = i;
    std::cout << seen.size() << std::endl;
    return 0;
}
"""


@needs_cxx
def test_a_loop_that_grows_costly_to_read_stops_being_followed(tmp_path, monkeypatch):
    """Every turn reads all the loop holds again, so a filling map is quadratic."""
    import algoverse.adapters.gdbmi as gdbmi

    monkeypatch.setattr(gdbmi, "MAX_LOOP_QUERIES", 200)
    events = _trace_here(tmp_path, GROWING, monkeypatch)
    (detail,) = [e["detail"] for e in events if e["k"] == "gap" and "line 5" in e.get("detail", "")]
    assert "too costly" in detail
    assert sum(e["k"] == "line" and e["loc"]["l"] == 5 for e in events) < 40
    # The rest of the program is still recorded.
    assert any(e["k"] == "line" and e["loc"]["l"] == 6 for e in events)
    assert events[-1]["complete"] is False


SAME_NAME = """#include <iostream>
#include <set>
#include <vector>
using namespace std;
int main() {
    vector<vector<int>> rows{{1, 2}};
    for (auto& e : rows) {
        e.push_back(0);
    }
    vector<set<int>> sets{{1, 2}, {3}};
    for (auto& e : sets) {
        e.insert(9);
    }
    cout << sets[0].size() << endl;
    return 0;
}
"""


@needs_cxx
def test_one_name_declared_twice_is_read_by_the_type_in_scope(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, SAME_NAME, monkeypatch)
    # The vector of sets itself is not recorded; the set that e names is.
    unread = [e["detail"].split(": ", 1)[1].split(", ") for e in events
              if e["k"] == "gap" and "could not be read:" in e.get("detail", "")]
    assert not [names for names in unread if "e" in names]
    # Nothing is ever taken out of a set here: each one e names is its own object.
    assert not [e for e in events if e["k"] == "obj.mut" and e["op"] == "delete"]
    made = [e["oid"] for e in events if e["k"] == "obj.new" and e["snap"]["kind"] == "set"]
    assert len(made) == 2
    assert {e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == "e"} >= set(made)


ARRAY_ROWS = """#include <array>
#include <iostream>
#include <vector>
using namespace std;
int main() {
    vector<array<int, 3>> ar{{1, 2, 3}, {4, 5, 6}};
    for (auto& e : ar) {
        e[0]++;
    }
    cout << ar[0][0] << endl;
    return 0;
}
"""


@needs_cxx
def test_a_vector_of_std_arrays_is_recorded_row_by_row(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, ARRAY_ROWS, monkeypatch)
    assert not [e["detail"] for e in events if e["k"] == "gap"]
    ar = _bound(events, 6, "ar") or {e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == "ar"}
    (outer,) = ar
    made = next(e for e in events if e["k"] == "obj.new" and e["oid"] == outer)
    rows = [item["oid"] for item in made["snap"]["items"]]
    # The reference names a row of the vector, not a second copy of it.
    named = [e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == "e"]
    assert set(named) == set(rows)
    assert events[-1]["complete"] is True


DEQUE_ENDS = """#include <deque>
int main() {
    std::deque<int> dq;
    dq.push_back(1);
    dq.push_back(2);
    dq.push_back(3);
    dq.pop_back();
    dq.pop_front();
    while (!dq.empty()) dq.pop_back();
    return 0;
}
"""


@needs_cxx
def test_a_deque_removal_is_recorded_at_the_line_and_end_it_happened(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, DEQUE_ENDS, monkeypatch)
    removals = [(e["loc"]["l"], [item["v"] for item in e["snap"]["items"]])
                for e in events if e["k"] == "obj.mut" and len(e.get("snap", {}).get("items", [0, 0, 0])) < 3]
    # What is left says which end went; the line says it when nothing is left.
    assert removals[-3:] == [(7, [1, 2]), (8, [2]), (9, [])]
