"""D14: a std::tuple is read as its elements, never as the debugger's printout of its base classes."""

from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.cxx_containers import _tuple_cell
from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")

RAW = (
    "<std::_Tuple_impl<0, int, int, int>> = {<std::_Tuple_impl<1, int, int>> = {<std::_Tuple_impl<2, int>> = "
    "{<std::_Head_base<2, int, false>> = {_M_head_impl = 3}, <No data fields>}, <std::_Head_base<1, int, false>> = "
    "{_M_head_impl = 2}, <No data fields>}, <std::_Head_base<0, int, false>> = {_M_head_impl = 1}, <No data fields>}"
)


def test_a_tuple_is_its_elements_in_order():
    assert _tuple_cell([RAW, "<No data fields>"]) == (1, 2, 3)


@pytest.mark.parametrize("shown", [
    "plain text",
    "<std::_Tuple_impl<0, Foo>> = {<std::_Head_base<0, Foo, false>> = {_M_head_impl = {a = 1}}}",  # an element that is itself a struct
    RAW.replace("<std::_Head_base<2, int, false>> = {_M_head_impl = 3}", "<std::_Empty_base<2>> = {}"),  # an element read as fewer heads
])
def test_a_tuple_that_is_not_all_plain_scalars_is_left_as_printed(shown):
    assert _tuple_cell(shown) is None


PROGRAM = """#include <queue>
#include <tuple>
#include <vector>
#include <iostream>
using namespace std;
int main() {
    priority_queue<tuple<int,int,int>> tq;
    tq.push(make_tuple(1, 2, 3)); tq.push(make_tuple(4, 5, 6));
    vector<tuple<int,int,int>> ts = {{1,2,3},{4,5,6}};
    cout << get<1>(tq.top()) << ts.size() << "\\n";
}
"""


@needs_cxx
def test_a_heap_and_a_vector_of_tuples_hold_readable_elements(tmp_path):
    (tmp_path / "t.cpp").write_text(PROGRAM)
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "t.cpp"), "--no-open", "--save", str(tmp_path / "t.avtrace")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=250, check=True, env=ENV)
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    text = json.dumps([e.get("snap") for e in events if e["k"] in {"obj.new", "obj.mut"}])
    assert "_Tuple_impl" not in text and "_Head_base" not in text, text
    # Each tuple is a tuple object holding its elements in order.
    tuples = [[i["v"] for i in e["snap"]["items"]] for e in events
              if e["k"] == "obj.new" and e["snap"]["kind"] == "tuple"]
    assert [4, 5, 6] in tuples and [1, 2, 3] in tuples, tuples


POINTER_PAIR = """#include <map>
#include <iostream>
using namespace std;
int main() {
    int a = 1, b = 2;
    map<char, int*> m;
    m['x'] = &a; m['y'] = &b;
    long t = 0;
    for (auto& kv : m) t += *kv.second;
    cout << t << "\\n";
}
"""


@needs_cxx
def test_a_reference_to_a_pair_holding_a_plain_pointer_is_recorded_not_dropped(tmp_path):
    """D21: ``for (auto& kv : m)`` over ``map<char, int*>`` was 'not recorded' because the pointer had no object to name."""
    (tmp_path / "p.cpp").write_text(POINTER_PAIR)
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "p.cpp"), "--no-open", "--save", str(tmp_path / "p.avtrace")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=250, check=True, env=ENV)
    events = [json.loads(line) for line in (tmp_path / "p.avtrace").read_text(encoding="utf-8").splitlines()]
    assert not [e for e in events if e["k"] == "gap" and "kv" in str(e.get("detail"))], [e for e in events if e["k"] == "gap"]
    pairs = [e["snap"] for e in events if e["k"] == "obj.new" and e["snap"].get("kind") == "tuple"]
    assert pairs and pairs[0]["items"][1] == {"t": "opaque", "type": "int *"}, pairs
