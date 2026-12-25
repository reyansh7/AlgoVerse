"""The commands an installed package puts on PATH must import; ``python -m`` working does not show it."""
from __future__ import annotations

import importlib
import tomllib
from pathlib import Path

import pytest

SCRIPTS = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text(encoding="utf-8"))["project"]["scripts"]


@pytest.mark.parametrize("target", sorted(SCRIPTS.values()))
def test_the_target_of_a_console_script_can_be_imported(target):
    module, _, name = target.partition(":")
    assert callable(getattr(importlib.import_module(module), name))
