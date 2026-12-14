"""A language that has not passed the release checks says so when it is traced."""

from __future__ import annotations

import importlib
from pathlib import Path

import pytest

from algoverse import adapters


@pytest.mark.parametrize(
    ("lang", "experimental"),
    [("javascript", True), ("typescript", True), ("c", True), ("rust", True),
     ("go", True), ("csharp", True), ("cpp", False), ("java", False)],
)
def test_experimental_languages_are_labelled(lang, experimental, monkeypatch, capsys, tmp_path: Path) -> None:
    module = importlib.import_module(f"algoverse.adapters.{lang}")
    monkeypatch.setattr(module, f"run_{lang}", lambda *a, **k: 0)
    monkeypatch.setattr(adapters, "spool_piped_stdin", lambda path: path)

    assert adapters.run_language(lang, tmp_path / "p", [], save=None, open_browser=False) == 0

    err = capsys.readouterr().err
    notice = f"algoverse: {lang} tracing is experimental"
    assert (notice in err) is experimental
    assert all(line.startswith("algoverse:") for line in err.splitlines())
