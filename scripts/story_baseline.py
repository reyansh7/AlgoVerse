"""Story-layer baseline measurement.

Quantifies exactly what `algoverse.story` contributes before it is removed.

The story layer (`sdk/python/algoverse/story/profiles.py`, 2.5k lines) resolves
an algorithm from the *function name* and rewrites the event stream through a
per-algorithm transform. That is the core-principle violation identified in
docs/ARCHITECTURE_AUDIT.md §12 P1, and it is scheduled for replacement by
generic event-type narration plus explicit semantic emit.

Removing it will visibly degrade narration. This harness measures the gap so
the replacement can be judged against numbers instead of vibes:

  * how many events carry a description (narration coverage)
  * how many carry a phase (timeline chaptering)
  * how the event stream itself is rewritten (counts and type mix)

Run:  npm run bench:story
Writes: benchmarks/results/story-baseline.json
"""

from __future__ import annotations

import json
import os
from collections import Counter
from pathlib import Path
from typing import Any, Callable

from algoverse import visualize

DATA = [5, 1, 4, 2, 8, 0, 3]
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "benchmarks" / "results" / "story-baseline.json"


# --- the six canonical sorts, undecorated so each can run in both modes ------


def bubble_sort(arr):
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr


def selection_sort(arr):
    n = len(arr)
    for i in range(n):
        m = i
        for j in range(i + 1, n):
            if arr[j] < arr[m]:
                m = j
        if m != i:
            arr[i], arr[m] = arr[m], arr[i]
    return arr


def insertion_sort(arr):
    for i in range(1, len(arr)):
        key = arr[i]
        j = i - 1
        while j >= 0 and arr[j] > key:
            arr[j + 1] = arr[j]
            j -= 1
        arr[j + 1] = key
    return arr


def quick_sort(arr):
    def partition(lo, hi):
        pivot = arr[hi]
        i = lo
        for j in range(lo, hi):
            if arr[j] <= pivot:
                arr[i], arr[j] = arr[j], arr[i]
                i += 1
        arr[i], arr[hi] = arr[hi], arr[i]
        return i

    def qs(lo, hi):
        if lo < hi:
            p = partition(lo, hi)
            qs(lo, p - 1)
            qs(p + 1, hi)

    if arr:
        qs(0, len(arr) - 1)
    return arr


def heap_sort(arr):
    n = len(arr)

    def sift(i, size):
        while True:
            largest = i
            l, r = 2 * i + 1, 2 * i + 2
            if l < size and arr[l] > arr[largest]:
                largest = l
            if r < size and arr[r] > arr[largest]:
                largest = r
            if largest == i:
                break
            arr[i], arr[largest] = arr[largest], arr[i]
            i = largest

    for i in range(n // 2 - 1, -1, -1):
        sift(i, n)
    for end in range(n - 1, 0, -1):
        arr[0], arr[end] = arr[end], arr[0]
        sift(0, end)
    return arr


def merge_sort(arr):
    def sort_range(lo, hi):
        if hi - lo <= 1:
            return
        mid = (lo + hi) // 2
        sort_range(lo, mid)
        sort_range(mid, hi)
        left = [arr[i] for i in range(lo, mid)]
        right = [arr[i] for i in range(mid, hi)]
        i = j = 0
        k = lo
        while i < len(left) and j < len(right):
            if left[i] <= right[j]:
                arr[k] = left[i]
                i += 1
            else:
                arr[k] = right[j]
                j += 1
            k += 1
        while i < len(left):
            arr[k] = left[i]
            i += 1
            k += 1
        while j < len(right):
            arr[k] = right[j]
            j += 1
            k += 1

    sort_range(0, len(arr))
    return arr


SORTS: list[tuple[str, Callable[[list[int]], list[int]]]] = [
    ("bubble_sort", bubble_sort),
    ("selection_sort", selection_sort),
    ("insertion_sort", insertion_sort),
    ("quick_sort", quick_sort),
    ("heap_sort", heap_sort),
    ("merge_sort", merge_sort),
]


def measure(name: str, fn: Callable[..., Any], story: str) -> dict[str, Any]:
    wrapped = visualize(write=False, open_player=False, story=story)(fn)
    result = wrapped(list(DATA))
    trace = wrapped.last_trace
    doc = trace.to_dict() if trace is not None else {}
    events = doc.get("events", [])

    described = sum(1 for e in events if str(e.get("description") or "").strip())
    phases = [
        (e.get("data") or {}).get("phase")
        for e in events
        if (e.get("data") or {}).get("phase")
    ]

    return {
        "algorithm": name,
        "story": story,
        "correct": list(result) == sorted(DATA),
        "events": len(events),
        "eventTypes": dict(sorted(Counter(e.get("type") for e in events).items())),
        "described": described,
        "describedPct": round(100 * described / len(events), 1) if events else 0.0,
        "phased": len(phases),
        "distinctPhases": sorted({p for p in phases}),
        "profile": ((doc.get("metadata") or {}).get("story") or {}).get("profile"),
    }


def main() -> int:
    os.environ.setdefault("ALGOVERSE_NO_PLAYER", "1")

    rows: list[dict[str, Any]] = []
    for name, fn in SORTS:
        for story in ("off", "auto"):
            rows.append(measure(name, fn, story))

    by_key = {(r["algorithm"], r["story"]): r for r in rows}

    print(f"Story-layer baseline (story=off -> story=auto), input {DATA}\n")
    header = (
        f"{'algorithm':<16}{'events':>14}{'described':>22}{'phases':>12}  profile"
    )
    print(header)
    print("-" * len(header))
    for name, _ in SORTS:
        off = by_key[(name, "off")]
        on = by_key[(name, "auto")]
        assert off["correct"] and on["correct"], f"{name} did not sort correctly"
        print(
            f"{name:<16}"
            f"{off['events']:>6} -> {on['events']:<4}"
            f"{off['describedPct']:>9}% -> {on['describedPct']:<6}%"
            f"{off['phased']:>5} -> {on['phased']:<3}"
            f"  {on['profile']}"
        )

    tot_off = sum(by_key[(n, 'off')]["events"] for n, _ in SORTS)
    tot_on = sum(by_key[(n, 'auto')]["events"] for n, _ in SORTS)
    desc_off = sum(by_key[(n, 'off')]["described"] for n, _ in SORTS)
    desc_on = sum(by_key[(n, 'auto')]["described"] for n, _ in SORTS)

    print(
        f"\nTotals: {tot_off} -> {tot_on} events; "
        f"narration coverage {round(100 * desc_off / max(tot_off, 1), 1)}% -> "
        f"{round(100 * desc_on / max(tot_on, 1), 1)}%"
    )
    print(
        "\nThe gap between those two coverage numbers is what generic\n"
        "event-type narration plus explicit semantic emit must close."
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps({"input": DATA, "measurements": rows}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"\nWrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
