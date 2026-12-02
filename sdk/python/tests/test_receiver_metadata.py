"""The instance receiver is metadata, not the parameter's name."""
from __future__ import annotations

import sys

import pytest

pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


def _enters():
    from algoverse import trace

    return [e for e in trace.last.events() if e["k"] == "frame.enter"]


def test_instance_receiver_is_flagged_whatever_it_is_called():
    from algoverse import trace

    class Box:
        def __init__(this, v):
            this.v = v

        def add(this, n):
            return this.v + n

    trace(open=False)(Box(2).add)(3)
    add = next(e for e in _enters() if e["fn"]["name"] == "add")
    flagged = [a["name"] for a in add["args"] if a.get("receiver")]
    assert flagged == ["this"]
    assert all("receiver" not in a or a["name"] == "this" for a in add["args"])


def test_a_parameter_named_self_on_a_function_is_not_a_receiver():
    from algoverse import trace

    def f(self, n):
        return self + n

    trace(open=False)(f)(2, 3)
    enter = next(e for e in _enters() if e["fn"]["name"] == "f")
    assert all(not a.get("receiver") for a in enter["args"])
    assert [a["name"] for a in enter["args"]] == ["self", "n"]
