"""M3 reconstruction fidelity: replaying the IR alone must rebuild exactly the
objects the real program ended with (list/dict/set ops, nesting, aliasing,
forced address reuse, recursion, generators, closures, handled exceptions).

Each program runs once under ``trace(open=False)``; the returned containers
are located through the entry frame's ``frame.exit`` value (identity, not
names) and compared with the real return value. Dict order is compared too.
"""
from __future__ import annotations

import importlib.util
import textwrap

import pytest

from _ir import materialise, replay, validate_lines

PROGRAMS = {
    "list_ops": """
        def f(a):
            a.append(7); a.extend([8, 9]); a.insert(0, -1); a.pop(); a.pop(0)
            a.remove(3); a.sort(); a.reverse(); a[1:3] = [9, 9, 9]; del a[::2]
            a += [4, 4]; a *= 2; b = a[:]; a.clear(); a.extend(b[:5]); a.sort(key=None, reverse=True)
            return a
        ARGS = ([5, 3, 1, 4, 2, 6],)
    """,
    "dict_ops": """
        def f(d):
            d["x"] = 1; d.update({"y": 2, "z": 3}); d.setdefault("w", 4); d.setdefault("x", 99)
            d.pop("y"); del d["z"]; d["a"] = d.get("a", 0) + 5; d.popitem()
            d |= {"k": [1, 2]}; d["k"].append(3)
            return d
        ARGS = ({"b": 0},)
    """,
    "set_ops": """
        def f(s):
            s.add(10); s.discard(2); s.update({20, 30}); s |= {40}; s -= {30}; s ^= {1, 50}
            t = set(); t.add(1); t.add(2); t.clear(); t.add(3)
            return s, t
        ARGS = ({1, 2, 3},)
    """,
    "nested_and_alias": """
        def f(grid):
            row = grid[0]
            row.append(100)
            grid.append([7])
            grid[-1].extend([8, 9])
            alias = grid
            alias[1][0] = -5
            table = {"r": grid[1]}
            table["r"].append(0)
            return grid, table, alias
        ARGS = ([[1, 2], [3, 4]],)
    """,
    "address_reuse": """
        def f(n):
            keep = []
            for i in range(n):
                tmp = [i] * 3
                tmp.append(-i)
                if i % 3 == 0:
                    keep.append(tmp)
                del tmp
            return keep
        ARGS = (12,)
    """,
    "recursion": """
        def msort(xs):
            if len(xs) <= 1:
                return xs[:]
            m = len(xs) // 2
            a, b = msort(xs[:m]), msort(xs[m:])
            out = []
            while a and b:
                out.append(a.pop(0) if a[0] <= b[0] else b.pop(0))
            out.extend(a or b)
            return out
        def f(xs):
            return msort(xs)
        ARGS = ([5, 2, 9, 1, 7, 3, 8],)
    """,
    "generator_and_closure": """
        def f(xs):
            seen = []
            def mark(v):
                seen.append(v)
                return v * 2
            def gen(src):
                for v in src:
                    yield mark(v)
            out = [y for y in gen(xs)]
            xs.append(len(out))
            return out, seen, xs
        ARGS = ([3, 1, 2],)
    """,
    "bubble_swaps": """
        def f(a):
            n = len(a)
            for i in range(n):
                for j in range(0, n - i - 1):
                    if a[j] > a[j + 1]:
                        a[j], a[j + 1] = a[j + 1], a[j]
                    a[j - n], a[j] = a[j], a[j - n]
            return a
        ARGS = ([5, 1, 4, 1, -3, 5, 2, 2],)
    """,
    "hinted_slots": """
        class Idx(int):
            pass
        def f(a):
            n = len(a)
            b = a
            for i in range(n - 1):
                j = n - 1 - i
                a[i], a[j] = a[j], a[i]
                a[i], a[i] = a[i], a[i]
                b[-1] += 1
                a[(i * 3) % n] = -i
            k = Idx(2)
            a[k] = 99
            a[0] = [5]
            a[0].append(6)
            m = 0
            a[m], m = 7, 1
            g = [0, 0]
            g[m - 1] = a
            h = [[1], [2]]
            h[0] += [3]
            h[1] *= 2
            c = [1, 2]
            d = [3, 4]
            c[0], c = 8, d
            return a, g, h, c, d
        ARGS = ([1, 2, 3, 4, 5, 6],)
    """,
    "deep_nesting": """
        def f(a):
            a[0][0].append(2)
            a[0][0][0] = 9
            a[1]["k"]["z"] = [1]
            a[1]["k"]["z"].append(3)
            a[0][0].insert(0, {"q": 1})
            a[0][0][0]["q"] = 2
            return a
        ARGS = ([[[1]], {"k": {"z": 0}}],)
    """,
    "attributes": """
        class Node:
            def __init__(self, val):
                self.val = val
                self.next = None

        class Stack:
            def __init__(self):
                self.items = []

            def push(self, x):
                self.items.append(x)

            def pop(self):
                return self.items.pop()

        class Slotted:
            __slots__ = ("a",)

            def __init__(self):
                self.a = 1

        def f(xs):
            head = None
            for x in xs:
                n = Node(x)
                n.next = head
                head = n
            head.val = 100
            head.next.next.val = -1
            s = Stack()
            for x in xs:
                s.push([x])
            s.pop()
            s.items[0].append(9)
            s.label = "st"
            del s.label
            s.extra = {"k": [1]}
            s.extra["k"].append(2)
            head.next.tag = "t"
            sl = Slotted()
            sl.a = 5
            boxes = [Node(i) for i in range(3)]
            boxes[1].val = "one"
            pair = (Node(0), [1])
            pair[0].val = 7
            pair[1].append(2)
            return [head, s, sl, boxes, pair]
        ARGS = ([1, 2, 3, 4],)
    """,
    "handled_exception": """
        def f(xs):
            log = []
            for k in (1, 10, 2):
                try:
                    log.append(xs[k])
                except IndexError:
                    log.append(None)
            return log
        ARGS = ([4, 5, 6],)
    """,
}


