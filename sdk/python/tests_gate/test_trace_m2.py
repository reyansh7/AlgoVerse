"""M2 gate for the new ``algoverse.trace`` path (ADR-0001/0003, roadmap M2 AC2/AC5).

Real CPython execution only; no simulated traces.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from collections import deque
from pathlib import Path

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from _ir import materialise, replay, validate_lines

pytestmark = pytest.mark.trace_m2
ROOT = Path(__file__).resolve().parents[3]
needs_monitoring = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+ (settrace on 3.11, sys.monitoring on 3.12+)")


def _load_example(name: str):
    path = ROOT / "examples" / "m2" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"m2_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


def _events():
    from algoverse import trace

    return list(trace.last.events())


# ------------------------------------------------------------- workloads (AC1/AC2)

@needs_monitoring
def test_bubble_example_sorts_the_callers_list_in_place():
    mod = _load_example("bubble_sort")
    data = [64, 34, 25, 12, 22, 11, 90]
    plain = list(data)
    mod.bubble_sort.__wrapped__(plain)
    result = mod.bubble_sort(data)
    assert result is data and data == plain == sorted(plain)
    ev = _events()
    objs = replay(ev)
    arg_oid = next(e for e in ev if e["k"] == "frame.enter")["args"][0]["v"]["oid"]
    assert materialise(objs, arg_oid) == data, "reconstructed final state differs from the real list"


@needs_monitoring
def test_bfs_example_preserves_graph_identity_and_result():
    mod = _load_example("bfs_grid")
    g = mod.grid_graph(mod.WIDTH, mod.HEIGHT, mod.WALLS)
    snapshot = {k: list(v) for k, v in g.items()}
    lists = {k: v for k, v in g.items()}
    expected = mod.shortest_path.__wrapped__(g, 0, mod.WIDTH * mod.HEIGHT - 1)
    got = mod.shortest_path(g, 0, mod.WIDTH * mod.HEIGHT - 1)
    assert got == expected
    assert g == snapshot and all(g[k] is lists[k] for k in g)
    ev = _events()
    assert ev[-1]["k"] == "session.end" and ev[-1]["outcome"] == "return" and ev[-1]["complete"] is True
    kinds = {e["k"] for e in ev}
    assert {"obj.mut", "var.set", "branch", "line", "frame.enter", "frame.exit"} <= kinds


@needs_monitoring
@pytest.mark.parametrize("name", ["bubble_sort", "bfs_grid"])
def test_example_recordings_validate_against_ir_v1_schema(name):
    pytest.importorskip("jsonschema")
    mod = _load_example(name)
    if name == "bubble_sort":
        mod.bubble_sort([5, 3, 1, 4, 2])
    else:
        mod.shortest_path(mod.grid_graph(4, 3, set()), 0, 11)
    ev = _events()
    assert validate_lines(ev) == []
    assert [e["seq"] for e in ev] == list(range(len(ev)))
    assert ev[-1]["events"] == len(ev)


# ------------------------------------------------------------- honesty (AC5)

@needs_monitoring
@pytest.mark.parametrize("name", ["bubble_sort", "bfs_grid"])
def test_producer_never_emits_inferred_or_fabricated_compares(name):
    mod = _load_example(name)
    if name == "bubble_sort":
        mod.bubble_sort([3, 1, 2, 9, 0])
    else:
        mod.shortest_path(mod.grid_graph(3, 3, set()), 0, 8)
    ev = _events()
    assert [e for e in ev if e.get("p") == "inferred"] == []
    # No lens in M2: a compare event would have to come from paired reads, which is forbidden.
    assert [e for e in ev if e["k"] == "compare"] == []
    assert all(e["p"] in ("observed", "reconstructed", "annotated") for e in ev)
    assert all(e["p"] == "reconstructed" for e in ev if e["k"] == "obj.mut")


def _paired_reads(xs):
    s = xs[0] + xs[1]
    return s


@needs_monitoring
def test_paired_reads_produce_no_compare_and_no_branch():
    from algoverse import trace

    trace(open=False)(_paired_reads)([1, 2])
    ev = _events()
    assert not [e for e in ev if e["k"] in ("compare", "branch")]


# ------------------------------------------------------------- fail open, disable, cleanup

def _sorter(a):
    for i in range(len(a)):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def _hooks_released() -> bool:
    if sys.version_info >= (3, 12):
        return all(sys.monitoring.get_tool(i) != "algoverse" for i in range(6))
    return sys.gettrace() is None  # settrace backend (3.11)


@needs_monitoring
def test_internal_fault_in_new_backend_fails_open(monkeypatch, capsys):
    from algoverse import trace
    from algoverse.tracing import monitoring

    def broken(self, *a, **k):
        raise RuntimeError("injected tracer fault")

    monkeypatch.setattr(monitoring.MonitoringBackend, "_flush", broken)
    data = [3, 1, 2]
    out = trace(open=False)(_sorter)(data)
    assert out is data and data == [1, 2, 3]
    rec = trace.last
    assert rec.outcome == "tracer_error" and rec.complete is False
    gaps = [e for e in rec.events() if e["k"] == "gap"]
    assert gaps and gaps[0]["reason"] == "tracer_error"
    assert capsys.readouterr().out == ""
    assert _hooks_released()


@needs_monitoring
def test_hooks_are_released_after_each_session():
    from algoverse import trace

    trace(open=False)(_sorter)([2, 1])
    assert _hooks_released()


def test_algoverse_disable_makes_trace_a_no_op(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_DISABLE", "1")
    from algoverse import trace

    assert trace(_sorter) is _sorter
    assert trace(open=False)(_sorter) is _sorter


@needs_monitoring
def test_context_manager_observes_block_and_keeps_identity():
    from algoverse import trace

    data = [4, 2, 3]
    with trace(open=False) as rec:
        _sorter(data)
        data.append(9)
    assert data == [2, 3, 4, 9]
    ev = list(rec.events())
    assert any(e["k"] == "frame.enter" and e["fn"]["name"] == "_sorter" for e in ev)
    assert ev[-1]["k"] == "session.end"


@needs_monitoring
def test_save_writes_ndjson(tmp_path):
    from algoverse import trace

    trace(open=False, save=str(tmp_path / "r.avtrace"))(_sorter)([3, 2, 1])
    lines = (tmp_path / "r.avtrace").read_text(encoding="utf-8").splitlines()
    first, last = json.loads(lines[0]), json.loads(lines[-1])
    assert first["k"] == "session" and first["version"] == "1.0"
    assert last["k"] == "session.end" and last["events"] == len(lines)


# ------------------------------------------------------------- reconstruction property

PROGRAM = st.lists(st.one_of(
    st.tuples(st.just("append"), st.integers(-9, 9)),
    st.tuples(st.just("pop")),
    st.tuples(st.just("popleft")),
    st.tuples(st.just("set"), st.integers(0, 9), st.integers(-9, 9)),
    st.tuples(st.just("insert"), st.integers(-2, 8), st.integers(-9, 9)),
    st.tuples(st.just("swap"), st.integers(0, 9), st.integers(0, 9)),
    st.tuples(st.just("reverse")),
    st.tuples(st.just("sort")),
    st.tuples(st.just("dset"), st.integers(0, 4), st.integers(-9, 9)),
    st.tuples(st.just("ddel"), st.integers(0, 4)),
    st.tuples(st.just("sadd"), st.integers(0, 6)),
    st.tuples(st.just("sdel"), st.integers(0, 6)),
), max_size=14)


def _mutate(xs, d, s, q, ops):
    for op in ops:
        kind = op[0]
        if kind == "append":
            xs.append(op[1])
        elif kind == "pop" and xs:
            xs.pop()
        elif kind == "popleft" and q:
            q.popleft()
        elif kind == "set" and xs:
            xs[op[1] % len(xs)] = op[2]
        elif kind == "insert":
            xs.insert(op[1], op[2])
            q.append(op[2])
        elif kind == "swap" and len(xs) > 1:
            i, j = op[1] % len(xs), op[2] % len(xs)
            xs[i], xs[j] = xs[j], xs[i]
        elif kind == "reverse":
            xs.reverse()
        elif kind == "sort":
            xs.sort()
        elif kind == "dset":
            d[op[1]] = op[2]
        elif kind == "ddel" and op[1] in d:
            del d[op[1]]
        elif kind == "sadd":
            s.add(op[1])
        elif kind == "sdel":
            s.discard(op[1])
    return len(xs)


@needs_monitoring
@settings(max_examples=60, deadline=None, derandomize=True, database=None,
          suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(data=st.lists(st.integers(-9, 9), max_size=8), ops=PROGRAM)
def test_reconstructed_state_equals_real_state(data, ops):
    from algoverse import trace

    xs, d, s, q = list(data), {0: 1, 1: 2}, {1, 2}, deque(data)
    trace(open=False)(_mutate)(xs, d, s, q, list(ops))
    ev = _events()
    objs = replay(ev)
    args = {a["name"]: a["v"]["oid"] for a in next(e for e in ev if e["k"] == "frame.enter")["args"]
            if a["v"]["t"] == "ref"}
    assert materialise(objs, args["xs"]) == xs
    assert materialise(objs, args["d"]) == d
    assert materialise(objs, args["s"]) == s
    assert materialise(objs, args["q"]) == list(q)


# ------------------------------------------------------- loop-target re-binding

@needs_monitoring
def test_for_target_bound_to_the_same_value_is_still_recorded():
    """Each iteration binds the target. Dropping the store when the value is
    unchanged loses the iteration, so a repeated element cannot be located."""
    from algoverse import trace

    @trace
    def run(xs):
        total = 0
        for item in xs:
            total += item
        for item in xs:
            if item > 100:
                continue
        for item in []:
            pass
        return total

    assert run([7, 7, 5, 5, 5]) == 29
    bound = [e["v"]["v"] for e in _events() if e["k"] == "var.set" and e["name"] == "item"]
    assert bound == [7, 7, 5, 5, 5] * 2
