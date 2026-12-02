"""JavaScript IR v1 adapter: real Node inspector tracing, CLI, conformance."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "javascript"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not on PATH")

sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _run(script: Path, *extra: str, timeout: float = 30) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(REPO / "sdk" / "python")
    return subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", *extra, str(script)],
        check=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        cwd=str(script.parent),
        env=env,
    )


@pytest.mark.parametrize("fixture", ["add", "exc", "list_mut"])
def test_javascript_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.js"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0


def test_javascript_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.js"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0
    assert "42" in proc.stdout


def test_javascript_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.js"
    src.write_text("process.exit(3);\n", encoding="utf-8")
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3


def test_javascript_syntax_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.js"
    src.write_text("function oops(\n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): syntax error" in err
    assert "bad.js" in err
    assert "line" in err.lower()
    # The file must not have been executed (no recording of a completed run).
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text or "complete" not in text
