"""Recording a container must not delay the cleanup of what it held."""
from __future__ import annotations

import json
import os
import subprocess
import sys

PROGRAM = """class Noisy:
    def __init__(self, name):
        self.name = name
    def __del__(self):
        print("del", self.name)

class Box:
    pass

def container_dies():
    xs = [[Noisy("nested")], Noisy("inner")]
    xs = None
    print("after container")

def owner_dies():
    box = Box()
    box.item = Noisy("owned")
    box = None
    print("after owner")

def dies_on_return():
    xs = {"k": Noisy("local")}

container_dies()
owner_dies()
dies_on_return()
print("end")
"""


def test_cleanup_happens_when_it_would_untraced(tmp_path):
    script = tmp_path / "d.py"
    script.write_text(PROGRAM, encoding="utf-8")
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": os.pathsep.join(sys.path)}
    plain = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, env=env, timeout=60)
    traced = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "r.avtrace", str(script)],
        capture_output=True, text=True, env=env, cwd=tmp_path, timeout=60, input="")
    assert traced.stdout == plain.stdout
    events = [json.loads(line) for line in (tmp_path / "r.avtrace").read_text(encoding="utf-8").splitlines()]
    gaps = [e for e in events if e["k"] == "gap"]
    # A finaliser released by the recorder runs unrecorded, and the trace says so.
    assert any("__del__" in e.get("detail", "") for e in gaps)
    assert events[-1]["complete"] is False
