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
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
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
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    keep = trace(open=False)(mod.f)(30)
    ev = list(trace.last.events())
    objs = replay(ev)
    exit_ = [e for e in ev if e["k"] == "frame.exit"][-1]
    outer = objs[exit_["v"]["oid"]]
    oids = [x[1] for x in outer]
    assert len(set(oids)) == len(oids) == len(keep)
    for oid, real in zip(oids, keep):
        assert materialise(objs, oid) == real
