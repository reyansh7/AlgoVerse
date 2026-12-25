"""C IR v1 adapter: real GDB/MI tracing, CLI, conformance."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import compile_c, find_cc, find_gdb

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "c"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_cc() is None or find_gdb() is None,
    reason="gcc/cc or gdb is not on PATH",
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
def test_c_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.c"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_c_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.c"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def test_c_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.c"
    src.write_text("int main(void) { return 3; }\n", encoding="utf-8")
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_c_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.c"
    src.write_text("int main(void) {\n  return\n}\n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.c" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text


@pytest.mark.parametrize("name", ["@main.c", "-main.c"])
def test_a_file_name_the_compiler_could_take_for_an_option_is_compiled(tmp_path, monkeypatch, name):
    """``@file`` names a file of options to GCC, and ``-…`` an option."""
    monkeypatch.chdir(tmp_path)
    Path(name).write_text("int main(void) { return 0; }\n", encoding="utf-8")
    Path("main.c").write_text("-fsyntax-only\n", encoding="utf-8")  # what ``@main.c`` would read
    out = tmp_path / "out"
    out.mkdir()
    cc = find_cc()
    assert cc
    exe, errors, _ = compile_c(cc, Path(name), out, cached=False)
    assert exe is not None, errors
