"""C++ IR v1 adapter: compile with g++/clang++, then trace under GDB/MI."""
from __future__ import annotations

from pathlib import Path

from .c import run_c
from .tools import which

# Laptop MinGW is GCC 6.3: C++14 is the supported baseline. The same
# compiler accepts -std=c++17 experimentally (incomplete) and rejects
# -std=c++2a / C++20. The adapter compiles as C++14 and docs flag that.
CPP_STD = "c++14"


def find_cxx() -> str | None:
    return (
        which("g++", env_var="ALGOVERSE_CXX")
        or which("c++", env_var="ALGOVERSE_CXX")
        or which("clang++")
    )


def run_cpp(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
) -> int:
    cxx = find_cxx()
    return run_c(
        script,
        argv,
        save=save,
        open_browser=open_browser,
        lang="cpp",
        adapter="algoverse-cpp",
        std=CPP_STD,
        compiler=cxx,
        catch_exceptions=True,
    )
