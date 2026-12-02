"""Java IR v1 adapter: real JDI tracing, CLI, conformance."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_java, find_javac

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "java"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_javac() is None or find_java() is None,
    reason="javac or java is not on PATH",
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
def test_java_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.java"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_java_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.java"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def test_java_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.java"
    src.write_text(
        "class Main {\n  public static void main(String[] args) {\n    System.exit(3);\n  }\n}\n",
        encoding="utf-8",
    )
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_java_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.java"
    src.write_text(
        "class Main {\n  public static void main(String[] args) {\n    int x = \"nope\";\n  }\n}\n",
        encoding="utf-8",
    )
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.java" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text
