"""Each turn of a loop written on one line is a step of its own.

Re-creations of a finding from an independent QA run; its programs were not available.
"""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")

POPS = """#include <deque>
#include <iostream>
int main() {
    std::deque<int> dq;
    dq.push_back(1);
    dq.push_back(2);
    dq.push_back(3);
    dq.push_back(4);
    dq.push_back(5);
    dq.push_back(6);
    int keep = 3;
    while (dq.size() > 3) dq.pop_back();
    while (!dq.empty()) dq.pop_front();
    std::cout << keep << dq.size() << std::endl;
    return 0;
}
"""


@needs_cxx
def test_every_removal_is_recorded_on_its_own_line(tmp_path):
    events, result = _record(tmp_path, "main.cpp", POPS)
    assert result.split() == [b"30"]
    (made,) = [e for e in events if e["k"] == "obj.new" and e["type"]["name"] == "deque"]
    seen: list[int]
    seen, removals = [], []
    for e in events:
        if e.get("oid") == made["oid"] and e["k"] == "obj.mut":
            held = [v["v"] for v in e["snap"]["items"]]
            if len(held) < len(seen):
                removals.append((e["loc"]["l"], len(seen) - len(held), held))
            seen = held
    assert removals == [
        (12, 1, [1, 2, 3, 4, 5]), (12, 1, [1, 2, 3, 4]), (12, 1, [1, 2, 3]),
        (13, 1, [2, 3]), (13, 1, [3]), (13, 1, []),
    ]
    assert events[-1]["complete"] is True


RANGE_FOR = """#include <iostream>
#include <vector>
int main() {
    std::vector<int> xs{1, 2, 3, 4};
    int t = 0;
    for (int x : xs) t += x;
    while (t > 3) { t -= 3; }
    std::cout << t << std::endl;
    return 0;
}
"""


@needs_cxx
def test_range_for_and_while_record_every_value(tmp_path):
    events, result = _record(tmp_path, "main.cpp", RANGE_FOR)
    assert result.split() == [b"1"]
    values = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "t" and e["v"]["t"] == "int"]
    assert values == [0, 1, 3, 6, 10, 7, 4, 1]
    assert events[-1]["complete"] is True


LONG = """#include <iostream>
int main() {
    long long total = 0;
    for (int i = 0; i < 100000; i++) total += i;
    int after = 7;
    after += 1;
    std::cout << total << std::endl;
    return 3;
}
"""


@needs_cxx
def test_a_long_one_line_loop_stops_stepping_and_says_so(tmp_path):
    events, result = _record(tmp_path, "main.cpp", LONG)
    assert result.split() == [b"4999950000"]
    assert any(e["k"] == "gap" and e["reason"] == "max_events" and "one line" in e["detail"] for e in events)
    assert any(e["k"] == "var.set" and e["name"] == "after" and e["v"].get("v") == 8 for e in events)
    assert events[-1]["exit_code"] == 3
    assert events[-1]["complete"] is False


BROKEN_OUT = """#include <iostream>
int main() {
    long long total = 0;
    for (int i = 0; i < 3000; i++) { if (i == 2000) break; total += 1; }
    int after = 7;
    after += 1;
    std::cout << total << std::endl;
    return 3;
}
"""


@needs_cxx
def test_leaving_a_capped_loop_by_break_keeps_the_lines_after_it(tmp_path):
    events, result = _record(tmp_path, "main.cpp", BROKEN_OUT)
    assert result.split() == [b"2000"]
    assert {e["loc"]["l"] for e in events if e["k"] == "line"} >= {5, 6, 7, 8}
    assert any(e["k"] == "var.set" and e["name"] == "after" and e["v"].get("v") == 8 for e in events)
    assert events[-1]["complete"] is False


FILLED = """#include <iostream>
int main() {
    int a[6];
    for (int i = 0; i < 6; i++) a[i] = i + 1;
    std::cout << a[5] << std::endl;
    return 0;
}
"""


@needs_cxx
def test_an_array_is_not_read_while_a_one_line_loop_first_fills_it(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", FILLED)
    (made,) = [e for e in events if e["k"] == "obj.new"]
    assert [v["v"] for v in made["snap"]["items"]] == [1, 2, 3, 4, 5, 6]
    assert not [e for e in events if e["k"] == "obj.mut"]
    assert events[-1]["complete"] is True


BINDING = """#include <iostream>
#include <map>
#include <string>
int main() {
    std::map<std::string, int> freq = {{"be", 2}, {"not", 1}, {"to", 2}};
    int best = 0;
    for (auto& [k, v] : freq) {
        if (v > best) best = v;
    }
    std::cout << best << std::endl;
    return 0;
}
"""


@needs_cxx
def test_a_structured_binding_to_an_int_is_read_through_its_reference(tmp_path):
    events, result = _record(tmp_path, "main.cpp", BINDING)
    assert result.split() == [b"2"]
    read = {e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "v" and e["v"].get("t") == "int"}
    assert read == {1, 2}, read
    assert events[-1]["complete"] is True
