"""A traced C++ program killed by a signal exits the way the untraced program does (POSIX only)."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

pytestmark = pytest.mark.skipif(
    os.name == "nt" or find_cxx() is None or find_gdb() is None,
    reason="POSIX signal exit: needs a POSIX host with g++ and gdb (verified in WSL/Linux, not on Windows)",
)

SRC = """#include <csignal>
#include <cstdio>
int f(int a){ return a*2; }
int main(){ std::printf("before %d\\n", f(4)); std::fflush(stdout); std::raise(SIGSEGV); std::printf("after\\n"); }
"""


def test_segfault_status_and_stdout_match_untraced(tmp_path: Path):
    src = tmp_path / "seg.cpp"
    src.write_text(SRC, encoding="utf-8")
    exe = tmp_path / "seg"
    cxx = find_cxx()
    assert cxx is not None
    subprocess.run([cxx, "-g", "-o", str(exe), str(src)], check=True, capture_output=True)
    native = subprocess.run([str(exe)], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    env = {**os.environ, "ALGOVERSE_OPEN": "0"}
    traced = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(src)],
        capture_output=True, text=True, stdin=subprocess.DEVNULL, env=env, cwd=tmp_path, timeout=300,
    )
    assert native.returncode < 0 and traced.returncode == native.returncode
    assert traced.stdout == native.stdout == "before 8\n"
