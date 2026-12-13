"""The debugger's own startup messages are not the program's stderr."""
from __future__ import annotations

import io
import sys
import time
from pathlib import Path

import pytest

from algoverse.adapters.gdbmi import GdbSession

# A stand-in debugger: warns on stderr while starting (as a Python-enabled GDB does when it
# cannot find its libraries), then relays the program's stderr once it is launched.
FAKE = r"""
import sys, time
sys.stderr.write("Could not find platform independent libraries <prefix>\n"); sys.stderr.flush()
sys.stdout.write("(gdb) \n"); sys.stdout.flush()
for line in sys.stdin:
    token = line[:len(line) - len(line.lstrip("0123456789"))]
    if "-exec-run" in line or "run <" in line:
        sys.stderr.write("from the program\n"); sys.stderr.flush()
    sys.stdout.write(token + "^done\n(gdb) \n"); sys.stdout.flush()
    if "-gdb-exit" in line:
        break
"""


class _Stderr:
    def __init__(self) -> None:
        self.buffer = io.BytesIO()

    def flush(self) -> None:
        pass


def _session(tmp_path: Path) -> GdbSession:
    fake = tmp_path / "fake_gdb.py"
    fake.write_text(FAKE, encoding="utf-8")
    return GdbSession(gdb="gdb", binary=tmp_path / "a.out", launch=[sys.executable, str(fake)])


@pytest.mark.parametrize("launch", [
    lambda s: s.cmd("-exec-run"),
    lambda s: s.cli('run < "in.txt"'),  # how input redirection starts the program
])
def test_startup_messages_are_not_forwarded_once_the_program_runs(tmp_path, monkeypatch, launch):
    seen = _Stderr()
    monkeypatch.setattr(sys, "stderr", seen)
    sess = _session(tmp_path)
    sess.start()
    time.sleep(0.3)  # the real adapter does many round trips before launching
    launch(sess)
    sess.close()
    assert seen.buffer.getvalue().replace(b"\r", b"") == b"from the program\n"


def test_startup_messages_are_shown_when_the_program_never_ran(tmp_path, monkeypatch):
    seen = _Stderr()
    monkeypatch.setattr(sys, "stderr", seen)
    sess = _session(tmp_path)
    sess.start()
    time.sleep(0.3)
    sess.close()
    assert b"Could not find platform" in seen.buffer.getvalue()
