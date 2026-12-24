"""``name op= value`` lines compare only ``name``, and lose nothing by it.

Comparing every container such a line reads made ``total += seen[i]`` cost the length of
``seen`` on each turn of a loop.
"""
from __future__ import annotations

import functools
from collections import UserDict, defaultdict

from algoverse.tracing import api, monitoring


def _record(fn, *args):
    result = api.trace(open=False, live=False)(fn)(*args)
    assert api.trace.last is not None
    return result, list(api.trace.last.events())


def _mutations(events):
    return [(e["op"], e.get("path"), e.get("v", {}).get("v")) for e in events if e["k"] == "obj.mut"]


def test_a_list_that_an_in_place_line_only_reads_is_not_compared(monkeypatch):
    compared: list[int] = []
    real = monitoring.MonitoringBackend._diff

    def diff(self, entry, fr, loc):
        compared.append(len(entry[1]))
        return real(self, entry, fr, loc)

    monkeypatch.setattr(monitoring.MonitoringBackend, "_diff", diff)

    def total(counts, n):
        run = i = 0
        while i < n:  # no call here: the settrace backend compares after a header that makes one
            run += counts[i]
            i += 1
        return run

    result, events = _record(total, [1] * 500, 500)
    assert result == 500
    assert 500 not in compared
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "run"][-1] == 500


def test_in_place_operators_on_containers_are_still_recorded():
    def change():
        items, extra = [1], [2]
        items += extra
        table = {"a": 1}
        more = {"b": 2}
        table |= more
        seen = {1, 2}
        gone = {1}
        seen -= gone
        return items, table, seen

    result, events = _record(change)
    assert result == ([1, 2], {"a": 1, "b": 2}, {2})
    ops = [op for op, _, _ in _mutations(events)]
    assert ops == ["append", "set", "delete"], _mutations(events)


def test_reading_a_missing_key_on_an_in_place_line_is_recorded():
    def count(groups):
        total = 0
        total += groups["new"]
        return total

    result, events = _record(count, defaultdict(int))
    assert result == 0
    assert [op for op, _, _ in _mutations(events)] == ["set"]


def test_a_slot_or_attribute_target_keeps_the_full_comparison():
    class Box:
        def __init__(self):
            self.count = 0

    def change(box, grid, step):
        box.count += step[0]
        grid[0] += [step[0]]
        return box.count, grid

    result, events = _record(change, Box(), [[]], [3])
    assert result == (3, [[3]])
    assert any(op == "attr.set" for op, _, _ in _mutations(events))
    assert any(op == "append" for op, _, _ in _mutations(events))


def test_only_plain_name_targets_are_narrowed():
    code = compile("def f(a, b, o):\n    a += b[0]\n    o.x += b[0]\n    b[0] += a\n    a += len(o)\n", "<f>", "exec")
    function = next(c for c in code.co_consts if hasattr(c, "co_code"))
    lines = monitoring._analyse(function)[0]
    assert lines[2].inplace == ("a",)
    assert lines[3].inplace is None and lines[4].inplace is None and lines[5].inplace is None


def test_an_attribute_that_stores_while_it_is_read_is_recorded():
    """``functools.cached_property`` writes to the object from library code, with no call on the line."""

    class Shape:
        @functools.cached_property
        def area(self):
            return 9

    def measure(shape):
        total = 0
        total += shape.area
        return total

    result, events = _record(measure, Shape())
    assert result == 9
    assert any("area" in str(e) for e in events if e["k"] == "obj.mut"), _mutations(events)


def test_reading_something_that_is_not_a_built_in_container_keeps_the_full_comparison(monkeypatch):
    """Library code behind ``x[k]`` may change anything the line can reach."""
    compared: list[int] = []
    real = monitoring.MonitoringBackend._diff

    def diff(self, entry, fr, loc):
        compared.append(len(entry[1]))
        return real(self, entry, fr, loc)

    monkeypatch.setattr(monitoring.MonitoringBackend, "_diff", diff)

    def total(counts, weights, n):
        run = i = 0
        while i < n:
            run += counts[i] * weights[0]
            i += 1
        return run

    result, _ = _record(total, [1] * 500, UserDict({0: 1}), 500)
    assert result == 500
    assert 500 in compared


def test_a_missing_key_in_a_nested_defaultdict_is_recorded():
    def count(rows):
        total = 0
        total += rows[0]["new"]
        return total

    result, events = _record(count, [defaultdict(int)])
    assert result == 0
    assert [op for op, _, _ in _mutations(events)] == ["set"]
