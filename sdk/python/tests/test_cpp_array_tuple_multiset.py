"""std::array, std::tuple and std::multiset are read from memory, not left as gaps."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <array>
#include <bitset>
#include <iostream>
#include <optional>
#include <set>
#include <string>
#include <tuple>
int main() {
    std::array<int, 3> ar = {1, 2, 3};
    ar[0] = 9;
    std::tuple<int, std::string, bool> t{7, "x", true};
    std::get<0>(t) = 8;
    std::multiset<int> ms = {2, 1, 2};
    ms.insert(1);
    std::bitset<6> bs;
    bs.set(1);
    bs.set(5);
    std::optional<int> some = 4, none;
    some = 5;
    std::cout << ar[0] << std::get<0>(t) << ms.size() << std::endl;
    return 0;
}
"""


def _final(events, name):
    """The items of the object last bound to ``name``, after its mutations."""
    oid, objects = None, {}
    for e in events:
        if e["k"] == "obj.new":
            objects[e["oid"]] = list(e["snap"]["items"])
        elif e["k"] == "obj.mut" and e["op"] == "replace":
            objects[e["oid"]] = list(e["snap"]["items"])
        elif e["k"] == "obj.mut" and e["op"] == "set":
            objects[e["oid"]][e["path"][0]] = e["v"]
        elif e["k"] == "var.set" and e["name"] == name:
            oid = e["v"]["oid"]
    return [v["v"] for v in objects[oid]]


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_fixed_containers_show_their_elements(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    assert [e.get("detail") for e in events if e["k"] == "gap"] == []
    assert _final(events, "ar") == [9, 2, 3]
    assert _final(events, "t") == [8, "x", True]
    assert _final(events, "ms") == [1, 1, 2, 2]
    assert _final(events, "bs") == [0, 1, 0, 0, 0, 1]  # index 0 first
    assert _final(events, "some") == [5]
    assert _final(events, "none") == []
    assert events[-1]["complete"] is True
