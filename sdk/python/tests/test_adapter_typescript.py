"""TypeScript IR v1 adapter: tsc compile + JS inspector tracing with source maps."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.typescript import find_tsc

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "typescript"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(find_tsc() is None, reason="tsc is not available")

sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _run(script: Path, *extra: str, timeout: float = 45) -> subprocess.CompletedProcess:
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
def test_typescript_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.ts"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    # Locations should map back to the TypeScript source, not only the emit.
    text = rec.read_text(encoding="utf-8")
    assert "typescript" in text
    assert src.name in text or str(src) in text
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0


def test_typescript_stdout(tmp_path):
    proc = _run(FIXTURES / "add.ts", "--save", str(tmp_path / "add.avtrace"))
    assert proc.returncode == 0
    assert "42" in proc.stdout


def test_typescript_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.ts"
    src.write_text("declare const process: { exit(n: number): void };\nprocess.exit(3);\n", encoding="utf-8")
    proc = _run(src, "--save", str(tmp_path / "bye.avtrace"))
    assert proc.returncode == 3


def test_typescript_compile_error_is_confirmed(tmp_path):
    src = tmp_path / "bad.ts"
    src.write_text("function oops(a: number: number) {\n  return a;\n}\n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed)" in err
    assert "bad.ts" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text
