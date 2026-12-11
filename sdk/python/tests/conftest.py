"""CI sets ALGOVERSE_REQUIRE_TOOLCHAINS so a missing compiler fails the run.

Without it the C++ and Java tests skip, and a green job proves nothing about them.
"""
from __future__ import annotations

import os

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.csharp import find_dotnet
from algoverse.adapters.java import find_javac
from algoverse.adapters.javascript import find_node


def missing_toolchains() -> list[str]:
    finders = (("g++", find_cxx), ("gdb", find_gdb), ("javac", find_javac), ("node", find_node), ("dotnet", find_dotnet))
    return [name for name, find in finders if not find()]


def pytest_configure(config: pytest.Config) -> None:
    if os.environ.get("ALGOVERSE_REQUIRE_TOOLCHAINS") != "1":
        return
    missing = missing_toolchains()
    if missing:
        raise pytest.UsageError(f"required toolchains not found: {', '.join(missing)}")
