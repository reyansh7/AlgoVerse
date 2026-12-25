"""A person typing into a real terminal reaches the traced program (POSIX only).

Piped stdin is covered by test_stdin_forwarding. Here the child gets a pseudo-terminal as its
controlling terminal (pty.fork), so ``stdin_is_console()`` is true and the interactive path runs.
"""
from __future__ import annotations

import os
import select
import shutil
import signal
import sys
import time
from pathlib import Path

import pytest

from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.c import find_gdb
from algoverse.adapters.java import find_javac

pytestmark = pytest.mark.skipif(
    sys.platform == "win32" or not hasattr(os, "fork"),
    reason="needs a POSIX pty (verified in WSL/Linux, not on Windows)",
)

PY = "n = int(input('n? '))\nprint('got', n * 2)\n"
CPP = '#include <iostream>\nint main(){int n; std::cout<<"n? "<<std::flush; std::cin>>n; std::cout<<"got "<<n*2<<"\\n"; return 0;}\n'
JAVA = (
    "import java.util.*;\npublic class Tty { public static void main(String[] a){ Scanner s = new Scanner(System.in);"
    ' System.out.print("n? "); int n = s.nextInt(); System.out.println("got " + (n * 2)); } }\n'
)


def run_in_pty(args: list[str], typed: bytes, *, ready: bytes, timeout: float = 120.0) -> tuple[int | None, str]:
    """Run ``args`` on a pty, type ``typed`` once ``ready`` has been printed; return (exit code, screen)."""
    import pty  # POSIX only: imported here so Windows can collect the file and skip it
    if sys.platform == "win32":  # an if, not an assert: mypy narrows on this form inside a function
        raise AssertionError("POSIX only: every caller is skipped on Windows")

    pid, master = pty.fork()
    if pid == 0:  # child: controlling terminal is the pty slave
        os.environ["ALGOVERSE_OPEN"] = "0"
        os.execvp(args[0], args)
    out = b""
    sent = False
    deadline = time.time() + timeout
    while time.time() < deadline:
        readable, _, _ = select.select([master], [], [], 0.5)
        if readable:
            try:
                chunk = os.read(master, 4096)
            except OSError:
                chunk = b""
            if not chunk:
                break
            out += chunk
        if not sent and ready in out:
            time.sleep(0.5)
            os.write(master, typed)
            sent = True
    # The terminal can close a moment before the exit is reported: wait, within the same limit.
    done, status = os.waitpid(pid, os.WNOHANG)
    while done == 0 and time.time() < deadline:
        time.sleep(0.05)
        done, status = os.waitpid(pid, os.WNOHANG)
    if done == 0:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
        return None, out.decode(errors="replace")
    return os.waitstatus_to_exitcode(status), out.decode(errors="replace")


def _trace(tmp_path: Path, name: str, source: str, ready: bytes) -> tuple[int | None, str]:
    src = tmp_path / name
    src.write_text(source, encoding="utf-8")
    return run_in_pty([sys.executable, "-m", "algoverse", "run", "--no-open", str(src)], b"21\n", ready=ready)


def test_the_harness_waits_for_a_child_that_closed_the_terminal_first():
    """EOF on the terminal can arrive before the exit does; that is not a hang."""
    script = "import os,time; print('done', flush=True); [os.close(f) for f in (0,1,2)]; time.sleep(1.0); os._exit(7)"
    code, screen = run_in_pty([sys.executable, "-c", script], b"", ready=b"never printed", timeout=30.0)
    assert code == 7 and "done" in screen, (code, screen)


def test_python_reads_from_a_real_terminal(tmp_path):
    code, screen = _trace(tmp_path, "tty.py", PY, b"n? ")
    assert code == 0 and "got 42" in screen, screen


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")
def test_cpp_reads_from_a_real_terminal(tmp_path):
    code, screen = _trace(tmp_path, "tty.cpp", CPP, b"enter program input")
    assert "got 42" in screen, screen
    assert code == 0, screen


@pytest.mark.skipif(not (find_javac() and shutil.which("java")), reason="needs a JDK")
def test_java_reads_from_a_real_terminal(tmp_path):
    code, screen = _trace(tmp_path, "Tty.java", JAVA, b"n? ")
    assert "got 42" in screen, screen
    assert code == 0, screen
