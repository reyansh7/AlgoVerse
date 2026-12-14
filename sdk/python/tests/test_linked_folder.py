"""A script reached through a linked folder (macOS /var, for one) is still the user's code."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.javascript import find_node


def _link(target: Path, link: Path) -> None:
    if sys.platform == "win32":
        import _winapi
        _winapi.CreateJunction(str(target), str(link))  # needs no administrator rights
    else:
        os.symlink(target, link, target_is_directory=True)


@pytest.mark.skipif(not find_node(), reason="needs Node.js")
def test_javascript_through_a_linked_folder_records_its_calls(tmp_path):
    (tmp_path / "real").mkdir()
    (tmp_path / "real" / "main.js").write_text(
        "function add(a, b) {\n  return a + b;\n}\nconsole.log(add(2, 40));\n", encoding="utf-8")
    _link(tmp_path / "real", tmp_path / "linked")
    out = tmp_path / "t.avtrace"
    env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]), ALGOVERSE_OPEN="0")
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(out), str(tmp_path / "linked" / "main.js")],
        capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL, timeout=120, check=False)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == "42\n"
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert [e["fn"]["name"] for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "add"] == ["add"]
