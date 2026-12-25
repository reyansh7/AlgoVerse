"""A pipe nobody closes must not look like a hang."""
from __future__ import annotations

import io
import threading

from algoverse import adapters


class _Held(io.RawIOBase):
    def __init__(self):
        self.release = threading.Event()
        self.data = b"5 6\n"

    def readable(self):
        return True

    def read(self, size=-1):
        self.release.wait(20)
        data, self.data = self.data, b""
        return data


class _Stdin:
    def __init__(self, buffer):
        self.buffer = buffer

    def isatty(self):
        return False


def test_waiting_for_end_of_input_is_said_and_nothing_is_lost(monkeypatch, capsys):
    held = _Held()
    monkeypatch.setattr(adapters.sys, "stdin", _Stdin(held))
    monkeypatch.setattr(adapters, "STDIN_NOTICE_SECONDS", 0.05)
    threading.Timer(0.5, held.release.set).start()
    path = adapters.spool_piped_stdin(None)
    assert path is not None
    try:
        assert path.read_bytes() == b"5 6\n"
    finally:
        path.unlink()
    assert "waiting for the end of input" in capsys.readouterr().err


def test_input_that_is_already_there_is_not_announced(monkeypatch, capsys):
    monkeypatch.setattr(adapters.sys, "stdin", _Stdin(io.BytesIO(b"1\n")))
    path = adapters.spool_piped_stdin(None)
    assert path is not None
    path.unlink()
    assert capsys.readouterr().err == ""
