"""RELEASE GATE: traced and untraced runs of the same program must be identical.

Each test runs the SAME user function twice, on freshly built inputs: once
plainly, once under an existing Algoverse tracer (see ``_harness.TRACERS``).
It compares return values (type-exact), object identity, in-place mutation,
aliasing, globals, closures, recursion, exceptions, generators, custom-class
protocol calls and builtins.

Expected state at M1 (v0.2.0 tracer): many of these FAIL. Each failure is a
real behavioural change introduced by the tracer, cross-referenced to the audit
id (R*) in a comment. The ledger with exact pass/fail lives in README.md.
"""

from __future__ import annotations

import bisect
import heapq
import json
import sys
from collections import Counter

import pytest

from _harness import TRACERS, assert_same_outcome, capture, shape, traced

pytestmark = pytest.mark.transparency


@pytest.fixture(params=TRACERS)
def tracer(request) -> str:
    return request.param


# --------------------------------------------------------------------------
# User programs under test. Module level on purpose: the current tracer's AST
# rewrite needs retrievable source, so this exercises the real default path.
# --------------------------------------------------------------------------

def bubble_sort_in_place(a):
    n = len(a)
    for i in range(n):
        for j in range(n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]


def append_and_return(xs):
    xs.append(99)
    return xs


def echo(seq):
    return seq


def first_element(xs):
    return xs[0]


def type_report(xs):
    return type(xs).__name__, isinstance(xs, list)


def json_of_element(xs):
    return json.dumps(xs[0])


def sort_with_method(xs):
    xs.sort()
    return xs[0]


def heap_ops(xs):
    heapq.heapify(xs)
    heapq.heappush(xs, -1)
    return heapq.heappop(xs)


def bisect_insert(xs):
    bisect.insort(xs, 3)
    return bisect.bisect_left(xs, 3)


def sorted_copy_with_key(xs):
    return sorted(xs, key=lambda v: -v), max(xs), min(xs), sum(xs)


def alias_through_container(xs):
    holder = {"ref": xs}
    xs[0] = -7
    return holder["ref"] is xs, holder["ref"][0]


def alias_local_list(xs):
    out: list[int] = []
    holder = [out]
    out.append(len(xs))
    out.append(1)
    return holder[0] is out, list(holder[0]), list(out)


COUNTER = 0


def bump_global(xs):
    global COUNTER
    for _ in xs:
        COUNTER += 1
    return COUNTER


def make_accumulator():
    total = 0

    def add_all(xs):
        nonlocal total
        for x in xs:
            total += x
        return total

    def read():
        return total

    return add_all, read


def _swap(a, i, j):
    a[i], a[j] = a[j], a[i]


def selection_sort_with_helper(a):
    for i in range(len(a)):
        m = i
        for j in range(i + 1, len(a)):
            if a[j] < a[m]:
                m = j
        if m != i:
            _swap(a, i, m)
    return a


def merge_sort(xs):
    if len(xs) <= 1:
        return list(xs)
    mid = len(xs) // 2
    left = merge_sort(xs[:mid])
    right = merge_sort(xs[mid:])
    out = []
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            out.append(left[i])
            i += 1
        else:
            out.append(right[j])
            j += 1
    out.extend(left[i:])
    out.extend(right[j:])
    return out


def deep_recursion(xs, n):
    if n == 0:
        return len(xs)
    return 1 + deep_recursion(xs, n - 1)


class _Boom(ValueError):
    pass


THE_EXCEPTION = _Boom("bad input", 42)


def raise_specific(xs):
    if xs:
        raise THE_EXCEPTION
    return 0


def handled_exception(xs):
    d: dict[str, int] = {}
    try:
        d["missing"]
    except KeyError:
        pass
    return len(xs)


def doubles(xs):
    for x in xs:
        yield x * 2


def consume_generator(xs):
    return sum(v for v in xs if v % 2 == 0)


def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)


def bfs_order(graph, start):
    seen = {start}
    order = []
    frontier = [start]
    while frontier:
        u = frontier.pop(0)
        order.append(u)
        for v in graph[u]:
            if v not in seen:
                seen.add(v)
                frontier.append(v)
    return order


class Probe:
    """User type whose protocol methods count every invocation."""

    calls: Counter = Counter()

    def __init__(self, v):
        self.v = v

    def __lt__(self, other):
        Probe.calls["lt"] += 1
        return self.v < other.v

    def __gt__(self, other):
        Probe.calls["gt"] += 1
        return self.v > other.v

    def __eq__(self, other):
        Probe.calls["eq"] += 1
        return isinstance(other, Probe) and self.v == other.v

    def __hash__(self):
        Probe.calls["hash"] += 1
        return hash(self.v)

    def __repr__(self):
        Probe.calls["repr"] += 1
        return f"Probe({self.v})"

    def __str__(self):
        Probe.calls["str"] += 1
        return str(self.v)

    def __bool__(self):
        Probe.calls["bool"] += 1
        return True

    def __copy__(self):
        Probe.calls["copy"] += 1
        return Probe(self.v)

    def __deepcopy__(self, memo):
        Probe.calls["deepcopy"] += 1
        return Probe(self.v)

    def __reduce_ex__(self, protocol):
        Probe.calls["reduce"] += 1
        return (Probe, (self.v,))

    @property
    def weight(self):
        Probe.calls["property"] += 1
        return self.v


