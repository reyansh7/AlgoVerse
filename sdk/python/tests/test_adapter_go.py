"""Go IR v1 adapter: real Delve tracing, CLI, conformance."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.go import find_dlv, find_go

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "go"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_go() is None or find_dlv() is None,
    reason="go or dlv is not on PATH (set ALGOVERSE_TOOLCHAIN_DIR for user-level dlv)",
)

sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _run(script: Path, *extra: str, timeout: float = 60) -> subprocess.CompletedProcess:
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
def test_go_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.go"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_go_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.go"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def test_go_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.go"
    src.write_text("package main\n\nimport \"os\"\n\nfunc main() {\n\tos.Exit(3)\n}\n", encoding="utf-8")
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_go_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.go"
    src.write_text("package main\n\nfunc main() {\n\tvar x int = \"nope\"\n}\n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.go" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text
