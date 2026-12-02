"""C++ IR v1 adapter: compile with g++/clang++, then trace under GDB/MI."""
from __future__ import annotations

from pathlib import Path

from .c import run_c
from .tools import compatible_compiler

# Laptop MinGW is GCC 6.3: C++14 is the supported baseline. The same
# compiler accepts -std=c++17 experimentally (incomplete) and rejects
# -std=c++2a / C++20. The adapter compiles as C++14 and docs flag that.
CPP_STD = "c++14"  # baseline; run_c() raises it with compiler_std() when the compiler accepts more


def find_cxx() -> str | None:
    return compatible_compiler(("g++", "c++", "clang++"), lang="cpp", env_var="ALGOVERSE_CXX")


def run_cpp(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
    stdin_path: Path | None = None,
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
        stdin_path=stdin_path,
    )
