"""The oracle must reject a wrong history, not only accept a right one."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "benchmarks" / "oracle"))
import oracle  # noqa: E402


def num(v):
    return {"t": "int", "v": v}


def text(v):
    return {"t": "str", "v": v}


def ref(oid):
    return {"t": "ref", "oid": oid}


def new(oid, kind, **snap):
    return {"k": "obj.new", "oid": oid, "snap": {"kind": kind, "len": 0, **snap}}


def var(name, v):
    return {"k": "var.set", "name": name, "v": v}


def mut(oid, op, path=None, v=None, snap=None):
    return {"k": "obj.mut", "oid": oid, "op": op, **({"path": path} if path else {}),
            **({"v": v} if v else {}), **({"snap": snap} if snap else {})}


def line():
    return {"k": "line"}


def map_events(last):
    return [new(1, "dict", entries=[]), var("m", ref(1)),
            mut(1, "set", [text("a")], num(1)), line(),
            mut(1, "replace", snap={"entries": [[text("a"), num(1)], [text("b"), num(last)]]}), line()]


MAP_LOG = "#m m a=1\n#m m a=1,b=2\n"


def tree_events(leaf):
    node = lambda oid, val: [new(oid, "object", attrs={}), mut(oid, "attr.set", [text("val")], num(val))]
    return [*node(1, 5), var("root", ref(1)), *node(2, leaf), mut(1, "attr.set", [text("left")], ref(2))]


def string_events(second):
    return [var("s", text("a")), line(), var("s", text(second)), line()]


def bag_events(last):
    return [new(1, "list", items=[]), var("h", ref(1)),
            mut(1, "replace", snap={"items": [num(1)]}), line(),
            mut(1, "replace", snap={"items": [num(last), num(1)]}), line()]


def field_events(last):
    return [new(1, "object", attrs={"total": num(0)}), var("acc", ref(1)), line(),
            mut(1, "attr.set", [text("total")], num(3)), line(),
            mut(1, "attr.set", [text("total")], num(last)), line()]


@pytest.mark.parametrize("build,log,right,wrong", [
    (map_events, MAP_LOG, 2, 9),
    (tree_events, "#t root 5,3,#,#,#\n", 3, 4),
    (string_events, "#v s a\n#v s ab\n", "ab", "ax"),
    (bag_events, "#q h 1\n#q h 1,4\n", 4, 7),
    (field_events, "#f acc.total 3\n#f acc.total 8\n", 8, 9),
])
def test_tag_accepts_the_true_history_and_rejects_a_corrupted_one(build, log, right, wrong):
    assert oracle.compare(build(right), log) == []
    assert oracle.compare(build(wrong), log) != []


def test_a_tag_the_oracle_does_not_know_is_a_failure_not_a_pass():
    assert oracle.compare([], "#z name 1\n") != []


def test_every_category_has_a_program_in_every_language():
    assert oracle.uncovered() == []


def test_the_matrix_never_shows_an_unrun_or_failing_program_as_passing():
    table = oracle.matrix({"py/prefix": [], "cpp/prefix": ["states of a: wrong"]})
    row = next(line for line in table.splitlines() if line.startswith("| arrays "))
    assert row == "| arrays | prefix: ok | prefix: FAIL | prefix: not run |"
