"""M3: the settrace backend (CPython 3.11) emits the SAME IR as sys.monitoring.

On 3.12+ both backends run in one interpreter (``ALGOVERSE_BACKEND=settrace``
is a test aid), so their event streams can be compared directly: for programs
without exceptions they must be identical apart from timestamps and the
producer's backend name/capabilities. On 3.11 the settrace backend runs the
same replay-fidelity programs (test_m3_reconstruction.py) for real.
"""

from __future__ import annotations

import copy
import importlib.util
import sys
import textwrap

import pytest

from test_m3_reconstruction import PROGRAMS

both = pytest.mark.skipif(sys.version_info < (3, 12), reason="needs both backends in one interpreter")
pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")

# Programs whose event streams must match event for event. "attributes" and
# "generator_and_closure" are not in this list: they have list comprehensions, which 3.12+ inlines into the
# function; legacy settrace fires a ``line`` event on every backward jump inside
# that one line (sys.monitoring LINE does not), so settrace flushes the loop
# variable earlier: same facts, finer ordering. Its final state is compared below.
SAME = ["list_ops", "dict_ops", "set_ops", "nested_and_alias", "recursion", "hinted_slots",
        "deep_nesting", "generator_loop", "objects_loop", "silent_dunder"]
PROGRAMS = dict(PROGRAMS)
PROGRAMS["generator_loop"] = """
    def f(xs):
        seen = []
        def mark(v):
            seen.append(v)
            return v * 2
        def gen(src):
            for v in src:
                yield mark(v)
        out = []
        for y in gen(xs):
            out.append(y)
        xs.append(len(out))
        return out, seen, xs
    ARGS = ([3, 1, 2],)
"""
# structure mode disables LINE on silent lines (no store/mutation/call); a silent
# line that runs a user dunder must still order the earlier store before the
# dunder's frame.enter. settrace never disables lines, so equality proves it.
PROGRAMS["silent_dunder"] = """
    class V:
        def __init__(self, x):
            self.x = x
        def __lt__(self, other):
            return self.x < other.x

    def f(xs):
        n = len(xs)
        best = xs[0]
        i = 1
        while i < n:
            if xs[i] < best:
                best = xs[i]
            i += 1
        return best.x
    ARGS = ([V(3), V(1), V(2), V(0)],)
"""
PROGRAMS["objects_loop"] = """
    class Node:
        def __init__(self, val):
            self.val = val
            self.kids = []

    def f(vals):
        root = Node(0)
        for v in vals:
            n = Node(v)
            root.kids.append(n)
            n.val = v * 10
        root.kids[0].kids.append(Node(-1))
        del root.kids[1].val
        return root
    ARGS = ([1, 2, 3],)
"""


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


def _run(mod, detail, backend, monkeypatch):
    from algoverse import trace

    if backend == "settrace":
        monkeypatch.setenv("ALGOVERSE_BACKEND", "settrace")
    else:
        monkeypatch.delenv("ALGOVERSE_BACKEND", raising=False)
    trace(open=False, detail=detail)(mod.f)(*copy.deepcopy(mod.ARGS))
    ev = list(trace.last.events())
    want = "settrace" if backend == "settrace" or sys.version_info < (3, 12) else "sys.monitoring"
    assert ev[0]["producer"]["backend"] == want
    return [{k: v for k, v in e.items() if k != "t"} for e in ev[1:] if e["k"] != "session.end"]


