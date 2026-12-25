"""RELEASE GATE: the trace must report what happened, and only that.

Transparency (test_transparency.py) asks "did tracing change the program?".
These tests ask "is the trace truthful?": no fabricated operations, no
name-based filtering, no false errors, the default trace is loadable by the
bundled viewer, and failures are explicit rather than silently swallowed.
Each expected failure is tied to an audit id (R*).
"""

from __future__ import annotations

import json
import sys
import time

import pytest

from _harness import TRACERS, events_of, traced

pytestmark = pytest.mark.honesty


@pytest.fixture(params=TRACERS)
def tracer(request) -> str:
    return request.param


def add_first_two(xs):
    s = xs[0] + xs[1]
    return s


def first_over_five(xs):
    return xs[0] > 5


def handled_lookup(xs):
    d: dict[str, int] = {}
    try:
        d["x"]
    except KeyError:
        pass
    return len(xs)


def accumulate_result(xs):
    result = 0
    for v in xs:
        result += v
    return result


def accumulate_zzz(xs):
    zzz = 0
    for v in xs:
        zzz += v
    return zzz


def _swap_helper(a, i, j):
    a[i], a[j] = a[j], a[i]


def uses_helper(xs):
    _swap_helper(xs, 0, 1)
    return xs


def bubble_sort(a):
    for i in range(len(a)):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def procedure_x(a):
    for i in range(len(a)):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def test_default_trace_is_accepted_by_bundled_viewer():
    # R1: default @visualize emits v0.3; viewer/service.py:99 accepts only 0.1/0.2.
    from algoverse.viewer import service

    call = traced("visualize", bubble_sort)
    call([3, 1, 2])
    doc = call.trace_doc()
    body = json.dumps({"trace": doc}).encode()
    assert service.validate_trace_payload(doc, body_bytes=len(body)) is None, doc["version"]


def test_two_reads_are_not_reported_as_a_compare(tracer):
    # R5: paired reads on one line become a compare (array.py:193-219).
    call = traced(tracer, add_first_two)
    call([1, 2])
    assert events_of(call.trace_doc(), "compare") == []


def test_scalar_compare_has_no_sentinel_operand(tracer):
    # R6: TracedValue emits compare(i, -1) for scalar comparisons (base.py:32-46).
    call = traced(tracer, first_over_five)
    call([9])
    bad = [e for e in events_of(call.trace_doc(), "compare") if -1 in (e["data"].get("i"), e["data"].get("j"))]
    assert bad == []


def test_handled_exception_is_not_an_error(tracer):
    # R7: session.py:439-448 records every 'exception' event as runtime_error.
    call = traced(tracer, handled_lookup)
    assert call([1, 2]) == 2
    doc = call.trace_doc()
    assert events_of(doc, "error") == []
    assert len(events_of(doc, "program.end")) <= 1
    assert (doc.get("outcome") or {}).get("status", "success") == "success"


def test_variable_observation_does_not_depend_on_names(tracer):
    # R8: compact mode keeps only names in _SEMANTIC_LOCALS (session.py:79-131).
    a = traced(tracer, accumulate_result)
    b = traced(tracer, accumulate_zzz)
    assert a([1, 2, 3]) == b([1, 2, 3]) == 6
    n_result = [e for e in events_of(a.trace_doc(), "assign") if e["data"].get("name") == "result"]
    n_zzz = [e for e in events_of(b.trace_doc(), "assign") if e["data"].get("name") == "zzz"]
    assert len(n_result) == len(n_zzz) > 0


def test_helper_function_calls_are_observed(tracer):
    # R13: only the decorated function's code objects are traced (session.py:296, 403).
    call = traced(tracer, uses_helper)
    call([2, 1])
    frames = [e["data"].get("frame") for e in events_of(call.trace_doc(), "call")]
    assert "_swap_helper" in frames


def test_trace_does_not_depend_on_function_name(tracer):
    """Positive control: same body, different names -> same event types."""
    a = traced(tracer, bubble_sort)
    b = traced(tracer, procedure_x)
    a([3, 1, 2])
    b([3, 1, 2])
    kinds_a = [e["type"] for e in a.trace_doc()["events"]]
    kinds_b = [e["type"] for e in b.trace_doc()["events"]]
    assert kinds_a == kinds_b


_SPIN_T0 = [0.0]


def _spin_until_escape():
    # Module level and closure-free on purpose: the current tracer AST-rewrites
    # only such functions, which is the configuration in the hanging test.
    while True:
        if time.perf_counter() - _SPIN_T0[0] > 0.6:
            return "escaped" if sys.gettrace() is None else "still-traced"


def test_timeout_is_never_silently_swallowed():
    """Known bug behind the skipped SafetyTests timeout test (it can hang).

    When the deadline expires during a call event nested inside the tracer's
    own ``try/except Exception`` (e.g. ControlFlowEmitter.loop_test ->
    Trace.loop_iteration, rewrite.py:145-154), the TimeoutError is swallowed
    and CPython removes the trace function, so ``while True: pass`` runs
    forever. Measured on the M1 laptop: 12 of 30 standalone runs escaped.
    This test is bounded: the user loop gives up after 0.6 s on its own, and
    it stops at the first escape.
    """
    from algoverse import InstrumentationSession

    outcomes = []
    for _ in range(15):
        session = InstrumentationSession(
            algorithm="spin", metadata={"initial": {}}, compact=True, control_flow=True, timeout=0.2
        )
        _SPIN_T0[0] = time.perf_counter()
        try:
            outcomes.append(session.run(_spin_until_escape))
        except TimeoutError:
            outcomes.append("TimeoutError")
            continue
        break
    escaped = [o for o in outcomes if o != "TimeoutError"]
    assert escaped == [], f"timeout swallowed on attempt {len(outcomes)}: {outcomes}"
