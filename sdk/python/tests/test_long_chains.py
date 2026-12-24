"""A structure thousands of links deep is recorded to the end.

Change detection follows links from object to object; doing that with one Python
call per link stopped recording with RecursionError at about a thousand nodes.
"""
from __future__ import annotations

from typing import Any

from algoverse import trace


class _Node:
    def __init__(self, v):
        self.v = v
        self.next = None


def _prepend(n):
    head: Any = None
    for i in range(n):
        node = _Node(i)
        node.next = head
        head = node
    head.v = -1
    return n


def _nest(n):
    inner: list = []
    for i in range(n):
        inner = [i, inner]
    return n


def _recorded(fn, n):
    assert trace(open=False)(fn)(n) == n
    return list(trace.last.events())


def test_long_linked_list_is_recorded_to_the_end():
    events = _recorded(_prepend, 3000)
    assert events[-1]["complete"] is True
    assert sum(e["k"] == "obj.new" for e in events) >= 3000
    assert any(e["k"] == "obj.mut" and e["v"] == {"t": "int", "v": -1} for e in events)


def test_deeply_nested_lists_are_recorded_to_the_end():
    events = _recorded(_nest, 3000)
    assert events[-1]["complete"] is True
    assert sum(e["k"] == "obj.new" for e in events) >= 3000