def probe_values(items):
    return [p.v for p in items]


# --------------------------------------------------------------------------
# Return values, identity, mutation, aliasing
# --------------------------------------------------------------------------

def test_in_place_sort_mutates_the_callers_list(tracer):
    # R2: @visualize copies the argument into TraceArray (array.py:70).
    plain, under = [5, 3, 1, 4, 2], [5, 3, 1, 4, 2]
    r_plain = capture(bubble_sort_in_place, plain)
    r_under = capture(traced(tracer, bubble_sort_in_place), under)
    assert_same_outcome(r_plain, r_under)
    assert under == plain == [1, 2, 3, 4, 5]


def test_returned_object_is_the_argument_object(tracer):
    plain, under = [1, 2], [1, 2]
    assert append_and_return(plain) is plain
    result = traced(tracer, append_and_return)(under)
    assert result is under, f"got a different object of type {type(result).__name__}"
    assert under == [1, 2, 99]


@pytest.mark.parametrize("value", [(3, 1, 2), [3, 1, 2]], ids=["tuple", "list"])
def test_return_preserves_type_and_identity(tracer, value):
    # R14: tuples come back as lists (_unwrap_result, visualize.py:112-116).
    result = traced(tracer, echo)(value)
    assert type(result) is type(value)
    assert result is value


def test_element_reads_return_plain_values(tracer):
    # R4: TracedValue leaks into user code (base.py:10, array.py:299+).
    result = traced(tracer, first_element)([7, 8])
    assert type(result) is int and result == 7


def test_element_reads_are_json_serializable(tracer):
    assert capture(traced(tracer, json_of_element), [7]).value == json.dumps(7)


def test_argument_keeps_its_type_inside_the_function(tracer):
    assert traced(tracer, type_report)([1]) == type_report([1]) == ("list", True)


def test_aliasing_through_containers(tracer):
    plain, under = [1, 2], [1, 2]
    assert_same_outcome(
        capture(alias_through_container, plain),
        capture(traced(tracer, alias_through_container), under),
    )
    assert under == plain


def test_local_aliases_are_not_replaced_by_copies(tracer):
    # session.py:494-498 writes deep copies back into frame.f_locals.
    expected = alias_local_list([0])
    assert expected == (True, [1, 1], [1, 1])
    assert_same_outcome(capture(alias_local_list, [0]), capture(traced(tracer, alias_local_list), [0]))


# --------------------------------------------------------------------------
# Globals, nonlocals, closures, helpers, recursion
# --------------------------------------------------------------------------

def test_global_writes_reach_the_module(tracer):
    # R3: rewrite executes against dict(fn.__globals__) (rewrite.py:572-581).
    global COUNTER
    COUNTER = 0
    assert bump_global([1, 2, 3]) == 3 and COUNTER == 3
    COUNTER = 0
    returned = traced(tracer, bump_global)([1, 2, 3])
    assert (returned, COUNTER) == (3, 3)


def test_nonlocal_closure_state(tracer):
    add_plain, read_plain = make_accumulator()
    add_traced, read_traced = make_accumulator()
    traced_add = traced(tracer, add_traced)
    assert add_plain([1, 2, 3]) == 6 and add_plain([4]) == 10
    assert capture(traced_add, [1, 2, 3]).value == 6
    assert capture(traced_add, [4]).value == 10
    assert read_traced() == read_plain() == 10


def test_nested_helper_calls_behave_identically(tracer):
    plain, under = [4, 1, 3, 2], [4, 1, 3, 2]
    assert_same_outcome(
        capture(selection_sort_with_helper, plain),
        capture(traced(tracer, selection_sort_with_helper), under),
    )
    assert under == plain == [1, 2, 3, 4]


def test_recursion_results(tracer):
    data = [5, 2, 9, 1, 5, 6]
    assert_same_outcome(capture(merge_sort, list(data)), capture(traced(tracer, merge_sort), list(data)))


def test_recursion_depth_headroom_is_preserved(tracer):
    depth = sys.getrecursionlimit() - 60
    assert deep_recursion([0], depth) == depth + 1
    assert_same_outcome(
        capture(deep_recursion, [0], depth),
        capture(traced(tracer, deep_recursion), [0], depth),
    )


def test_non_list_arguments_are_traceable(tracer):
    # R12: @visualize raises TraceError unless an argument is a list/tuple.
    assert_same_outcome(capture(fib, 12), capture(traced(tracer, fib), 12))


def test_dict_graph_arguments_are_traceable(tracer):
    graph = {0: [1, 2], 1: [3], 2: [3], 3: []}
    assert_same_outcome(capture(bfs_order, graph, 0), capture(traced(tracer, bfs_order), graph, 0))


# --------------------------------------------------------------------------
# Exceptions
# --------------------------------------------------------------------------

