"""A line with a ``new`` that did not run has not made a new object."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")

PROGRAM = """#include <iostream>
#include <map>
struct Node { int hits = 0; };
int main() {
    std::map<int, Node*> roots;
    Node* spare = nullptr;
    int keys[] = {1, 2, 1, 1};
    for (int d : keys) {
        if (!roots.count(d)) roots[d] = new Node();
        if (!spare) spare = new Node();
        roots[d]->hits += 1;
        spare->hits += 1;
    }
    delete spare; spare = new Node();
    spare->hits = 9;
    std::cout << roots[1]->hits << spare->hits << std::endl;
}
"""


@needs_cxx
def test_an_object_keeps_its_identity_across_an_allocation_that_is_skipped(tmp_path):
    (tmp_path / "t.cpp").write_text(PROGRAM, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"39"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert not [e["detail"] for e in events if e["k"] == "gap" and "allocation" in e["detail"]]
    nodes = [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Node"]
    hits = {oid: [e["v"]["v"] for e in events
                  if e["k"] == "obj.mut" and e["oid"] == oid and e["path"][0].get("v") == "hits"] for oid in nodes}
    # The node under 1, the node under 2, the spare, and the one allocated after the spare was freed.
    assert len(nodes) == 4, hits
    assert sorted(seen[-1] for seen in hits.values()) == [1, 3, 4, 9]


REUSED = """#include <iostream>
#include <memory>
struct Node { int hits = 0; };
int main() {
    std::unique_ptr<Node> owner(new Node());
    Node* p = owner.get();
    p->hits = 5;
    p = nullptr;
    owner.reset();
    if (!p) p = new Node();
    p->hits = 2;
    std::cout << p->hits << std::endl;
}
"""


@needs_cxx
def test_a_node_made_where_an_unseen_release_left_room_is_a_new_one(tmp_path):
    (tmp_path / "t.cpp").write_text(REUSED, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"2"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    made = [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Node"]
    said = [e["detail"] for e in events if e["k"] == "gap"]
    assert len(made) == 2 or any("another object" in s or "identit" in s for s in said), (made, said)


INSIDE = """#include <iostream>
#include <memory>
struct Mark { int seen; };
struct Node {
    int hits;
    Mark mark;
    Node() {
        hits = 0;
        mark.seen = 0;
    }
};
int main() {
    std::unique_ptr<Node> owner(new Node());
    Mark* inner = &owner->mark;
    inner->seen = 5;
    inner = nullptr;
    owner.reset();
    Node* p = new Node();
    Mark* again = &p->mark;
    std::cout << again->seen << std::endl;
}
"""


@needs_cxx
def test_what_was_inside_an_earlier_occupant_is_not_the_new_object(tmp_path):
    (tmp_path / "t.cpp").write_text(INSIDE, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"0"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    marks = [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Mark"]
    assert len(marks) == 2 or not events[-1]["complete"], f"two nodes held a mark each, recorded {marks}"
