"""A failure inside the recorder is reported, never swallowed: a recording that
missed code must not say ``complete: true``, and the user's exception survives."""
from __future__ import annotations

import dis
import sys
from types import SimpleNamespace

import pytest

from algoverse import trace
from algoverse.tracing import api, settrace

pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")


def test_a_failed_handler_scan_is_recorded_as_a_gap(monkeypatch):
    """Without the handler offsets, caught exceptions would go unrecorded."""
    def broken(code):
        raise RuntimeError("no exception table")

    fake = SimpleNamespace(**{name: getattr(dis, name) for name in dir(dis) if not name.startswith("__")})
    fake.Bytecode = broken
    monkeypatch.setenv("ALGOVERSE_BACKEND", "settrace")
    monkeypatch.setattr(settrace, "dis", fake)

    def program() -> int:
        try:
            raise ValueError("x")
        except ValueError:
            return 1

    traced = trace(open=False)(program)
    assert traced() == 1

    recording = trace.last
    assert recording.complete is False
    assert any(gap.get("reason") == "tracer_error" for gap in recording._log.of_kind("gap"))


def test_a_recording_that_cannot_be_finished_is_said_so(monkeypatch, capsys):
    finish = api._Session.finish

    def broken(self, outcome, attach_frame=None, exc=None):
        finish(self, outcome, attach_frame, exc)  # release the hooks, then fail
        raise RuntimeError("cannot finish")

    monkeypatch.setattr(api._Session, "finish", broken)
    error = KeyError("the program's own")

    def program():
        raise error

    with pytest.raises(KeyError) as caught:
        trace(open=False)(program)()

    assert caught.value is error
    assert "algoverse: could not finish the recording (RuntimeError)" in capsys.readouterr().err
