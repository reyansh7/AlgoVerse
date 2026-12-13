"""GCC is preferred for GDB tracing even when a Clang reports a larger version number."""
from __future__ import annotations

import subprocess

from algoverse.adapters import tools

VERSIONS = {
    "/usr/bin/g++": "g++ (Ubuntu 15.2.0-4ubuntu4) 15.2.0",
    "/opt/gcc-old/g++": "g++ (GCC) 9.4.0",
    "/usr/bin/clang++": "Ubuntu clang version 21.1.8 (6ubuntu1)",
}


def test_gcc_ranks_ahead_of_a_higher_numbered_clang(monkeypatch):
    hits = {"g++": ["/opt/gcc-old/g++", "/usr/bin/g++"], "clang++": ["/usr/bin/clang++"]}
    monkeypatch.setattr(tools, "which_all", lambda name, **_: [(p, "PATH") for p in hits.get(name, [])])
    monkeypatch.setattr(subprocess, "run",
                        lambda argv, **_: subprocess.CompletedProcess(argv, 0, VERSIONS[argv[0]] + "\n", ""))
    monkeypatch.delenv("ALGOVERSE_CXX", raising=False)
    monkeypatch.setattr(tools, "_pinned", lambda *_: None)
    assert tools._rank_compilers(("g++", "clang++"), "ALGOVERSE_CXX") == [
        "/usr/bin/g++", "/opt/gcc-old/g++", "/usr/bin/clang++"]
