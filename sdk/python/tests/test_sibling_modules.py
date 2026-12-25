"""A module beside the script is imported exactly as ``python script.py`` imports it."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

import pytest

from algoverse.runtime import hub

SDK = Path(__file__).resolve().parents[1]

PROGRAM = """
import {name}
print(getattr({name}, "MARKER", "standard"))
"""


def _both(tmp_path: Path, script: Path, flags: list[str], *, cwd: Path):
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "NO_COLOR": "1"}
    common: dict[str, Any] = dict(cwd=cwd, env=env, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    native = subprocess.run([sys.executable, *flags, str(script)], **common)
    saved = tmp_path / "run.avtrace"
    traced = subprocess.run([sys.executable, *flags, "-m", "algoverse", "run", "--no-open", "--save", str(saved),
                             str(script)], **common)
    assert (traced.returncode, traced.stdout) == (native.returncode, native.stdout), traced.stderr
    end = json.loads(saved.read_text(encoding="utf-8").splitlines()[-1])
    assert end["k"] == "session.end" and end["complete"] is True, end
    return native.stdout


# -S keeps site-packages hooks, which differ between machines, from loading modules up front.
@pytest.mark.parametrize("flags", [[], ["-S"]], ids=["site", "no-site"])
@pytest.mark.parametrize("name", ["types", "json", "queue", "heapq", "inspect", "uuid", "os", "linecache"])
def test_a_sibling_named_like_a_standard_module(tmp_path, name, flags):
    program = tmp_path / "program"
    program.mkdir()
    (program / f"{name}.py").write_text(f'MARKER = "sibling {name}"\n', encoding="utf-8")
    (program / "main.py").write_text(PROGRAM.format(name=name), encoding="utf-8")
    _both(tmp_path, program / "main.py", flags, cwd=tmp_path)


@pytest.mark.parametrize("name", ["linecache", "tokenize"])
def test_a_sibling_the_recorder_might_read_source_with_does_not_stop_it(tmp_path, name):
    program = tmp_path / "program"
    program.mkdir()
    (program / f"{name}.py").write_text('MARKER = "sibling"\n', encoding="utf-8")
    (program / "main.py").write_text(PROGRAM.format(name=name) + "for i in range(3): pass\n", encoding="utf-8")
    assert _both(tmp_path, program / "main.py", ["-S"], cwd=tmp_path) == "sibling\n"


def test_the_sibling_is_the_one_imported_when_the_interpreter_has_not_loaded_it(tmp_path):
    program = tmp_path / "program"
    program.mkdir()
    (program / "types.py").write_text('MARKER = "sibling types"\n', encoding="utf-8")
    (program / "main.py").write_text(PROGRAM.format(name="types"), encoding="utf-8")
    assert _both(tmp_path, program / "main.py", ["-S"], cwd=tmp_path) == "sibling types\n"


@pytest.mark.parametrize("name", ["datetime", "json", "uuid", "argparse"])
def test_run_from_inside_the_scripts_folder(tmp_path, name):
    program = tmp_path / "program"
    program.mkdir()
    (program / f"{name}.py").write_text('MARKER = "sibling"\nraise_if_used = 1\n', encoding="utf-8")
    (program / "main.py").write_text("print(sum(range(5)))\n", encoding="utf-8")
    assert _both(tmp_path, program / "main.py", [], cwd=program) == "10\n"


def test_a_module_only_in_the_current_folder_is_not_offered_to_the_script(tmp_path):
    program = tmp_path / "program"
    program.mkdir()
    (tmp_path / "only_here.py").write_text("VALUE = 1\n", encoding="utf-8")
    (program / "main.py").write_text(
        "try:\n    import only_here\nexcept ImportError:\n    print('not importable')\n", encoding="utf-8")
    assert _both(tmp_path, program / "main.py", [], cwd=tmp_path) == "not importable\n"


# The live link sends from a thread while the sibling stands in for the recorder's copy.
@pytest.mark.parametrize("name, flags", [("json", []), ("json", ["-S"]), ("types", ["-S"]), ("queue", ["-S"]),
                                         ("string", ["-S"]), ("socket", ["-S"])])
def test_live_delivery_keeps_its_own_modules_beside_a_sibling(tmp_path, name, flags):
    program = tmp_path / "program"
    program.mkdir()
    (program / f"{name}.py").write_text(f'MARKER = "sibling {name}"\n', encoding="utf-8")
    (program / "main.py").write_text(PROGRAM.format(name=name) + """
import time
total = 0
for i in range(300):
    total += i
    time.sleep(0.01)
print(total)
""", encoding="utf-8")
    home = tmp_path / "home"
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_HOME": str(home), "ALGOVERSE_OPEN": "1",
           "NO_COLOR": "1"}
    env.pop("ALGOVERSE_QUIET", None)
    common = dict(cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    native = subprocess.run([sys.executable, *flags, str(program / "main.py")], **common)
    launcher = ("import sys, webbrowser\n"
                "webbrowser.open = lambda *a, **k: True\n"
                "from algoverse.cli import main\n"
                "raise SystemExit(main(['run', sys.argv[1]]))\n")
    # A hub of this test's own, stopped when the run ends.
    server = hub.serve(home=home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        traced = subprocess.run([sys.executable, *flags, "-c", launcher, str(program / "main.py")], **common)
    finally:
        server.stop()
        server.server_close()
    assert (traced.returncode, traced.stdout) == (native.returncode, native.stdout), traced.stderr
    assert "unavailable" not in traced.stderr and "did not finish" not in traced.stderr, traced.stderr
    (sent,) = (home / "sessions").glob("*.avtrace")
    end = json.loads(sent.read_text(encoding="utf-8").splitlines()[-1])
    assert end["k"] == "session.end" and end["complete"] is True, (end, traced.stderr)
