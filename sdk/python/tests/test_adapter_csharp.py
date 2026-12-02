"""C# IR v1 adapter: real netcoredbg tracing, CLI, conformance."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.csharp import find_dotnet, find_netcoredbg

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "csharp"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_dotnet() is None or find_netcoredbg() is None,
    reason="dotnet or netcoredbg is not available",
)

sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _env() -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(REPO / "sdk" / "python")
    env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
    env["DOTNET_NOLOGO"] = "1"
    return env


def _run(script: Path, *extra: str, timeout: float = 120) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", *extra, str(script)],
        check=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        cwd=str(script.parent),
        env=_env(),
    )


@pytest.mark.parametrize("fixture", ["add", "exc", "list_mut"])
def test_csharp_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.cs"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_csharp_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.cs"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def test_csharp_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.cs"
    src.write_text("class Program { static int Main() { System.Environment.Exit(3); return 0; } }\n", encoding="utf-8")
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_csharp_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.cs"
    src.write_text("class Program { static void Main() { int x = \n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.cs" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text
