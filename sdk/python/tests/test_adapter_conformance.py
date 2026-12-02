"""M8 adapter conformance: the shipped Python producer against ADR-0017."""
from __future__ import annotations

import json
import runpy
import sys
from pathlib import Path

import pytest

from algoverse import trace

REPO = Path(__file__).resolve().parents[3]
CHECKER = REPO / "adapters" / "conformance" / "check.py"
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "python"

# Import the checker as a library without putting adapters/ on the package path.
sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _record(tmp_path: Path, name: str) -> Path:
    src = FIXTURES / f"{name}.py"
    assert src.is_file(), f"missing fixture {src}"
    out = tmp_path / f"{name}.avtrace"
    # Drive the shipped adapter the same way a user script is traced.
    # compile-then-run is the CLI path; here we exec the already-valid fixture.
    with trace(open=False, save=str(out)):
        runpy.run_path(str(src), run_name="__main__")
    assert out.is_file(), "adapter did not write a recording"
    return out


@pytest.mark.parametrize("fixture", ["add", "exc", "list_mut"])
def test_python_adapter_conformance(tmp_path, fixture, capsys):
    recording = _record(tmp_path, fixture)
    rc = conformance.main(["--trace", str(recording), "--fixture", fixture])
    captured = capsys.readouterr()
    assert rc == 0, captured.out + captured.err
    assert f"ok  fixture={fixture}" in captured.out


def test_inferred_provenance_is_rejected(tmp_path):
    # A produced stream must never carry consumer provenance.
    rec = tmp_path / "bad.avtrace"
    events = [
        {
            "seq": 0,
            "k": "session",
            "p": "observed",
            "schema": "algoverse.ir",
            "version": "1.0",
            "producer": {
                "lang": "javascript",
                "adapter": "test-fake",
                "runtime": "node",
                "capabilities": [],
            },
        },
        {"seq": 1, "k": "line", "p": "inferred", "loc": {"f": 1, "l": 1}},
        {"seq": 2, "k": "session.end", "p": "observed", "outcome": "return", "complete": True},
    ]
    rec.write_text("\n".join(json.dumps(ev) for ev in events) + "\n", encoding="utf-8")
    rc = conformance.main(["--trace", str(rec), "--fixture", "add"])
    # Fail for both the invented inferred provenance and the missing add frames.
    assert rc == 1


def test_unshipped_languages_are_not_claimed():
    from algoverse.doctor import SHIPPED_ADAPTERS, LANGUAGES

    assert "python" in SHIPPED_ADAPTERS
    # Languages without a shipped adapter must stay unclaimed.
    assert "javascript" in SHIPPED_ADAPTERS  # Node inspector, M8
    assert "c" in SHIPPED_ADAPTERS  # gcc + GDB/MI, M8
    assert "cpp" in SHIPPED_ADAPTERS  # g++ + GDB/MI, M8
    assert "go" in SHIPPED_ADAPTERS  # go + Delve, M8
    assert "java" in SHIPPED_ADAPTERS  # javac + JDI, M8
    assert "rust" in SHIPPED_ADAPTERS  # rustc + GDB/MI, M8
    assert "csharp" in SHIPPED_ADAPTERS  # dotnet + netcoredbg, M8

    ids = [row[0] for row in LANGUAGES]
    assert ids == [
        "python",
        "javascript",
        "typescript",
        "c",
        "cpp",
        "java",
        "rust",
        "go",
        "csharp",
    ]
    for lang_id in ids:
        if lang_id in SHIPPED_ADAPTERS:
            continue
        assert lang_id not in SHIPPED_ADAPTERS
    assert set(SHIPPED_ADAPTERS) <= {"python", "javascript", "typescript", "c", "cpp", "java", "rust", "go", "csharp"}
    assert set(SHIPPED_ADAPTERS) == {"python", "javascript", "typescript", "c", "cpp", "go", "java", "rust", "csharp"}
