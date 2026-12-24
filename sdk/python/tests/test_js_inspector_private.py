"""Node's debugger has no password: the address that opens it must not be there for the asking."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ENV = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(Path(__file__).resolve().parents[1])}
needs_node = pytest.mark.skipif(not shutil.which("node"), reason="needs node")

ASKS_FOR_IT = """const url = `http://127.0.0.1:${process.debugPort}/json/list`;
fetch(url).then((reply) => reply.text()).then(
  (body) => console.log(body.includes("webSocketDebuggerUrl") ? "published" : "kept"),
  () => console.log("kept"));
"""


@needs_node
def test_the_inspector_does_not_hand_out_its_address_over_http(tmp_path):
    (tmp_path / "main.js").write_text(ASKS_FOR_IT, encoding="utf-8")
    run = [sys.executable, "-m", "algoverse", "run", str(tmp_path / "main.js"), "--no-open",
           "--save", str(tmp_path / "t.avtrace")]
    done = subprocess.run(run, stdin=subprocess.DEVNULL, capture_output=True, timeout=120, env=ENV, cwd=tmp_path)
    assert done.returncode == 0, done.stderr
    assert done.stdout.split() == [b"kept"]
    assert b"ws://" not in done.stderr