def _norm(x):
    t = type(x)
    if t is tuple and len(x) == 3 and x[0] == "obj" and type(x[2]) is dict:  # replayed object
        return ("obj", x[1], {k: _norm(v) for k, v in x[2].items()})
    if t is tuple and len(x) == 2 and x[0] == "opaque":
        return x
    if t.__module__ not in ("builtins",) and not isinstance(x, (list, tuple, dict, set, frozenset)):
        slots = [n for c in t.__mro__ for n in vars(c).get("__slots__", ())]
        if hasattr(x, "__dict__") or slots:
            held = {n: getattr(x, n) for n in slots if hasattr(x, n)} | getattr(x, "__dict__", {})
            return ("obj", t.__qualname__, {k: _norm(v) for k, v in held.items()})
        return ("opaque", f"{t.__module__}.{t.__qualname__}")
    if isinstance(x, (list, tuple)):
        return [_norm(v) for v in x]
    if isinstance(x, dict):
        return [(k, _norm(v)) for k, v in x.items()]  # order matters
    if isinstance(x, (set, frozenset)):
        return sorted(x)
    return x


@pytest.fixture(autouse=True)
def _no_open(monkeypatch):
    monkeypatch.setenv("ALGOVERSE_OPEN", "0")


@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_replay_rebuilds_the_real_final_objects(name, tmp_path):
    from algoverse import trace

    path = tmp_path / f"prog_{name}.py"
    path.write_text(textwrap.dedent(PROGRAMS[name]), encoding="utf-8")
    spec = importlib.util.spec_from_file_location(f"prog_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    import copy

    expected = mod.f(*copy.deepcopy(mod.ARGS))
    real = trace(open=False)(mod.f)(*copy.deepcopy(mod.ARGS))
    assert _norm(real) == _norm(expected)  # transparency
    rec = trace.last
    ev = list(rec.events())
    assert rec.outcome == "return" and rec.complete, [e for e in ev if e["k"] in ("gap", "diag")]
    assert validate_lines(ev) == []
    entry = next(e for e in ev if e["k"] == "frame.enter")
    exit_ = next(e for e in reversed(ev) if e["k"] == "frame.exit" and e["fr"] == entry["fr"])
    v = exit_["v"]
    assert v["t"] == "ref"
    objs = replay(ev)
    rebuilt = materialise(objs, v["oid"], depth=6)
    assert _norm(rebuilt) == _norm(real)


def test_live_objects_never_share_an_oid_under_address_reuse(tmp_path):
    """Forced address reuse: temporaries die and their memory is reused; every
    object that is alive at the end must have its own oid (no id() aliasing)."""
    from algoverse import trace

    path = tmp_path / "prog_reuse.py"
    path.write_text(textwrap.dedent(PROGRAMS["address_reuse"]), encoding="utf-8")
    spec = importlib.util.spec_from_file_location("prog_reuse", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    keep = trace(open=False)(mod.f)(30)
    ev = list(trace.last.events())
    objs = replay(ev)
    exit_ = [e for e in ev if e["k"] == "frame.exit"][-1]
    outer = objs[exit_["v"]["oid"]]
    oids = [x[1] for x in outer]
    assert len(set(oids)) == len(oids) == len(keep)
    for oid, real in zip(oids, keep):
        assert materialise(objs, oid) == real


@pytest.mark.parametrize("name", ["hinted_slots", "bubble_swaps", "list_ops", "nested_and_alias", "recursion"])
@pytest.mark.parametrize("detail", ["lines", "structure"])
def test_slot_hints_produce_exactly_the_same_events_as_the_full_diff(name, detail, tmp_path, monkeypatch):
    """The O(1) slot-hint diff is an optimisation only: the IR must be identical
    (ignoring timestamps) to the full identity diff, and it must actually fire."""
    import copy

    from algoverse import trace
    from algoverse.tracing import monitoring

    path = tmp_path / f"prog_h_{name}.py"
    path.write_text(textwrap.dedent(PROGRAMS[name]), encoding="utf-8")
    spec = importlib.util.spec_from_file_location(f"prog_h_{name}", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    def run():
        trace(open=False, detail=detail)(mod.f)(*copy.deepcopy(mod.ARGS))
        rec = trace.last
        evs = [{k: v for k, v in e.items() if k not in ("t",)} for e in rec.events()
               if e["k"] not in ("session", "session.end")]
        return evs, rec._backend.hint_hits

    with_hints, hits = run()
    monkeypatch.setattr(monitoring, "_slot_hints", lambda *a, **k: None)
    monkeypatch.setattr(monitoring, "_ANALYSIS", {})  # per-code analysis cache holds the hinted lines
    without, hits0 = run()
    assert hits0 == 0
    assert with_hints == without
    if name == "hinted_slots":
        assert hits > 0


_DUNDER_PROBE = """
CALLS = []

class Loud:
    def __init__(self):
        self.x = 1
        self.items = []

    def __getattribute__(self, name):
        if not name.startswith("__"):
            CALLS.append(("getattribute", name))
        return object.__getattribute__(self, name)

    def __getattr__(self, name):
        CALLS.append(("getattr", name))
        raise AttributeError(name)

    def __setattr__(self, name, value):
        CALLS.append(("setattr", name))
        object.__setattr__(self, name, value)

    def __eq__(self, other):
        CALLS.append(("eq",))
        return self is other

    def __hash__(self):
        CALLS.append(("hash",))
        return 1

    def __repr__(self):
        CALLS.append(("repr",))
        return "Loud()"

    def __len__(self):
        CALLS.append(("len",))
        return 0

    def __bool__(self):
        CALLS.append(("bool",))
        return True


class FakeDict:
    @property
    def __dict__(self):
        CALLS.append(("fake __dict__",))
        return {"secret": 1}


class Meta(type):
    def __getattribute__(cls, name):
        if not name.startswith("__"):
            CALLS.append(("meta", name))
        return type.__getattribute__(cls, name)


class WithMeta(metaclass=Meta):
    def __init__(self):
        self.v = [1]


def f():
    a = Loud()
    a.x = 2
    a.items.append(3)
    b = FakeDict()
    c = WithMeta()
    c.v.append(2)
    c.w = a
    return a, b, c
"""


def test_attribute_capture_runs_no_user_code(tmp_path):
    """Capturing objects must not call any user dunder, property or metaclass
    hook: the program's own call log is identical traced and untraced."""
    from algoverse import trace

    path = tmp_path / "prog_dunder.py"
    path.write_text(_DUNDER_PROBE, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("prog_dunder", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.f()
    plain = list(mod.CALLS)
    mod.CALLS.clear()
    trace(open=False)(mod.f)()
    assert mod.CALLS == plain
    ev = list(trace.last.events())
    assert validate_lines(ev) == []
    news = {e["type"]["name"]: e for e in ev if e["k"] == "obj.new" and e["type"]["kind"] == "object"}
    assert "Loud" in news and "WithMeta" in news
    assert "FakeDict" not in news  # replaced __dict__: opaque, never read
    loud = news["Loud"]["oid"]
    muts = [(e["op"], e["path"][0]["v"]) for e in ev if e["k"] == "obj.mut" and e["oid"] == loud]
    assert ("attr.set", "x") in muts
    objs = replay(ev)
    assert objs[loud]["x"] == 2
