"""A program written on one line is recorded step by step, not as one step (the first stop included)."""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_java, find_javac
from test_trace_fidelity import ENV

needs_java = pytest.mark.skipif(not (find_java() and find_javac()), reason="needs a JDK")

BFS = (
    "import java.util.*;\npublic class Main {\npublic static void main(String[] args){int n=5;"
    "int[][] e={{0,1},{0,2},{1,3},{2,4}};List<List<Integer>> g=new ArrayList<>();"
    "for(int i=0;i<n;i++)g.add(new ArrayList<>());for(int[] x:e){g.get(x[0]).add(x[1]);g.get(x[1]).add(x[0]);}"
    "int[] dist=new int[n];Arrays.fill(dist,-1);dist[0]=0;ArrayDeque<Integer> q=new ArrayDeque<>();q.add(0);"
    "while(!q.isEmpty()){int u=q.poll();for(int v:g.get(u)){if(dist[v]<0){dist[v]=dist[u]+1;q.add(v);}}}"
    "System.out.println(Arrays.toString(dist));}\n}\n"
)


def _values_of(events, name):
    """Every state the array held in ``name`` was recorded in."""
    oid = next(e["v"]["oid"] for e in events if e["k"] == "var.set" and e["name"] == name)
    items, states = [], []
    for e in events:
        if e.get("oid") != oid:
            continue
        if e["k"] == "obj.new" or e.get("op") == "replace":
            items = [v.get("v") for v in e["snap"]["items"]]
        elif e["k"] == "obj.mut" and e["op"] == "set":
            items[e["path"][0]] = e["v"].get("v")
        states.append(list(items))
    return states


@needs_java
def test_a_one_line_program_records_each_change_it_makes(tmp_path):
    (tmp_path / "Main.java").write_text(BFS, encoding="utf-8")
    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(tmp_path / "Main.java"), "--no-open",
         "--save", str(tmp_path / "t.avtrace")],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=250, env=ENV)
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip() == b"[0, 1, 1, 2, 2]"
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    states = _values_of(events, "dist")
    assert states[-1] == [0, 1, 1, 2, 2], states
    # The distances appear one at a time, in the order the search finds them.
    assert [0, 1, -1, -1, -1] in states and [0, 1, 1, 2, -1] in states, states
