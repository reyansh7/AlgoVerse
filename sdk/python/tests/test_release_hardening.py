"""Regression tests for the findings of the release security review."""

from __future__ import annotations

import ctypes
import io
import os
import subprocess
import sys
import tempfile
import webbrowser
from pathlib import Path

import pytest

from algoverse import cli
from algoverse.adapters import gdbmi, processes
from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

ARGUMENTS = ["$HOME", "$(echo expanded)", "`echo expanded`", "a b", "it's", "*", "x;y", "", "a<b", "c|d&e", "%PATH%", "C:\\dir\\", "end b\\"]
if os.name != "nt":
    ARGUMENTS += ['say "hi"', '{"a":1}']
ECHO_ARGS = (
    "#include <iostream>\n#include <string>\n"
    "int main(int c, char** v){ std::string line; std::getline(std::cin, line);\n"
    " std::cout << line << '\\n'; for (int i = 1; i < c; i++) std::cout << '[' << v[i] << \"]\\n\"; return 0; }\n"
)


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")
def test_arguments_reach_the_program_unchanged_when_stdin_is_a_file(tmp_path: Path) -> None:
    source = tmp_path / "args.cpp"
    source.write_text(ECHO_ARGS, encoding="utf-8")
    feed = tmp_path / "in.txt"
    feed.write_text("fed\n", encoding="utf-8")

    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--input", str(feed), str(source), "--", *ARGUMENTS],
        capture_output=True, text=True, timeout=300, check=False, env={**os.environ, "ALGOVERSE_OPEN": "0"},
    )

    assert done.returncode == 0, done.stderr
    assert done.stdout.splitlines() == ["fed", *(f"[{a}]" for a in ARGUMENTS)], done.stderr


@pytest.mark.skipif(os.name == "nt", reason="Windows uses a job object")
def test_the_tree_is_killed_where_ps_is_missing(monkeypatch) -> None:
    child = "import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)']); print(p.pid, flush=True); time.sleep(60)"
    proc = subprocess.Popen([sys.executable, "-c", child], stdout=subprocess.PIPE, text=True)
    assert proc.stdout is not None
    grandchild = int(proc.stdout.readline())

    def no_ps(*args, **kwargs):
        raise FileNotFoundError("ps")

    monkeypatch.setattr(processes.subprocess, "run", no_ps)
    try:
        if Path("/proc/self/stat").exists():
            assert grandchild in processes._descendants(proc.pid)
        processes.kill_tree(proc)
        assert proc.wait(timeout=10) != 0
    finally:
        proc.kill()
        processes._kill([grandchild])


@pytest.mark.skipif(os.name != "nt", reason="Windows named pipe")
def test_the_console_pipe_is_private_to_its_owner() -> None:
    bridge = gdbmi._WindowsConsoleBridge()
    assert bridge._handle is not None
    if sys.platform != "win32":  # an if, not an assert: mypy narrows on this form inside a function
        raise AssertionError("Windows only: skipped elsewhere")
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    descriptor, text = ctypes.c_void_p(), ctypes.c_wchar_p()
    advapi.GetSecurityInfo.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, *[ctypes.c_void_p] * 4, ctypes.POINTER(ctypes.c_void_p)]
    advapi.ConvertSecurityDescriptorToStringSecurityDescriptorW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.POINTER(ctypes.c_wchar_p), ctypes.c_void_p]
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    try:
        assert advapi.GetSecurityInfo(bridge._handle, 6, 4, None, None, None, None, ctypes.byref(descriptor)) == 0
        assert advapi.ConvertSecurityDescriptorToStringSecurityDescriptorW(descriptor, 1, 4, ctypes.byref(text), None)
        dacl = text.value or ""
        assert ";;;WD)" not in dacl and ";;;AN)" not in dacl, dacl  # not Everyone, not Anonymous
        with open(bridge.name, "r+b", buffering=0):  # GDB, running as this user, can still open it
            pass
    finally:
        kernel.CloseHandle(bridge._handle)


