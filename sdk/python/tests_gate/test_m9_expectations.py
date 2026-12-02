"""M9: expected-output comparison, predicates and invariants. Real CPython runs; findings are confirmed-only."""

from __future__ import annotations

import sys

import pytest

from _ir import validate_lines

pytestmark = [pytest.mark.trace_m2,
              pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")]


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    monkeypatch.delenv("ALGOVERSE_QUIET", raising=False)


def _diags(rec):
    return [d for d in rec.events() if d.get("k") == "diag"]


def _sort(xs):
    xs = list(xs)
    for i in range(len(xs)):
        for j in range(len(xs) - 1 - i):
            if xs[j] > xs[j + 1]:
                xs[j], xs[j + 1] = xs[j + 1], xs[j]
    return xs


def _broken_sort(xs):
    xs = list(xs)
    for i in range(len(xs) - 1):
        if xs[i] > xs[i + 1]:
            xs[i], xs[i + 1] = xs[i + 1], xs[i]
    return xs  # a single pass: not sorted in general


def test_expect_met_is_silent(capsys):
    from algoverse import trace

    out = trace(open=False, live=False, expect=[1, 2, 3])(_sort)([3, 1, 2])
    rec = trace.last
    assert out == [1, 2, 3]
    assert rec.expectation == "met"
    assert not [d for d in _diags(rec) if d["code"].startswith("expectation")]
    assert "expected" not in capsys.readouterr().err


def test_expect_mismatch_is_confirmed_with_first_difference(capsys):
    from algoverse import trace

    data = [5, 4, 3, 2, 1]
    out = trace(open=False, live=False, expect=[1, 2, 3, 4, 5])(_broken_sort)(data)
    rec = trace.last
    assert out == [4, 3, 2, 1, 5]  # the program's behaviour is untouched
    assert rec.outcome == "return" and rec.expectation == "failed"
    (d,) = [d for d in _diags(rec) if d["code"] == "expectation_failed"]
    assert d["level"] == "error" and d["data"]["certainty"] == "confirmed" and d["data"]["category"] == "expectation"
    assert "[0]" in d["data"]["first_difference"] and "got 4" in d["data"]["first_difference"]
    err = capsys.readouterr().err
    assert "[confirmed]" in err and "[4, 3, 2, 1, 5]" in err and "[1, 2, 3, 4, 5]" in err
    assert not validate_lines(list(rec.events()))


def test_expect_distinguishes_types_and_dicts():
    from algoverse import trace

    trace(open=False, live=False, expect=(1, 2))(lambda: [1, 2])()
    d = [x for x in _diags(trace.last) if x["code"] == "expectation_failed"][0]
    assert "type list vs expected tuple" in d["data"]["first_difference"]
    trace(open=False, live=False, expect={"a": 1, "b": 2})(lambda: {"a": 1, "b": 3})()
    d = [x for x in _diags(trace.last) if x["code"] == "expectation_failed"][0]
    assert "['b']" in d["data"]["first_difference"]
    trace(open=False, live=False, expect=0.5)(lambda: 0.5)()
    assert trace.last.expectation == "met"


def test_custom_objects_are_never_compared_and_never_called():
    from algoverse import trace

    calls = []

    class Box:
        def __eq__(self, other):
            calls.append("eq")
            return True

        def __repr__(self):
            calls.append("repr")
            return "Box"

    trace(open=False, live=False, expect=Box())(lambda: Box())()
    rec = trace.last
    assert calls == []
    assert rec.expectation == "not_compared"
    assert [d["code"] for d in _diags(rec) if d["code"].startswith("expectation")] == ["expectation_not_compared"]


def test_check_predicate_false_and_raising():
    from algoverse import trace

    def is_sorted(xs):
        return all(a <= b for a, b in zip(xs, xs[1:]))

    trace(open=False, live=False, check=is_sorted)(_broken_sort)([3, 2, 1])
    assert [d["code"] for d in _diags(trace.last)] == ["check_failed"]
    trace(open=False, live=False, check=is_sorted)(_sort)([3, 2, 1])
    assert trace.last.expectation == "met" and not _diags(trace.last)
    trace(open=False, live=False, check=lambda r: r["x"])(lambda: [1])()
    (d,) = _diags(trace.last)
    assert d["code"] == "check_raised" and d["data"]["type"] == "TypeError"


def test_invariant_records_source_line_context_and_variables(capsys):
    import algoverse
    from algoverse import trace

    @trace(open=False, live=False)
    def run(xs):
        total = 0
        for i, x in enumerate(xs):
            total += x
            algoverse.check(total >= 0, "running total must stay non-negative", i=i)
        return total

    assert run([3, -5, 4]) == 2
    rec = trace.last
    (d,) = [x for x in _diags(rec) if x["code"] == "invariant_violated"]
    assert d["data"]["line"] > 0 and "total >= 0" in d["data"]["text"]
    assert d["data"]["locals"]["total"] == "-2" and d["data"]["context"] == {"i": "1"}
    assert d["data"]["certainty"] == "confirmed" and d["data"]["at_event"] > 0
    assert "invariant violated" in capsys.readouterr().err
    assert not validate_lines(list(rec.events()))


def test_check_is_a_noop_outside_a_run_and_returns_its_argument():
    import algoverse

    assert algoverse.check(False, "nothing records this") is False
    sentinel = object()
    assert algoverse.check(sentinel) is sentinel


def test_invariant_violations_are_capped():
    import algoverse
    from algoverse import trace

    @trace(open=False, live=False)
    def run():
        for _ in range(80):
            algoverse.check(False, "always")

    run()
    assert len([d for d in _diags(trace.last) if d["code"] == "invariant_violated"]) == 50