def test_exception_propagates_as_the_same_object(tracer):
    with pytest.raises(_Boom) as plain:
        raise_specific([1])
    with pytest.raises(_Boom) as under:
        traced(tracer, raise_specific)([1])
    assert under.value is THE_EXCEPTION is plain.value
    assert under.value.args == ("bad input", 42)
    # The innermost frame must still be the user's own code.
    tb = under.value.__traceback__
    assert tb is not None
    while tb.tb_next is not None:
        tb = tb.tb_next
    assert tb.tb_frame.f_code.co_name == "raise_specific"
    assert tb.tb_frame.f_code.co_filename == raise_specific.__code__.co_filename


def test_handled_exceptions_do_not_change_behaviour(tracer):
    assert_same_outcome(capture(handled_exception, [1, 2]), capture(traced(tracer, handled_exception), [1, 2]))


# --------------------------------------------------------------------------
# Generators
# --------------------------------------------------------------------------

def test_generator_function_yields_identical_values(tracer):
    plain = list(doubles([1, 2, 3]))
    gen = traced(tracer, doubles)([1, 2, 3])
    assert shape(list(gen)) == shape(plain)


def test_generator_consumed_inside_traced_function(tracer):
    assert_same_outcome(
        capture(consume_generator, [1, 2, 3, 4]),
        capture(traced(tracer, consume_generator), [1, 2, 3, 4]),
    )


# --------------------------------------------------------------------------
# Custom classes: the tracer must never invoke user protocol methods
# --------------------------------------------------------------------------

def _counted(fn, values, call):
    Probe.calls.clear()
    items = [Probe(v) for v in values]
    outcome = capture(call(fn), items)
    return Counter(Probe.calls), [p.v for p in items], outcome


def test_tracer_does_not_invoke_user_comparison_or_repr(tracer):
    values = [3, 1, 2, 5, 4]
    plain_calls, plain_order, plain_out = _counted(bubble_sort_in_place, values, lambda f: f)
    traced_calls, traced_order, traced_out = _counted(
        bubble_sort_in_place, values, lambda f: traced(tracer, f)
    )
    assert plain_order == [1, 2, 3, 4, 5]
    # Report every difference at once: outcome, caller-visible order, and the
    # user protocol methods the tracer invoked on top of the program's own.
    diff = {
        "outcome": (plain_out.kind, traced_out.kind, repr(traced_out.exc)),
        "order": (plain_order, traced_order),
        "extra_calls": dict(traced_calls - plain_calls),
        "missing_calls": dict(plain_calls - traced_calls),
    }
    assert (traced_out.kind, traced_order, traced_calls) == (plain_out.kind, plain_order, plain_calls), diff


def test_tracer_does_not_read_user_properties_or_copy_hooks(tracer):
    plain_calls, _, plain_out = _counted(probe_values, [1, 2], lambda f: f)
    traced_calls, _, traced_out = _counted(probe_values, [1, 2], lambda f: traced(tracer, f))
    assert_same_outcome(plain_out, traced_out)
    assert traced_calls == plain_calls


# --------------------------------------------------------------------------
# Builtins and native code
# --------------------------------------------------------------------------

def test_list_sort_method(tracer):
    # R15: TraceArray has no .sort().
    plain, under = [3, 1, 2], [3, 1, 2]
    assert_same_outcome(capture(sort_with_method, plain), capture(traced(tracer, sort_with_method), under))
    assert under == plain


def test_heapq_mutates_in_place(tracer):
    plain, under = [5, 2, 8, 1], [5, 2, 8, 1]
    assert_same_outcome(capture(heap_ops, plain), capture(traced(tracer, heap_ops), under))
    assert under == plain


def test_bisect_insort(tracer):
    plain, under = [1, 2, 4, 5], [1, 2, 4, 5]
    assert_same_outcome(capture(bisect_insert, plain), capture(traced(tracer, bisect_insert), under))
    assert under == plain


def test_builtins_with_key_functions(tracer):
    assert_same_outcome(
        capture(sorted_copy_with_key, [3, 1, 2]),
        capture(traced(tracer, sorted_copy_with_key), [3, 1, 2]),
    )


# --------------------------------------------------------------------------
# Program output and failure isolation
# --------------------------------------------------------------------------

def test_tracer_writes_nothing_to_program_stdout(tracer, capsys):
    bubble_sort_in_place([2, 1])
    plain_out = capsys.readouterr().out
    traced(tracer, bubble_sort_in_place)([2, 1])
    traced_out = capsys.readouterr().out
    assert traced_out == plain_out, f"tracer printed to stdout: {traced_out!r}"


def test_internal_tracer_fault_fails_open(tracer, monkeypatch):
    """An exception inside the tracer must never reach user code."""
    from algoverse import recorder

    def broken(self, *args, **kwargs):
        raise RuntimeError("injected tracer fault")

    monkeypatch.setattr(recorder.Trace, "call", broken)
    monkeypatch.setattr(recorder.Trace, "assign", broken)
    plain, under = [3, 1, 2], [3, 1, 2]
    expected = capture(bubble_sort_in_place, plain)
    got = capture(traced(tracer, bubble_sort_in_place), under)
    assert_same_outcome(expected, got)
    assert under == plain
