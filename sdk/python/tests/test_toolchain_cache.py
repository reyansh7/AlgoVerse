"""The compiler choice is remembered between runs until a tool or PATH changes."""
from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

import pytest

from algoverse.adapters import tools


@pytest.fixture
def fake(tmp_path, monkeypatch):
    """One compiler and one debugger on disk, with the slow probe counted."""
    monkeypatch.setenv("ALGOVERSE_CACHE", str(tmp_path / "cache"))
    monkeypatch.setattr(tools, "_TOOLCHAIN", {})
    monkeypatch.setattr(tools, "_pinned", lambda *_: None)
    paths = {name: tmp_path / name for name in ("g++", "gdb")}
    for path in paths.values():
        path.write_text("tool", encoding="utf-8")
    monkeypatch.setattr(tools, "which_all",
                        lambda name, **_: [(str(paths[name]), "PATH")] if name in paths else [])
    monkeypatch.setattr(tools, "_rank_compilers", lambda *_: [str(paths["g++"])])
    probes: list[str] = []

    def probe(compiler, lang):
        probes.append(compiler)
        return "exe", tempfile.mkdtemp(dir=tmp_path)

    monkeypatch.setattr(tools, "_kept_probe", probe)
    monkeypatch.setattr(tools, "gdb_can_start", lambda *_: True)
    return paths, probes


def _choose() -> str | None:
    tools._TOOLCHAIN.clear()  # as in a new process
    return tools.compatible_compiler(("g++",), lang="cpp")


def test_a_later_run_does_not_probe_again(fake):
    paths, probes = fake
    assert _choose() == _choose() == str(paths["g++"])
    assert len(probes) == 1


@pytest.mark.parametrize("tool", ["g++", "gdb"])
def test_a_changed_tool_is_probed_again(fake, tool):
    paths, probes = fake
    _choose()
    os.utime(paths[tool], ns=(1, 1))
    _choose()
    assert len(probes) == 2


def test_a_changed_path_variable_is_probed_again(fake, monkeypatch):
    _, probes = fake
    _choose()
    monkeypatch.setenv("PATH", os.environ["PATH"] + os.pathsep + str(Path("elsewhere")))
    _choose()
    assert len(probes) == 2


def test_a_damaged_cache_file_is_ignored(fake, tmp_path):
    paths, probes = fake
    _choose()
    for stored in (tmp_path / "cache").rglob("toolchain-*"):
        stored.write_text("{not json", encoding="utf-8")
    assert _choose() == str(paths["g++"])
    assert len(probes) == 2


def test_the_launch_check_accepts_a_working_compiler_and_debugger():
    """Windows GDB rejects ``startup-with-shell``, which used to abort the whole check."""
    from algoverse.adapters.c import find_gdb
    from algoverse.adapters.cpp import find_cxx

    compiler, debugger = find_cxx(), find_gdb()
    if not compiler or not debugger:
        pytest.skip("needs a C++ compiler and gdb")
    probe = tools._kept_probe(compiler, "cpp")
    assert probe is not None
    exe, directory = probe
    try:
        assert tools.gdb_can_start(debugger, exe)
    finally:
        shutil.rmtree(directory, ignore_errors=True)
