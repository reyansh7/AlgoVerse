"""CLI diagnostics: syntax is reported before any import; categories stay honest."""

from __future__ import annotations

import subprocess
import sys
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _run(*args: str, env: dict | None = None, cwd=None) -> subprocess.CompletedProcess[str]:
    e = {**dict(**{k: v for k, v in __import__("os").environ.items()}), "PYTHONPATH": str(ROOT / "sdk" / "python"), "ALGOVERSE_OPEN": "0"}
    if env:
        e.update(env)
    return subprocess.run(
        [sys.executable, "-m", "algoverse", *args],
        check=False,
        capture_output=True,
        text=True,
        cwd=cwd,
        env=e,
    )


def test_syntax_error_is_reported_before_any_import(tmp_path: Path) -> None:
    marker = tmp_path / "imported.flag"
    side = tmp_path / "side_effect.py"
    side.write_text(f"from pathlib import Path\nPath({str(marker)!r}).write_text('imported')\n", encoding="utf-8")
    broken = tmp_path / "broken.py"
    broken.write_text(
        textwrap.dedent(
            """\
            import side_effect
            def f(
            """
        ),
        encoding="utf-8",
    )
    proc = _run("run", str(broken), cwd=tmp_path)
    assert proc.returncode == 1
    err = proc.stderr
    assert "algoverse: ERROR SyntaxError" in err
    assert "confirmed (observed): syntax error" in err
    assert "was not imported or executed" in err
    assert not marker.exists(), "the syntax-invalid file must not have been imported"


def test_runtime_import_error_is_after_a_successful_compile(tmp_path: Path) -> None:
    script = tmp_path / "missing.py"
    script.write_text("import definitely_no_such_algoverse_module_xyz\n", encoding="utf-8")
    proc = _run("run", str(script), cwd=tmp_path)
    assert proc.returncode == 1
    err = proc.stderr
    assert "SyntaxError" not in err
    assert "confirmed (observed)" in err
    assert "ModuleNotFoundError" in err or "ImportError" in err


def test_runtime_index_error_is_confirmed_and_heuristic_is_inferred(tmp_path: Path) -> None:
    script = tmp_path / "idx.py"
    script.write_text(
        textwrap.dedent(
            """\
            def go():
                xs = [1, 2]
                return xs[5]

            if __name__ == "__main__":
                go()
            """
        ),
        encoding="utf-8",
    )
    proc = _run("run", "--save", str(tmp_path / "run.avtrace"), str(script), cwd=tmp_path)
    assert proc.returncode == 1
    err = proc.stderr
    assert "ERROR IndexError" in err
    assert "confirmed (observed)" in err
    assert "heuristic (" in err
    # The recording carries a confirmed runtime diag, not an inferred producer event.
    text = (tmp_path / "run.avtrace").read_text(encoding="utf-8")
    assert '"k": "diag"' in text or '"k":"diag"' in text
    assert "runtime_error" in text
    assert '"category": "runtime"' in text or '"category":"runtime"' in text


def test_unknown_subcommand_is_not_silent() -> None:
    proc = _run("definitely-not-a-command")
    assert proc.returncode == 2
    err = (proc.stderr or "") + (proc.stdout or "")
    assert "invalid choice" in err or "unknown" in err.lower() or "unrecognized" in err.lower()
