"""A library call in a loop must be recorded on every iteration.

Returning DISABLE from the call callback turns that instruction off, so a
second heappop used to disappear and its list edit was never diffed.
"""

from __future__ import annotations

import importlib.util
import sys
import textwrap


def _load(tmp_path, name: str, source: str):
    path = tmp_path / f"{name}.py"
    path.write_text(textwrap.dedent(source), encoding="utf-8")
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_every_heappop_in_a_loop_is_recorded(tmp_path, monkeypatch):
    from algoverse import trace

    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    mod = _load(tmp_path, "heap_repeat", """
        import heapq
        def f(nums, k):
            for i in range(len(nums)):
                nums[i] = -nums[i]
            heapq.heapify(nums)
            ans = 0
            for _ in range(k):
                ans = -heapq.heappop(nums)
            return ans, list(nums)
    """)
    ans, left = trace(open=False)(mod.f)([3, 2, 1, 5, 6, 4], 2)
    assert (ans, left) == (5, [-4, -3, -2, -1])
    ev = list(trace.last.events())
    pops = [e for e in ev if e["k"] == "call.native" and e["fn"] == "heapq.heappop"]
    # CPython 3.11's profile hook does not expose a module function's argument, so
    # the call is not named there. The list's two changes must be recorded everywhere.
    assert len(pops) == (2 if sys.version_info >= (3, 12) else 0)
    replaces = [e for e in ev if e["k"] == "obj.mut" and e.get("op") == "replace"]
    assert [e["snap"]["len"] for e in replaces] == [5, 4]


def test_the_same_mutating_call_site_fires_twice(tmp_path, monkeypatch):
    from algoverse import trace

    monkeypatch.setenv("ALGOVERSE_OPEN", "0")
    mod = _load(tmp_path, "sort_repeat", """
        def f(a):
            a.sort()
            a.sort(reverse=True)
            return a
    """)
    assert trace(open=False)(mod.f)([3, 1, 2]) == [3, 2, 1]
    sorts = [e for e in trace.last.events() if e["k"] == "call.native" and e["fn"] == "list.sort"]
    assert len(sorts) == 2
