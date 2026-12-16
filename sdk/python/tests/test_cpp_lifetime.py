"""What has died is not what later lives at its address, and nothing run goes unsaid."""

from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_cpp_review_findings import _trace_here
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")


def _named(events, name):
    """The object ids ``name`` pointed at, in the order it did."""
    return [e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == name and e["v"]["t"] == "ref"]


def _gaps(events):
    return [e["detail"] for e in events if e["k"] == "gap"]


C_SIBLINGS = """struct P { int v; };
void touch(struct P* p) { p->v++; }
void one(int n) { struct P s = {n}; touch(&s); }
int main() {
    one(1);
    one(2);
    return 0;
}
"""


@needs_cxx
def test_c_sibling_calls_do_not_share_an_object(tmp_path):
    events, _ = _record(tmp_path, "main.c", C_SIBLINGS)
    first, second = _named(events, "p")
    assert first != second


STATUS = """#include <cstdio>
int main() {
    int s = 0;
    for (int i = 0; i < 50; i++)
        s += i;
    printf("%d\\n", s);
    return 2;
}
"""


@needs_cxx
def test_the_step_cap_keeps_the_exit_status(tmp_path, monkeypatch):
    import algoverse.adapters.gdbmi as gdbmi

    monkeypatch.setattr(gdbmi, "MAX_STEPS", 12)
    events = _trace_here(tmp_path, STATUS, monkeypatch)
    assert events[-1]["exit_code"] == 2
    assert events[-1]["complete"] is False


POPPED_ROWS = """#include <vector>
using namespace std;
vector<vector<int>> gg = {{1}, {2}};
int main() {
    vector<vector<int>> g = {{1}, {2}, {3}};
    vector<int>& before = g[2];
    g.pop_back();
    g.push_back({7, 8});
    vector<int>& after = g[2];
    vector<int>& old = gg[1];
    gg.clear();
    gg.push_back({5});
    gg.push_back({9});
    vector<int>& fresh = gg[1];
    return 0;
}
"""


@needs_cxx
def test_a_row_that_was_removed_does_not_lend_its_id_to_the_next(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, POPPED_ROWS, monkeypatch)
    for gone, new in (("before", "after"), ("old", "fresh")):
        assert _named(events, gone) and _named(events, new)
        # Only the first: what a dangling reference names later is whatever is there.
        assert _named(events, gone)[0] != _named(events, new)[0]
