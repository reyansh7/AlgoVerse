"""An incomplete debugger session must not be reported as a successful trace."""
from __future__ import annotations

from algoverse.adapters.gdbmi import session_result


def test_gdb_error_is_not_a_successful_return():
    events = [{"k": "diag", "level": "error", "code": "gdb_error", "message": "The program is not being run."}]
    outcome, complete = session_result("return", 0, events)
    assert outcome == "tracer_error"
    assert complete is False


def test_clean_return_stays_complete():
    outcome, complete = session_result("return", 0, [{"k": "line"}])
    assert outcome == "return"
    assert complete is True


def test_c_language_gap_is_not_a_failed_recording():
    events = [{"k": "gap", "reason": "unsupported", "detail": "C has no language exceptions"}]
    outcome, complete = session_result("return", 0, events)
    assert outcome == "return"
    assert complete is True


def test_any_other_note_about_events_means_incomplete():
    events = [{"k": "gap", "reason": "unsupported", "scope": "events", "detail": "another process"}]
    assert session_result("return", 0, events) == ("return", False)


def test_truncated_recording_is_incomplete_without_rewriting_a_real_exit():
    events = [{"k": "gap", "reason": "max_events"}]
    outcome, complete = session_result("exit", 3, events)
    assert outcome == "exit"
    assert complete is False
