"""ALGOVERSE_REQUIRE_TOOLCHAINS=1 must turn a missing toolchain into a failed run, not a skip."""
from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

# Loaded by path: tests_gate has a conftest.py too, and ``import conftest`` returns whichever
# pytest loaded last.
_SPEC = importlib.util.spec_from_file_location("toolchain_hook", Path(__file__).with_name("conftest.py"))
assert _SPEC is not None and _SPEC.loader is not None
conftest = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(conftest)


def _hide(monkeypatch: pytest.MonkeyPatch, *names: str) -> None:
    for name in names:
        monkeypatch.setattr(conftest, name, lambda: None)


def test_missing_toolchain_aborts_when_required(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_REQUIRE_TOOLCHAINS", "1")
    for present in ("find_cxx", "find_gdb", "find_javac"):  # macOS runners have no gdb
        monkeypatch.setattr(conftest, present, lambda: "found")
    _hide(monkeypatch, "find_node", "find_dotnet")
    with pytest.raises(pytest.UsageError, match=r"required toolchains not found: node, dotnet"):
        conftest.pytest_configure(None)


def test_every_listed_toolchain_is_checked(monkeypatch):
    _hide(monkeypatch, "find_cxx", "find_gdb", "find_javac", "find_node", "find_dotnet")
    assert conftest.missing_toolchains() == ["g++", "gdb", "javac", "node", "dotnet"]


def test_missing_toolchain_is_tolerated_when_not_required(monkeypatch):
    monkeypatch.delenv("ALGOVERSE_REQUIRE_TOOLCHAINS", raising=False)
    _hide(monkeypatch, "find_cxx", "find_node")
    conftest.pytest_configure(None)
