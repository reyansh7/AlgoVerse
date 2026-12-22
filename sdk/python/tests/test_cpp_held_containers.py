"""A container reached through a pointer is one object while it lives, and another once its memory is reused.

The expectations are the programs' own literals.
"""
from __future__ import annotations

import itertools
from typing import Any

from algoverse.adapters.cxx_objects import ObjectGraph
from algoverse.adapters.gdbmi import enc_value
from test_cpp_aliases_and_smart_pointers import _final, _record, needs_cxx

# The first vector is deleted, and the next one is allocated at once: usually in the same place.
REUSED = """#include <cstdio>
#include <deque>
#include <vector>
using namespace std;
int main() {
    deque<vector<int>*> keep;
    vector<int>* a = new vector<int>(3, 1);
    keep.push_back(a);
    keep.pop_back();
    delete a;
    vector<int>* b = new vector<int>(1, 7);
    keep.push_back(b);
    int seen = keep[0]->size();
    printf("%d\\n", seen);
    delete b;
    return 0;
}
"""

# The pointer leads to a vector that already has a name.
NAMED = """#include <cstdio>
#include <deque>
#include <vector>
using namespace std;
int main() {
    vector<int> own = {1, 2};
    deque<vector<int>*> held;
    held.push_back(&own);
    own.push_back(3);
    int n = held[0]->size();
    printf("%d\\n", n);
    return 0;
}
"""


def _refs(events: list[dict[str, Any]], name: str) -> list[int]:
    return [e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == name and e["v"].get("t") == "ref"]


def _items(events: list[dict[str, Any]], oid: int) -> list[list[int]]:
    """Each list of items the object was recorded with, in order."""
    return [[v.get("oid", v.get("v")) for v in e["snap"]["items"]] for e in events
            if e["k"] in ("obj.new", "obj.mut") and e.get("oid") == oid and e.get("snap", {}).get("items") is not None]


def _held(events: list[dict[str, Any]], name: str) -> list[int]:
    """The object in slot 0 of the list called ``name``, each time it was recorded with one."""
    oid = _refs(events, name)[0]
    return [items[0] for items in _items(events, oid) if items and items[0] is not None]


@needs_cxx
def test_a_new_container_in_deleted_memory_is_a_new_object(tmp_path):
    events = _record(tmp_path, REUSED)
    held = _held(events, "keep")
    assert len(held) >= 2 and held[0] != held[-1], (held, [e for e in events if e["k"].startswith("obj.")])
    assert _final(events)["keep"] == [[7]]


@needs_cxx
def test_a_pointer_to_a_named_container_names_that_object(tmp_path):
    events = _record(tmp_path, NAMED)
    own = _refs(events, "own")[0]
    assert set(_held(events, "held")) == {own}, [e for e in events if e["k"].startswith("obj.")]
    assert _final(events)["held"] == [[1, 2, 3]]


def test_a_held_container_that_cannot_be_read_again_is_said_to_be_unknown():
    """A list past the reader's limit, say: what it held before is not what it holds now."""
    events: list[dict[str, Any]] = []

    class Log:
        def add(self, kind, _provenance, body):
            events.append({"k": kind, **body})

    reads = iter([([1, 2], "vector"), None, None, ([3], "vector")])
    graph = ObjectGraph(Log(), lambda e: None, lambda t: "", lambda *a: next(reads), enc_value, itertools.count(1).__next__,
                        None, lambda s: None, lambda k, e: None, lambda *a: None, lambda oid: None, lambda lo, hi: None)
    seen = [graph.heap_container("std::vector<int>", "0x1000", 1, {"f": 1, "l": line}) for line in (3, 4, 5, 6)]
    assert [v["t"] for v in seen] == ["ref", "opaque", "opaque", "ref"], seen
    assert seen[0]["oid"] == seen[3]["oid"]
    assert [e["loc"]["l"] for e in events if e["k"] == "gap"] == [4]
