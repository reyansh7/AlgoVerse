"""Tracing leaves the program the recursion depth it has untraced, no less and no more."""
from __future__ import annotations

import sys

import pytest

from algoverse import trace


def _down(n):
    return 0 if n == 0 else 1 + _down(n - 1)


def _outer(n):
    return _down(n)


def _completes(fn, n):
    """Call ``fn(n)`` from one fixed depth: the search and the checks must agree."""
    try:
        return fn(n) == n
    except RecursionError:
        return False


def _deepest(fn):
    lo, hi = 1, sys.getrecursionlimit()
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _completes(fn, mid):
            lo = mid
        else:
            hi = mid - 1
    return lo


@pytest.mark.skipif(sys.version_info < (3, 12), reason="exact limit needs sys.monitoring")
def test_traced_recursion_reaches_exactly_the_untraced_depth():
    before = sys.getrecursionlimit()
    traced = trace(open=False)(_outer)  # its wrapper is the recorder's frame, not the program's
    deepest = _deepest(_outer)
    assert _deepest(traced) == deepest  # no sooner and no later
    assert sys.getrecursionlimit() == before
    for n, outcome in ((deepest - 2, "return"), (deepest + 5, "exception")):
        assert _completes(traced, n) is (outcome == "return")
        assert trace.last.outcome == outcome
        assert list(trace.last.events())[-1]["complete"] is True


def test_a_tracer_failure_is_never_called_complete(monkeypatch):
    from algoverse.tracing import monitoring

    def lost(self, exc):  # the failure note itself could not be written
        self.failed, self.error = True, exc

    monkeypatch.setattr(monitoring.MonitoringBackend, "_fail", lost)
    monkeypatch.setattr(monitoring.MonitoringBackend, "_flush", lambda *a: 1 / 0)
    assert trace(open=False)(_outer)(3) == 3
    events = list(trace.last.events())
    assert any(e["k"] == "gap" and e["reason"] == "tracer_error" for e in events)
    assert events[-1]["complete"] is False


@pytest.mark.parametrize("max_events", [50, 1_000_000])
def test_a_limit_the_program_chose_is_the_one_it_keeps(max_events):
    """Whether recording stops early or not, the recorder does not adjust a limit it did not set."""
    before = sys.getrecursionlimit()

    def chooses():
        sys.setrecursionlimit(before + 4000)
        total = 0
        for i in range(200):
            total += i
        return total

    try:
        assert trace(open=False, max_events=max_events)(chooses)() == 19900
        assert sys.getrecursionlimit() == before + 4000
    finally:
        sys.setrecursionlimit(before)


@pytest.mark.skipif(sys.version_info < (3, 12), reason="exact limit needs sys.monitoring")
def test_a_limit_the_program_chose_is_not_shortened_while_recording():
    """The recorder's own room is not taken out of it: taken out, the program stops 50 frames early."""
    before = sys.getrecursionlimit()

    def dives(n):
        sys.setrecursionlimit(before + 1000)
        return _down(n)

    try:
        sys.setrecursionlimit(before + 1000)
        deepest = _deepest(_outer)  # one frame above ``_down``, as under ``dives``
        sys.setrecursionlimit(before)
        nearly = deepest - 25  # the recorder's own frames need a few of the program's now
        assert dives(nearly) == nearly  # untraced
        sys.setrecursionlimit(before)
        assert trace(open=False)(dives)(nearly) == nearly
    finally:
        sys.setrecursionlimit(before)


def _forever(n):
    return _forever(n + 1)


@pytest.mark.skipif(sys.version_info < (3, 12), reason="exact limit needs sys.monitoring")
def test_recording_goes_on_after_an_overflow_under_a_limit_the_program_lowered():
    """The recorder needs its room on top of that limit too, or its own frames overflow."""
    before = sys.getrecursionlimit()

    def lowers():
        sys.setrecursionlimit(200)
        try:
            _forever(0)
        except RecursionError:
            pass
        total = 0
        for i in (1, 2, 3):
            total += i
        return total

    try:
        assert trace(open=False)(lowers)() == 6
    finally:
        chosen = sys.getrecursionlimit()
        sys.setrecursionlimit(before)
    events = list(trace.last.events())
    assert not [e for e in events if e["k"] == "gap"], [e for e in events if e["k"] == "gap"]
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "total"] == [0, 1, 3, 6]
    assert chosen == 200


@pytest.mark.skipif(sys.version_info < (3, 12), reason="exact limit needs sys.monitoring")
def test_a_limit_saved_and_put_back_around_calls_does_not_creep():
    before = sys.getrecursionlimit()

    def borrows():
        kept = sys.getrecursionlimit()
        sys.setrecursionlimit(before + 3000)
        _down(1)
        sys.setrecursionlimit(kept)
        return _down(1)

    try:
        trace(open=False)(borrows)()
        assert sys.getrecursionlimit() == before
    finally:
        sys.setrecursionlimit(before)
