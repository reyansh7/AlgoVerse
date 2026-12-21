"""N-C4: a range-for written on one line whose variable is a reference, a pointer or a structured binding.

Every turn's binding and the final iteration are recorded, and no value appears before the variable is
bound. The multi-line forms are the controls. The expectations are the programs' own literals.
"""
from __future__ import annotations

import json
import subprocess
import sys
from typing import Any

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")


def _record(tmp_path, source: str) -> list[dict[str, Any]]:
    (tmp_path / "t.cpp").write_text(source)
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(tmp_path / "t.cpp"), "--no-open", "--save", str(tmp_path / "t.avtrace")],
                   stdin=subprocess.DEVNULL, capture_output=True, timeout=250, check=True, env=ENV)
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _values(events, name):
    return [e["v"] for e in events if e["k"] == "var.set" and e["name"] == name]


def _ints(events, name):
    return [v["v"] for v in _values(events, name) if v["t"] == "int"]


def _complete(events):
    gaps = [e for e in events if e["k"] == "gap"]
    assert not gaps, gaps
    assert events[-1]["complete"] is True


SCALAR = "#include <iostream>\n#include <vector>\nint main() {\n    std::vector<int> v{5, 6, 7};\n    %s\n    std::cout << v[0] << v[1] << v[2] << std::endl;\n}\n"


@needs_cxx
@pytest.mark.parametrize("loop", ["for (auto& x : v) x += 10;", "for (auto& x : v) {\n        x += 10;\n    }"])
def test_a_reference_to_a_number_records_the_final_turn_in_one_line_and_multiline_form(tmp_path, loop):
    events = _record(tmp_path, SCALAR % loop)
    _complete(events)
    seen = _ints(events, "x")
    assert seen[-1] == 17 and {15, 16} <= set(seen), seen
    assert all(isinstance(v, int) and abs(v) < 1000 for v in seen), seen  # no memory that was never an element


@needs_cxx
def test_a_const_reference_reads_each_element_and_never_stack_garbage(tmp_path):
    events = _record(tmp_path, "#include <iostream>\n#include <vector>\nint main() {\n    std::vector<int> v{5, 6, 7};\n    int s = 0;\n"
                               "    for (const auto& x : v) s += x;\n    std::cout << s << std::endl;\n}\n")
    _complete(events)
    assert _ints(events, "x") == [5, 6, 7]
    assert _ints(events, "s")[-1] == 18


@needs_cxx
def test_a_reference_to_a_row_of_a_vector_names_that_row_each_turn(tmp_path):
    events = _record(tmp_path, "#include <iostream>\n#include <vector>\nint main() {\n"
                               "    std::vector<std::vector<int>> grid{{1, 2}, {3, 4}, {5, 6}};\n"
                               "    for (auto& row : grid) row[0] += 10;\n    std::cout << grid[2][0] << std::endl;\n}\n")
    _complete(events)
    rows = [v["oid"] for v in _values(events, "row") if v["t"] == "ref"]
    assert len(rows) == 3 and len(set(rows)) == 3, rows
    created = {e["oid"] for e in events if e["k"] == "obj.new"}
    assert set(rows) <= created
    changed = [e for e in events if e["k"] == "obj.mut" and e["oid"] == rows[-1]]
    assert changed, "the last row's change was recorded"


@needs_cxx
def test_a_reference_to_a_row_of_a_c_array_is_that_row_not_a_new_array(tmp_path):
    events = _record(tmp_path, "#include <iostream>\nint main() {\n    int edges[][2] = {{0, 1}, {2, 3}};\n"
                               "    for (auto& e : edges) e[0] += 10;\n    std::cout << edges[0][0] << edges[1][0] << std::endl;\n}\n")
    _complete(events)
    rows = [v["oid"] for v in _values(events, "e") if v["t"] == "ref"]
    assert len(rows) == 2 and rows[0] != rows[1], rows
    made = [e["oid"] for e in events if e["k"] == "obj.new"]
    assert len(made) == 3, "the array and its two rows, and no copy of a row"
    assert {e["oid"] for e in events if e["k"] == "obj.mut"} >= set(rows)


@needs_cxx
def test_a_pointer_loop_variable_names_each_object_in_turn(tmp_path):
    events = _record(tmp_path, "#include <iostream>\nstruct Node { int v; };\nint main() {\n    Node a{1}, b{2}, c{3};\n"
                               "    Node* ptrs[] = {&a, &b, &c};\n    for (Node* p : ptrs) p->v *= 10;\n"
                               "    std::cout << a.v << b.v << c.v << std::endl;\n}\n")
    _complete(events)
    seen = [v["oid"] for v in _values(events, "p") if v["t"] == "ref"]
    assert len(seen) == 3 and len(set(seen)) == 3, seen


@needs_cxx
def test_a_structured_binding_records_every_turn_and_nothing_before_the_first(tmp_path):
    events = _record(tmp_path, "#include <iostream>\n#include <map>\nint main() {\n    std::map<int, int> mp{{1, 10}, {2, 20}, {3, 30}};\n"
                               "    for (auto& [k, val] : mp) val += 1;\n    std::cout << mp[1] << mp[2] << mp[3] << std::endl;\n}\n")
    _complete(events)
    assert _values(events, "k") == [{"t": "int", "v": n} for n in (1, 2, 3)]
    assert _values(events, "val") == [{"t": "int", "v": n} for n in (11, 21, 31)]


@needs_cxx
def test_a_string_reference_loop_records_each_string(tmp_path):
    events = _record(tmp_path, '#include <iostream>\n#include <string>\n#include <vector>\nint main() {\n'
                               '    std::vector<std::string> out{"abc", "acb", "bac"};\n'
                               '    for (auto& w : out) std::cout << w << " ";\n    std::cout << std::endl;\n}\n')
    _complete(events)
    assert [v["v"] for v in _values(events, "w") if v["t"] == "str"][-3:] == ["abc", "acb", "bac"]
