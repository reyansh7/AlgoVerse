"""Compact in-memory events (M3 overhead work) are a storage detail only:
every reader sees exactly the IR v1 dict, and the serialized size estimate is
exact."""

from __future__ import annotations

import gc
import json
import sys

import pytest

from algoverse.ir.writer import C_BRANCH, C_LINE, C_MUT_INT, C_SWAP_INT, C_VAR_INT, EventLog, approx_len, dumps_line, expand

SAMPLES = [
    ((C_LINE, 4, 1234, 1, 1, 56),
     {"seq": 4, "k": "line", "t": 1234, "p": "observed", "lane": 0, "fr": 1, "loc": {"f": 1, "l": 56}}),
    ((C_BRANCH, 5, 99, 2, 1, 7, "taken", True),
     {"seq": 5, "k": "branch", "t": 99, "p": "observed", "lane": 0, "fr": 2, "loc": {"f": 1, "l": 7},
      "dir": "taken", "x": {"py": {"jump_if": True}}}),
    ((C_BRANCH, 5, 99, 2, 1, 7, "not_taken", None),
     {"seq": 5, "k": "branch", "t": 99, "p": "observed", "lane": 0, "fr": 2, "loc": {"f": 1, "l": 7},
      "dir": "not_taken"}),
    ((C_VAR_INT, 6, 100, 1, 1, 9, "local", "j", -17),
     {"seq": 6, "k": "var.set", "t": 100, "p": "reconstructed", "lane": 0, "fr": 1, "loc": {"f": 1, "l": 9},
      "scope": "local", "name": "j", "v": {"t": "int", "v": -17}}),
    ((C_MUT_INT, 7, 101, 1, 1, 56, 3, 12, 8, 9),
     {"seq": 7, "k": "obj.mut", "t": 101, "p": "reconstructed", "lane": 0, "fr": 1, "loc": {"f": 1, "l": 56},
      "oid": 3, "op": "set", "path": [12], "v": {"t": "int", "v": 8}, "old": {"t": "int", "v": 9}}),
    ((C_SWAP_INT, 8, 102, 1, 1, 56, 3, 0, 2, 5, 9, 9, 5),
     {"seq": 8, "k": "obj.mut", "t": 102, "p": "reconstructed", "lane": 0, "fr": 1, "loc": {"f": 1, "l": 56},
      "oid": 3, "op": "swap", "path": [0, 2], "v": {"t": "int", "v": 5}, "old": {"t": "int", "v": 9}}),
]


@pytest.mark.parametrize("compact,full", SAMPLES)
def test_expand_is_the_exact_ir_dict(compact, full):
    d = expand(compact)
    assert d == full and list(d) == list(full)  # same keys in the same order
    assert dumps_line(compact) == json.dumps(full, separators=(",", ":"))
    assert approx_len(compact) == len(dumps_line(compact))


def test_eventlog_readers_only_see_dicts():
    log = EventLog()
    log.events.extend(c for c, _ in SAMPLES)
    log.add("gap", "observed", reason="x", scope="events")
    assert [e for e in log.dicts()][:len(SAMPLES)] == [f for _, f in SAMPLES]
    assert [e["k"] for e in log.of_kind("gap")] == ["gap"]
    assert log.get(0) == SAMPLES[0][1]


@pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")
def test_hot_events_do_not_feed_the_cyclic_gc():
    from algoverse import trace

    def bubble(a):
        n = len(a)
        for i in range(n):
            for j in range(n - i - 1):
                if a[j] > a[j + 1]:
                    a[j], a[j + 1] = a[j + 1], a[j]
        return a

    trace(open=False, detail="lines")(bubble)(list(range(30, 0, -1)))
    raw = trace.last._log.events
    gc.collect()
    compact = [e for e in raw if type(e) is tuple]
    assert len(compact) > 0.9 * len(raw)
    assert not any(gc.is_tracked(e) for e in compact)
    # and the public view is unchanged IR
    from _ir import validate_lines

    assert validate_lines(list(trace.last.events())) == []


@pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")
def test_checkpoint_locals_keep_ir_int_values():
    """Small ints are stored raw on the frame and wrapped only at checkpoint."""
    from algoverse import trace

    def bubble(a):
        n = len(a)
        for i in range(n):
            for j in range(n - i - 1):
                if a[j] > a[j + 1]:
                    a[j], a[j + 1] = a[j + 1], a[j]
        return a

    trace(open=False)(bubble)(list(range(40, 0, -1)))
    ints = refs = 0
    for e in trace.last._log.events:
        if type(e) is not dict or e.get("k") != "checkpoint":
            continue
        for lane in e["lanes"]:
            for fr in lane["frames"]:
                for loc in fr["locals"]:
                    if loc["name"] in ("i", "j", "n"):
                        assert loc["v"]["t"] == "int" and type(loc["v"]["v"]) is int
                        ints += 1
                    elif loc["name"] == "a":
                        assert loc["v"]["t"] == "ref"
                        refs += 1
    assert ints > 0 and refs > 0
