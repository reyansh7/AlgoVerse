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


DELETED_ARRAY = """struct P { int v; };
int main() {
    P* a = new P[3];
    a[1].v = 1;
    P* h = &a[1];
    delete[] a;
    P* b = new P[3];
    b[1].v = 2;
    P* k = &b[1];
    delete[] b;
    return 0;
}
"""


@needs_cxx
def test_an_element_of_a_deleted_array_keeps_its_id_to_itself(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, DELETED_ARRAY, monkeypatch)
    assert _named(events, "h") and _named(events, "k")
    # Only the first: what a dangling pointer names later is whatever is there.
    assert _named(events, "k")[0] not in _named(events, "h")[:1]


REUSED_BUFFER = """#include <vector>
using namespace std;
struct N { int v; };
int main() {
    vector<N> v;
    v.reserve(2);
    v.push_back({1});
    v.push_back({2});
    N* p = &v[1];
    v.push_back({3});
    N* q = new N[2];
    N* r = &q[1];
    r->v = 8;
    delete[] q;
    return 0;
}
"""


@needs_cxx
def test_a_new_block_replaces_what_was_seen_inside_it(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, REUSED_BUFFER, monkeypatch)
    assert _named(events, "p") and _named(events, "r")
    # Only the first: what a dangling pointer names later is whatever is there.
    assert _named(events, "r")[0] not in _named(events, "p")[:1]


UNSEEN_LENGTH = """struct P { int v; };
P* make() {
    return new P[3];
}
int main() {
    P* a = make();
    P* h = &a[1];
    delete[] a;
    return 0;
}
"""


@needs_cxx
def test_an_array_released_without_a_known_length_is_said(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, UNSEEN_LENGTH, monkeypatch)
    assert [d for d in _gaps(events) if "length was not seen" in d]
    assert events[-1]["complete"] is False


AFTER_MAIN = """#include <cstdio>
struct G {
    int n = 0;
    ~G() {
        for (int i = 0; i < 2; i++) n++;
        printf("bye %d\\n", n);
    }
};
G g;
int main() {
    return 0;
}
"""


@needs_cxx
def test_destructors_run_after_main_are_said_to_be_missing(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, AFTER_MAIN, monkeypatch)
    assert [d for d in _gaps(events) if "after main" in d]
    assert events[-1]["complete"] is False


@needs_cxx
def test_destructors_that_only_ran_inside_main_leave_no_such_gap(tmp_path, monkeypatch):
    source = AFTER_MAIN.replace("G g;\n", "").replace("    return 0;", "    { G g; }\n    return 0;")
    events = _trace_here(tmp_path, source, monkeypatch)
    assert not [d for d in _gaps(events) if "after main" in d]


ONE_LINE_MEMBER = """struct P{int v; void bump(){ v++; } };
int main(){
    P{5}.bump();
    P{6}.bump();
    return 0;
}
"""


@needs_cxx
def test_a_member_function_defined_on_the_line_of_its_class_has_frames(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, ONE_LINE_MEMBER, monkeypatch)
    entered = [e["fn"]["name"] for e in events if e["k"] == "frame.enter"]
    assert sum("bump" in name for name in entered) == 2


HANDLER_AFTER_MAIN = """#include <cstdlib>
int n = 0;
void bye() {
    n++;
}
int main() {
    atexit(bye);
    return 0;
}
"""


@needs_cxx
def test_an_exit_handler_run_after_main_is_recorded(tmp_path, monkeypatch):
    events = _trace_here(tmp_path, HANDLER_AFTER_MAIN, monkeypatch)
    assert any(e["k"] == "line" and e["loc"]["l"] == 4 for e in events)
    assert not _gaps(events)


DANGLING = """#include <cstdio>
struct N { int v; N* next; };
int main() {
    N* a = new N{1, nullptr};
    N* old = a;
    delete a;
    N* b = new N{2, nullptr};
    int same = (old == b);
    printf("%d %d\\n", same, b->v);
    delete b;
    return 0;
}
"""


@needs_cxx
def test_a_dangling_pointer_keeps_the_object_it_was_bound_to(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", DANGLING)
    first, second = _named(events, "a")[0], _named(events, "b")[0]
    assert first != second
    # `old` was never re-assigned: it still names the freed node, though its address now holds another.
    assert _named(events, "old") == [first]
    assert _named(events, "a") == [first]
    same = [e["v"] for e in events if e["k"] == "var.set" and e["name"] == "same" and e["v"]["t"] == "int"]
    assert same and same[-1]["v"] == 1  # the program's own comparison is not altered


REASSIGNED = """#include <cstdio>
struct N { int v; N* next; };
int main() {
    N* a = new N{1, nullptr};
    delete a;
    a = new N{2, nullptr};
    printf("%d\\n", a->v);
    delete a;
    return 0;
}
"""


@needs_cxx
def test_a_pointer_assigned_after_delete_names_the_new_object(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", REASSIGNED)
    oids = _named(events, "a")
    assert len(oids) == 2 and oids[0] != oids[1]
