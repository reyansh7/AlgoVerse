"""A language that has not passed the release checks says so to a person at a terminal.

Captured stderr stays exactly what the program wrote.
"""

from __future__ import annotations

import importlib
import sys
from pathlib import Path

import pytest

from algoverse import adapters


@pytest.mark.parametrize("terminal", [True, False])
@pytest.mark.parametrize(
    ("lang", "experimental"),
    [("javascript", True), ("typescript", True), ("c", True), ("rust", True),
     ("go", True), ("csharp", True), ("cpp", False), ("java", False)],
)
def test_experimental_languages_are_labelled(lang, experimental, terminal, monkeypatch, capsys, tmp_path: Path) -> None:
    module = importlib.import_module(f"algoverse.adapters.{lang}")
    monkeypatch.setattr(module, f"run_{lang}", lambda *a, **k: 0)
    monkeypatch.setattr(adapters, "spool_piped_stdin", lambda path: path)

    monkeypatch.setattr(sys.stderr, "isatty", lambda: terminal)

    assert adapters.run_language(lang, tmp_path / "p", [], save=None, open_browser=False) == 0

    err = capsys.readouterr().err
    notice = f"algoverse: {lang} tracing is experimental"
    assert (notice in err) is (experimental and terminal)
    assert all(line.startswith("algoverse:") for line in err.splitlines())