def test_serve_open_hands_the_browser_a_launch_code(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("ALGOVERSE_HOME", str(tmp_path))
    opened: list[str] = []

    def open_url(url: str, new: int = 0) -> bool:
        opened.append(url)
        return True

    monkeypatch.setattr(webbrowser, "open", open_url)

    assert cli.cmd_serve(port=0, idle=2.0, open_browser=True) == 0

    assert opened and "code=" in opened[0] and "token=" not in opened[0]


def test_the_bom_free_copy_of_the_input_is_removed(monkeypatch, tmp_path: Path) -> None:
    feed = tmp_path / "in.txt"
    feed.write_bytes(b"\xef\xbb\xbf1\n")
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    monkeypatch.setattr(cli, "cmd_run", lambda *a, **k: 0)

    assert cli.main(["run", "--no-open", "--input", str(feed), str(tmp_path / "p.py")]) == 0
    assert list(scratch.iterdir()) == []


def test_the_legacy_viewer_refuses_a_public_address() -> None:
    from algoverse.viewer.service import serve_forever

    with pytest.raises(ValueError, match="loopback"):
        serve_forever(host="0.0.0.0", port=0)


@pytest.mark.skipif(os.name != "nt", reason="Windows GDB cannot write a double quote next to a redirection")
def test_a_double_quote_is_refused_rather_than_changed() -> None:
    with pytest.raises(ValueError, match="double quote"):
        gdbmi._run_arguments(['say "hi"'])

DEBUGGER_LOOKALIKES = (
    "#include <cstdio>\n#include <iostream>\nint main() {\n"
    '  const char* lines[] = {"=thread-exited,x", "=== result ===", "*** stars ***", "*stopped", "^done", "~\\"q\\"",\n'
    '    "&log", "@at", "(gdb)", "(gdb) ", "1^done", "+plus", "", "  indented", "tab\\there", "back\\\\slash"};\n'
    "  for (const char* line : lines) std::cout << line << std::endl;\n"
    '  std::printf("\\xff\\xfe no newline");\n  return 0;\n}\n'
)


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")
@pytest.mark.parametrize("fed", [b"", b"x\n"], ids=["null-input", "piped-input"])
def test_output_that_looks_like_debugger_messages_is_the_programs(tmp_path: Path, fed: bytes) -> None:
    source = tmp_path / "look.cpp"
    source.write_text(DEBUGGER_LOOKALIKES, encoding="utf-8")
    expected = [b"=thread-exited,x", b"=== result ===", b"*** stars ***", b"*stopped", b"^done", b'~"q"', b"&log",
                b"@at", b"(gdb)", b"(gdb) ", b"1^done", b"+plus", b"", b"  indented", b"tab\there", b"back\\slash",
                b"\xff\xfe no newline"]

    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", str(source)], input=fed,
        capture_output=True, timeout=300, check=False, cwd=tmp_path, env={**os.environ, "ALGOVERSE_OPEN": "0"},
    )

    assert done.returncode == 0, done.stderr
    assert done.stdout.replace(b"\r\n", b"\n").split(b"\n") == expected


@pytest.mark.skipif(os.name != "nt" or not (find_cxx() and find_gdb()), reason="Windows GDB argument limit")
def test_a_refused_argument_is_reported_without_a_crash(tmp_path: Path) -> None:
    source = tmp_path / "a.cpp"
    source.write_text("int main() { return 0; }\n", encoding="utf-8")

    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", str(source), 'say "hi"'],
        input=b"x\n", capture_output=True, timeout=300, check=False, cwd=tmp_path,
        env={**os.environ, "ALGOVERSE_OPEN": "0"},
    )

    assert done.returncode != 0
    assert b"double quote" in done.stderr and b"Traceback" not in done.stderr, done.stderr
    saved = tmp_path / "t.avtrace"
    assert not saved.exists() or '"complete":true' not in saved.read_text(encoding="utf-8").replace(" ", "")


def test_expected_output_survives_a_character_split_between_two_writes() -> None:
    from algoverse.cli import _Tee

    tee = _Tee(io.TextIOWrapper(io.BytesIO(), encoding="utf-8"))
    assert tee.buffer is not None
    tee.buffer.write(b"caf\xc3")
    tee.buffer.write(b"\xa9\n")

    assert "".join(tee.parts) == "caf\u00e9\n"
