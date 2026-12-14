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
