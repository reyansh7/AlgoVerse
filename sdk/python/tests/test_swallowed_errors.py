"""An error the tracer survives must not cost the user input, output or the truth about a recording."""

from __future__ import annotations

import io
import sys
from pathlib import Path

from algoverse.adapters import spool_piped_stdin
from algoverse.adapters.go import replay_captured
from algoverse.instrument.session import InstrumentationSession


class _BrokenPipeInput:
    def isatty(self) -> bool:
        return False

    def fileno(self) -> int:
        raise io.UnsupportedOperation("no descriptor")

    class buffer:
        @staticmethod
        def read() -> bytes:
            raise OSError("pipe went away")


def test_unreadable_piped_input_becomes_end_of_file(monkeypatch, capsys):
    monkeypatch.setattr(sys, "stdin", _BrokenPipeInput())
    spooled = spool_piped_stdin(None)
    try:
        # None would let the program read the debugger's own command pipe.
        assert spooled is not None and spooled.read_bytes() == b""
        assert "could not read piped input" in capsys.readouterr().err
    finally:
        if spooled is not None:
            spooled.unlink()


def test_stdin_without_a_byte_stream_is_left_alone(monkeypatch):
    monkeypatch.setattr(sys, "stdin", io.StringIO("typed"))
    assert spool_piped_stdin(None) is None


def test_lost_program_output_is_reported(tmp_path: Path, capfd):
    target = io.BytesIO()
    assert replay_captured(tmp_path / "missing", target) == b""
    assert target.getvalue() == b""
    assert "could not replay" in capfd.readouterr().err


def test_captured_program_output_is_replayed(tmp_path: Path):
    captured = tmp_path / "out"
    captured.write_bytes(b"42\n")
    target = io.BytesIO()
    assert replay_captured(captured, target) == b"42\n"
    assert target.getvalue() == b"42\n"


def test_a_tracer_bug_marks_the_recording_incomplete(monkeypatch):
    session = InstrumentationSession(metadata={"initial": {"array": [2, 1]}}, algorithm="bubble_sort")

    def broken(*_args):
        raise RuntimeError("boom")

    monkeypatch.setattr(session, "_on_trace_inner", broken)

    def program(values):
        values.sort()
        return values

    assert session.run(program, [2, 1]) == [1, 2]
    assert "RuntimeError: boom" in session.trace.to_dict()["metadata"]["incomplete"]
