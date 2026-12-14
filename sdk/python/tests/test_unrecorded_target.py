"""A decorated function with no source file is not recorded, and the trace says so."""
from __future__ import annotations

from algoverse import trace


def test_code_from_a_string_is_not_called_complete():
    scope: dict = {}
    exec(compile("def add(a, b):\n    return a + b\n", "<string>", "exec"), scope)
    traced = trace(open=False)(scope["add"])
    assert traced(2, 3) == 5
    events = list(trace.last.events())
    assert any(e["k"] == "gap" for e in events)
    assert events[-1]["complete"] is False
