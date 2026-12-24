"""GDB is started with no argument that holds a space.

MSYS2's gdb.exe is a launcher that passes its arguments on unquoted, so
``-iex "set auto-load off"`` reached GDB as three arguments and no program loaded.
"""
from __future__ import annotations

import shutil
import subprocess

import pytest

from algoverse.adapters import gdbmi, tools
from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


@pytest.fixture
def program(tmp_path):
    folder = tmp_path / "a folder é"
    folder.mkdir()
    source = tmp_path / "main.cpp"
    source.write_text("int main() { return 0; }\n", encoding="utf-8")
    built = tmp_path / "main.exe"
    cxx = find_cxx()
    assert cxx is not None
    subprocess.run([cxx, "-g", "-O0", str(source), "-o", str(built)], check=True)
    return shutil.move(str(built), str(folder / "main.exe"))


@needs_cxx
def test_no_argument_holds_a_space_and_the_program_loads(program, monkeypatch):
    from pathlib import Path

    seen: list[list[str]] = []
    real = gdbmi.spawn

    def spy(argv, **kwargs):
        seen.append(list(argv[1:]))
        return real(argv, **kwargs)

    monkeypatch.setattr(gdbmi, "spawn", spy)
    gdb = find_gdb()
    assert gdb is not None
    session = gdbmi.GdbSession(gdb=gdb, binary=Path(program))
    session.start()
    try:
        assert gdbmi.last_error(session.cmd("-break-insert main")) is None
        shown = "".join(str(r.get("text") or "") for r in session.cli("show auto-load"))
    finally:
        session.close()
    assert not [a for argv in seen for a in argv if " " in a]
    assert shown.count(" is off") >= 1 and "is on" not in shown


@needs_cxx
def test_the_launch_probe_passes_no_argument_with_a_space(program, monkeypatch):
    seen: list[list[str]] = []
    real = subprocess.run

    def spy(argv, *args, **kwargs):
        seen.append(list(argv[1:]))
        return real(argv, *args, **kwargs)

    monkeypatch.setattr(subprocess, "run", spy)
    gdb = find_gdb()
    assert gdb is not None
    assert tools.gdb_can_start(gdb, program) is True
    assert not [a for argv in seen for a in argv if " " in a]
