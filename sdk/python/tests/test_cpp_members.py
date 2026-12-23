"""What the members of an object are recorded as: arrays of pointers are lists of
their own (L-19), and the C library's structures are not opened (L-28)."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")

PROGRAM = """#include <cstdio>
struct Node {
    Node* ch[2];
    int count;
};
int main() {
    Node* root = new Node();
    Node* leaf = new Node();
    root->ch[1] = leaf;
    leaf->count = 5;
    FILE* out = stdout;
    std::fprintf(out, "%d\\n", root->ch[1]->count);
    return 0;
}
"""


@pytest.fixture(scope="module")
def events(tmp_path_factory):
    tmp_path = tmp_path_factory.mktemp("members")
    (tmp_path / "t.cpp").write_text(PROGRAM)
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0, run.stderr[-800:]
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


@needs_cxx
def test_an_array_of_pointers_member_is_a_list_object(events):
    lists = {e["oid"]: e["snap"]["items"] for e in events if e["k"] == "obj.new" and e["snap"]["kind"] == "list"}
    lists.update({e["oid"]: e["snap"]["items"] for e in events if e["k"] == "obj.mut" and e["op"] == "replace"})
    children = [e for e in events if e["k"] == "obj.mut" and e["op"] == "attr.set" and e["path"][0]["v"] == "ch"]
    assert children and all(e["v"]["t"] == "ref" and e["v"]["oid"] in lists for e in children), children
    nodes = {e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Node"}
    linked = [item for items in lists.values() for item in items if item["t"] == "ref"]
    assert len(linked) == 1 and linked[0]["oid"] in nodes


@needs_cxx
def test_a_file_stream_is_not_opened(events):
    assert not [e for e in events if e["k"] == "gap"], [e["detail"] for e in events if e["k"] == "gap"]
    assert not [e for e in events if e["k"] == "obj.new" and e["type"]["name"] in {"FILE", "_iobuf", "_IO_FILE"}]
    assert events[-1]["complete"] is True
