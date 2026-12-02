"""RELEASE GATE (property-based): random inputs and random mutation programs.

Hypothesis generates the data and the sequence of list operations; the same
program runs untraced and traced. Example counts are small because the
current tracer is ~1000x slower than plain Python (see benchmarks/m1-baseline).
"""

from __future__ import annotations

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from _harness import TRACERS, assert_same_outcome, capture, traced

pytestmark = pytest.mark.transparency

SETTINGS = settings(
    max_examples=25,
    deadline=None,
    derandomize=True,
    database=None,  # no .hypothesis/ directory in the worktree
    suppress_health_check=[HealthCheck.function_scoped_fixture, HealthCheck.too_slow],
)


def insertion_sort(a):
    for i in range(1, len(a)):
        key_value = a[i]
        j = i - 1
        while j >= 0 and a[j] > key_value:
            a[j + 1] = a[j]
            j -= 1
        a[j + 1] = key_value
    return len(a)


def apply_ops(xs, ops):
    log = []
    for op in ops:
        kind = op[0]
        if kind == "append":
            xs.append(op[1])
        elif kind == "pop" and xs:
            log.append(xs.pop())
        elif kind == "set" and xs:
            xs[op[1] % len(xs)] = op[2]
        elif kind == "insert":
            xs.insert(op[1], op[2])
        elif kind == "del" and xs:
            del xs[op[1] % len(xs)]
        elif kind == "reverse":
            xs.reverse()
        elif kind == "swap" and len(xs) > 1:
            i, j = op[1] % len(xs), op[2] % len(xs)
            xs[i], xs[j] = xs[j], xs[i]
    return log


ints = st.integers(min_value=-50, max_value=50)
ops = st.lists(
    st.one_of(
        st.tuples(st.just("append"), ints),
        st.tuples(st.just("pop")),
        st.tuples(st.just("set"), st.integers(0, 20), ints),
        st.tuples(st.just("insert"), st.integers(-3, 10), ints),
        st.tuples(st.just("del"), st.integers(0, 20)),
        st.tuples(st.just("reverse")),
        st.tuples(st.just("swap"), st.integers(0, 20), st.integers(0, 20)),
    ),
    max_size=12,
)


@pytest.mark.parametrize("tracer", TRACERS)
@SETTINGS
@given(data=st.lists(ints, max_size=10))
def test_insertion_sort_matches_untraced(tracer, data):
    plain, under = list(data), list(data)
    assert_same_outcome(capture(insertion_sort, plain), capture(traced(tracer, insertion_sort), under))
    assert under == plain == sorted(data)


@pytest.mark.parametrize("tracer", TRACERS)
@SETTINGS
@given(data=st.lists(ints, min_size=1, max_size=8), program=ops)
def test_random_list_programs_match_untraced(tracer, data, program):
    plain, under = list(data), list(data)
    assert_same_outcome(
        capture(apply_ops, plain, list(program)),
        capture(traced(tracer, apply_ops), under, list(program)),
    )
    assert under == plain
