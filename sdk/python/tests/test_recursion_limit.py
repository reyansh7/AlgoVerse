"""Tracing leaves the program the recursion depth it has untraced."""
from __future__ import annotations

import sys

from algoverse import trace


def _down(n):
    return 0 if n == 0 else 1 + _down(n - 1)


def _deepest_untraced():
    lo, hi = 1, sys.getrecursionlimit()
    while lo < hi:
        mid = (lo + hi + 1) // 2
        try:
            _outer(mid)
            lo = mid
        except RecursionError:
            hi = mid - 1
    return lo


def _outer(n):
    return _down(n)


def test_the_deepest_untraced_recursion_still_works_traced():
    before = sys.getrecursionlimit()
    n = _deepest_untraced()
    assert trace(open=False)(_outer)(n) == n
    events = list(trace.last.events())
    assert trace.last.outcome == "return"
    assert events[-1]["complete"] is True
    assert sys.getrecursionlimit() == before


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