@both
@pytest.mark.parametrize("detail", ["lines", "structure"])
@pytest.mark.parametrize("name", [n for n in SAME if n in PROGRAMS])
def test_settrace_and_monitoring_emit_identical_ir(name, detail, tmp_path, monkeypatch):
    path = tmp_path / f"prog_b_{name}.py"
    path.write_text(textwrap.dedent(PROGRAMS[name]), encoding="utf-8")
    spec = importlib.util.spec_from_file_location(f"prog_b_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    a = _run(mod, detail, "monitoring", monkeypatch)
    b = _run(mod, detail, "settrace", monkeypatch)
    for i, (x, y) in enumerate(zip(a, b)):
        assert x == y, f"first difference at event {i}:\n monitoring {x}\n settrace   {y}"
    assert len(a) == len(b)


@both
@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_both_backends_reconstruct_the_same_final_objects(name, tmp_path, monkeypatch):
    from _ir import materialise, replay

    path = tmp_path / f"prog_c_{name}.py"
    path.write_text(textwrap.dedent(PROGRAMS[name]), encoding="utf-8")
    spec = importlib.util.spec_from_file_location(f"prog_c_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    out = []
    for backend in ("monitoring", "settrace"):
        ev = _run(mod, "lines", backend, monkeypatch)
        entry = next(e for e in ev if e["k"] == "frame.enter")
        exit_ = next(e for e in reversed(ev) if e["k"] == "frame.exit" and e["fr"] == entry["fr"])
        objs = replay(ev)
        v = exit_["v"]
        out.append(materialise(objs, v["oid"], depth=6) if v["t"] == "ref" else v)
    assert out[0] == out[1]


_EXC = """
def g(out):
    try:
        out[9]
    finally:
        out.append(3)

def f(out):
    try:
        out[5]
    except IndexError:
        out.append(1)
    try:
        try:
            raise ValueError("x")
        except ValueError:
            raise
    except ValueError:
        out.append(2)
    try:
        g(out)
    except IndexError:
        out.append(4)
    return out
ARGS = ([0],)
"""


@pytest.mark.parametrize("backend", ["native", "settrace"])
def test_exception_events_raise_handled_reraise(backend, tmp_path, monkeypatch):
    """raise / handled / re-raise are recorded on both backends. settrace (3.11)
    has no RERAISE event: the re-raise is recorded as ``reconstructed``."""
    path = tmp_path / "prog_exc.py"
    path.write_text(_EXC, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("prog_exc", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    native = "settrace" if sys.version_info < (3, 12) else "monitoring"
    ev = _run(mod, "lines", "settrace" if backend == "settrace" else native, monkeypatch)
    ex = [(e["k"], e["exc"]["type"], e["p"], e["loc"]["l"]) for e in ev if e["k"].startswith("exc.")]
    settrace = backend == "settrace" or native == "settrace"
    rp = "reconstructed" if settrace else "observed"
    assert ex == [
        ("exc.raise", "IndexError", "observed", 10), ("exc.handled", "IndexError", "observed", 11),
        ("exc.raise", "ValueError", "observed", 15), ("exc.handled", "ValueError", "observed", 16),
        ("exc.reraise", "ValueError", rp, 17), ("exc.handled", "ValueError", rp, 18),
        # finally in a callee: entered, re-raised at its end, frame unwinds, then
        # reported again at the call site in the caller, and handled there
        ("exc.raise", "IndexError", "observed", 4), ("exc.handled", "IndexError", "observed", 6),
        ("exc.reraise", "IndexError", rp, 6),
        ("exc.raise", "IndexError", "observed", 21), ("exc.handled", "IndexError", "observed", 22),
    ]
    from algoverse import trace
    from _ir import validate_lines

    assert validate_lines(list(trace.last.events())) == []


def _settrace_env(monkeypatch):
    if sys.version_info >= (3, 12):
        monkeypatch.setenv("ALGOVERSE_BACKEND", "settrace")


def test_settrace_backend_runs_no_user_code(tmp_path, monkeypatch):
    """The dunder/property/metaclass probe under the settrace backend (on 3.11
    it is the native backend, so test_m3_reconstruction covers it there too)."""
    from algoverse import trace
    from test_m3_reconstruction import _DUNDER_PROBE

    _settrace_env(monkeypatch)
    path = tmp_path / "prog_dunder_st.py"
    path.write_text(_DUNDER_PROBE, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("prog_dunder_st", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.f()
    plain = list(mod.CALLS)
    mod.CALLS.clear()
    trace(open=False)(mod.f)()
    assert trace.last.events().__next__()["producer"]["backend"] == "settrace"
    assert mod.CALLS == plain


def test_settrace_leaves_a_foreign_tracer_alone_and_records_a_gap(monkeypatch):
    """A debugger/coverage tracer already installed is never replaced: the
    program runs (untraced by Algoverse) with its own result, the foreign tracer
    keeps seeing it, and the recording says so with a gap."""
    from algoverse import trace

    _settrace_env(monkeypatch)
    seen = []

    def foreign(frame, event, arg):
        if frame.f_code.co_name == "work":
            seen.append(event)
        return foreign

    def work(xs):
        xs.append(len(xs))
        return sum(xs)

    prev = sys.gettrace()
    sys.settrace(foreign)
    try:
        out = trace(open=False)(work)([1, 2])
        assert sys.gettrace() is foreign
    finally:
        sys.settrace(prev)
    assert out == 5
    assert "call" in seen and "line" in seen
    ev = list(trace.last.events())
    gaps = [e for e in ev if e["k"] == "gap"]
    assert gaps and "already in use" in gaps[0]["detail"]
    assert any(e["k"] == "diag" and e["code"] == "tracer_in_use" for e in ev)
    assert trace.last.complete is False


def test_backends_never_write_frame_namespaces():
    """Static guard: no backend writes f_locals/f_globals or reaches for ctypes
    frame APIs (PyFrame_LocalsToFast etc.)."""
    import pathlib
    import re

    import algoverse.tracing as t

    bad = re.compile(r"f_(locals|globals)\s*\[.*\]\s*=(?!=)|f_(locals|globals)\s*\.\s*(update|pop|setdefault|clear|popitem)\s*\(|"
                     r"\bdel\s+\w+\s*\.\s*f_(locals|globals)\s*\[|LocalsToFast|\.\s*f_(locals|globals)\s*=(?!=)|"
                     # the backends' local aliases of f_locals / f_globals
                     r"\b(fl|g)\s*\[.*\]\s*=(?!=)|\b(fl|g)\s*\.\s*(update|pop|setdefault|clear|popitem)\s*\(")
    # ctypes is allowed only in api.py, for the opt-in timeout's async exception
    backend_only = re.compile(r"\bctypes\b")
    import io
    import tokenize

    for p in pathlib.Path(t.__file__).parent.glob("*.py"):
        code_by_line: dict[int, list[str]] = {}
        toks = tokenize.generate_tokens(io.StringIO(p.read_text(encoding="utf-8")).readline)
        for tok in toks:  # code only: docstrings and comments may name the APIs we avoid
            if tok.type not in (tokenize.STRING, tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE):
                code_by_line.setdefault(tok.start[0], []).append(tok.string)
        for n, parts in code_by_line.items():
            line = " ".join(parts)
            assert not bad.search(line), f"{p.name}:{n}: {line}"
            if p.name != "api.py":
                assert not backend_only.search(line), f"{p.name}:{n}: {line}"


_THREADS = """
import threading

def worker(out, k):
    out.append(k * k)

def f(out):
    ts = [threading.Thread(target=worker, args=(out, k)) for k in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return sorted(out)
ARGS = ([],)
"""


@pytest.mark.parametrize("backend", ["native", "settrace"])
def test_user_code_on_other_threads_is_a_recorded_gap(backend, tmp_path, monkeypatch):
    """Only the calling thread is recorded, on both backends; user code running on
    another thread must leave a `lanes` gap (never a silent omission), and the
    program's result is unchanged."""
    import threading

    from algoverse import trace

    if backend == "settrace":
        _settrace_env(monkeypatch)
    else:
        monkeypatch.delenv("ALGOVERSE_BACKEND", raising=False)
    path = tmp_path / "prog_thr.py"
    path.write_text(_THREADS, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("prog_thr", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    hook = threading.gettrace()
    assert trace(open=False)(mod.f)([]) == [0, 1, 4]
    assert threading.gettrace() is hook
    gaps = [e for e in trace.last.events() if e["k"] == "gap"]
    assert any(g["scope"] == "lanes" for g in gaps), gaps
    assert trace.last.complete is False
