"""GDB prints some libstdc++ globals as ``adj[abi:cxx11]``.

Read back as written, the tag is a subscript: an array of lists was recorded as
its first element, under the array's name, beside a gap saying it was missing.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

SOURCE = """\
#include <iostream>
#include <list>
std::list<int> adj[3];
int main() {
    adj[0].push_back(1);
    adj[1].push_back(2);
    adj[1].push_back(3);
    adj[1].pop_back();
    std::cout << adj[1].size() << std::endl;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="g++ and gdb not found")
def test_a_global_array_of_lists_is_recorded_whole(tmp_path: Path) -> None:
    program = tmp_path / "main.cpp"
    program.write_text(SOURCE, encoding="utf-8")
    trace = tmp_path / "run.avtrace"
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(program), "--no-open", "--save", str(trace)],
                   stdin=subprocess.DEVNULL, check=True, capture_output=True, timeout=600,
                   env={**os.environ, "ALGOVERSE_OPEN": "0"})
    events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()]
    contents: dict[int, list] = {}
    for event in events:
        if event["k"] in ("obj.new", "obj.mut") and "snap" in event:
            contents[event["oid"]] = [item.get("v", item.get("oid")) for item in event["snap"].get("items", [])]
    outer = [e["v"]["oid"] for e in events if e["k"] == "var.set" and e.get("name") == "adj"]
    assert outer, "adj was not recorded"
    assert [contents[row] for row in contents[outer[-1]]] == [[1], [2], []]
    assert events[-1]["complete"] is True
