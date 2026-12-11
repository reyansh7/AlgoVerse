"""ALGOVERSE_REQUIRE_TOOLCHAINS=1 must turn a missing toolchain into a failed run, not a skip."""
from __future__ import annotations

import pytest

import conftest


def _hide(monkeypatch: pytest.MonkeyPatch, *names: str) -> None:
    for name in names:
        monkeypatch.setattr(conftest, name, lambda: None)


def test_missing_toolchain_aborts_when_required(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_REQUIRE_TOOLCHAINS", "1")
    _hide(monkeypatch, "find_node", "find_dotnet")
    with pytest.raises(pytest.UsageError, match=r"required toolchains not found: node, dotnet"):
        conftest.pytest_configure(None)  # type: ignore[arg-type]


def test_every_listed_toolchain_is_checked(monkeypatch):
    _hide(monkeypatch, "find_cxx", "find_gdb", "find_javac", "find_node", "find_dotnet")
    assert conftest.missing_toolchains() == ["g++", "gdb", "javac", "node", "dotnet"]


def test_missing_toolchain_is_tolerated_when_not_required(monkeypatch):
    monkeypatch.delenv("ALGOVERSE_REQUIRE_TOOLCHAINS", raising=False)
    _hide(monkeypatch, "find_cxx", "find_node")
    conftest.pytest_configure(None)  # type: ignore[arg-type]
