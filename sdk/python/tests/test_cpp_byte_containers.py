"""Containers of one-byte and wide characters, and containers that stop being readable.

GDB prints a run of character-typed elements as one string literal, not as a
list, so every reader that takes runs has to get the element values another way.
"""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

needs_toolchain = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")

CHARACTERS = """#include <array>
#include <deque>
#include <iostream>
#include <queue>
#include <stack>
#include <string>
#include <vector>
std::stack<char> shared;
struct Holder { std::stack<char> open; };
int main() {
    std::vector<char> nul = {'a', '\\0', 'b', '\\0'};
    std::vector<unsigned char> bytes = {0, 65, 200, 250};
    std::vector<signed char> small = {-6, 0, 7};
    std::vector<wchar_t> wide = {L'a', L'b'};
    std::vector<char32_t> wider = {U'x', 0};
    std::vector<std::vector<char>> rows = {{'x', 'y'}, {'\\0'}};
    std::array<unsigned char, 3> fixed = {1, 2, 255};
    std::deque<char> line;
    std::stack<char> open;
    std::queue<signed char> waiting;
    std::stack<unsigned char> seen;
    Holder holder;
    for (char c = 'a'; c < 'd'; c++) {
        line.push_back(c);
        open.push(c);
        waiting.push(c);
        seen.push(c);
        shared.push(c);
        holder.open.push(c);
    }
    open.pop();
    line.pop_front();
    std::cout << open.size() + line.size() + nul.size() + rows.size() << std::endl;
    return 0;
}
"""

STOPS_BEING_READABLE = """#include <deque>
#include <iostream>
std::deque<int> shared(3, 4);
int main() {
    std::deque<int> d(3, 7);
    int before = d.size();
    d.resize(10000);
    shared.resize(10000);
    int large = d.size();
    d.resize(2);
    shared.resize(2);
    std::cout << before + large + d.size() << std::endl;
    return 0;
}
"""


def _plain(value):
    return value.get("v", value.get("t"))


def _replay(events):
    """(name -> current value of the variable, oid -> current items)."""
    bound, items = {}, {}
    for e in events:
        if e["k"] == "obj.new":
            items[e["oid"]] = list(e["snap"].get("items") or [])
        elif e["k"] == "obj.mut" and e["op"] == "replace":
            items[e["oid"]] = list(e["snap"].get("items") or [])
        elif e["k"] == "obj.mut" and e["op"] == "set":
            items[e["oid"]][e["path"][0]] = e["v"]
        elif e["k"] == "var.set":
            bound[e["name"]] = e["v"]
    return bound, items


def _contents(events, name):
    bound, items = _replay(events)
    value = bound[name]
    assert value["t"] == "ref", (name, value)
    out = []
    for item in items[value["oid"]]:
        out.append([_plain(x) for x in items[item["oid"]]] if item["t"] == "ref" else _plain(item))
    return out


@needs_toolchain
def test_character_containers_record_every_element(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", CHARACTERS)
    assert [e.get("detail") for e in events if e["k"] == "gap"] == []
    assert _contents(events, "nul") == ["a", "\0", "b", "\0"]
    assert _contents(events, "bytes") == [0, 65, 200, 250]
    assert _contents(events, "small") == [-6, 0, 7]
    assert _contents(events, "wide") == [97, 98]
    assert _contents(events, "wider") == [120, 0]
    assert _contents(events, "rows") == [["x", "y"], ["\0"]]
    assert _contents(events, "fixed") == [1, 2, 255]
    assert _contents(events, "line") == ["b", "c"]
    assert _contents(events, "open") == ["a", "b"]
    assert _contents(events, "waiting") == [97, 98, 99]
    assert _contents(events, "seen") == [97, 98, 99]
    assert _contents(events, "shared") == ["a", "b", "c"]
    assert events[-1]["complete"] is True


@needs_toolchain
def test_a_container_that_stops_being_readable_is_not_shown_with_old_contents(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", STOPS_BEING_READABLE)
    for name in ("d", "shared"):
        history = [e["v"] for e in events if e["k"] == "var.set" and e["name"] == name]
        kinds = [v["t"] for v in history]
        assert kinds == ["ref", "opaque", "ref"], (name, history)
        assert history[0] == history[2], "it is the same container when it can be read again"
    assert len(_contents(events, "d")) == 2
    assert len(_contents(events, "shared")) == 2
    gaps = [e for e in events if e["k"] == "gap"]
    assert {g["scope"] for g in gaps} == {"values"}
    # Said where it happened, not only when the program ends.
    lost = next(e for e in events if e["k"] == "var.set" and e["v"]["t"] == "opaque")
    said = next(e for e in events if e["k"] == "gap")
    assert said["seq"] < events[-1]["seq"] - 1 and abs(said["seq"] - lost["seq"]) <= 2
    assert events[-1]["complete"] is False


MEMBER_STOPS_BEING_READABLE = """#include <deque>
#include <iostream>
struct Box { std::deque<int> items; };
int main() {
    Box box;
    box.items.push_back(5);
    box.items.resize(10000);
    int large = box.items.size();
    box.items.resize(2);
    std::cout << large + box.items.size() << std::endl;
    return 0;
}
"""


@needs_toolchain
def test_a_member_that_stops_being_readable_is_not_shown_with_old_contents(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", MEMBER_STOPS_BEING_READABLE)
    history = [e["v"]["t"] for e in events
               if e["k"] == "obj.mut" and e["op"] == "attr.set" and e["path"][0]["v"] == "items"]
    assert "opaque" in history, history
    assert history[-1] == "ref", history
    lost = next(i for i, e in enumerate(events) if e["k"] == "obj.mut" and e["op"] == "attr.set" and e["v"]["t"] == "opaque")
    assert any(e["k"] == "gap" and e["scope"] == "values" for e in events[lost:lost + 3])
    assert events[-1]["complete"] is False
