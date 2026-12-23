"""What the CLI says after a run matches how the run ended, and a failed --save is an error."""
from __future__ import annotations

import gzip
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters import c as c_adapter

SDK = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("outcome, rc, said", [
    ("return", 0, "Execution completed."),
    ("return", 3, "Program exited with status 3."),
    ("exception", 136, "Program failed (exit status 136)."),
    ("timeout", 124, "Program stopped by the run timeout."),
    ("tracer_error", 1, "Run ended; the recording does not cover all of it."),
])
@pytest.mark.parametrize("name", ["run.avtrace", "run.avtrace.gz"])
def test_the_banner_follows_the_recording(tmp_path, outcome, rc, said, name):
    lines = [json.dumps({"seq": i, "k": "line", "pad": "x" * 500}) for i in range(400)]
    lines.append(json.dumps({"seq": 400, "k": "session.end", "outcome": outcome, "exit_code": rc}))
    data = ("\n".join(lines) + "\n").encode("utf-8")
    out = tmp_path / name
    out.write_bytes(gzip.compress(data) if name.endswith(".gz") else data)
    assert c_adapter._how_it_ended(out, rc) == said


@pytest.mark.parametrize("content", [b"", b"not json\n", b'{"k":"line"}\n', None])
def test_an_unreadable_recording_is_not_called_complete(tmp_path, content):
    out = tmp_path / "run.avtrace"
    if content is not None:
        out.write_bytes(content)
    assert "completed" not in c_adapter._how_it_ended(out, 0)


def _cli(tmp_path, *args):
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "NO_COLOR": "1"}
    return subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", *args], cwd=tmp_path, env=env,
                          capture_output=True, text=True, timeout=300, stdin=subprocess.DEVNULL)


def test_a_save_that_fails_fails_the_run(tmp_path):
    (tmp_path / "a.py").write_text("print(1)\n", encoding="utf-8")
    (tmp_path / "taken.avtrace").mkdir()
    done = _cli(tmp_path, "--save", "taken.avtrace", "a.py")
    assert done.returncode != 0 and "could not save trace" in done.stderr


@pytest.mark.skipif(not (c_adapter.find_cc() and c_adapter.find_gdb()), reason="needs a C++ compiler and gdb")
def test_native_save_failure_and_failed_exit_are_reported(tmp_path):
    (tmp_path / "a.cpp").write_text('#include <cstdio>\nint main(){ puts("1"); return 3; }\n', encoding="utf-8")
    (tmp_path / "taken.avtrace").mkdir()
    failed = _cli(tmp_path, "--save", "taken.avtrace", "a.cpp")
    assert failed.returncode != 0 and "could not save trace" in failed.stderr
    assert "Traceback" not in failed.stderr
    done = _cli(tmp_path, "--save", "ok.avtrace", "a.cpp")
    assert done.returncode == 3
    assert "Program exited with status 3." in done.stderr and "Execution completed." not in done.stderr
