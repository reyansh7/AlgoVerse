"""M9 structure-mode overhead probe: bubble sort reversed n=N, detail="structure", median of K runs.

    python benchmarks/m9/overhead.py [--n 200] [--runs 9] [--workload bubble|insertion|matrix] [--json out.json]

Overhead = traced wall time / untraced wall time on the same interpreter, trace(open=False) with the
recording kept in memory (no file/hub). Also reports events recorded. Quiet machine required.
"""
from __future__ import annotations
import argparse, json, statistics, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "sdk" / "python"))
from algoverse import trace  # noqa: E402


def bubble_sort(a):
    n = len(a)
    for i in range(n):
        for j in range(0, n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def insertion_sort(a):
    for i in range(1, len(a)):
        key = a[i]
        j = i - 1
        while j >= 0 and a[j] > key:
            a[j + 1] = a[j]
            j -= 1
        a[j + 1] = key
    return a


def matrix_fill(n):
    t = [[0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            t[i][j] = i * j
    return t


WORK = {
    "bubble": (bubble_sort, lambda n: (list(range(n, 0, -1)),)),
    "insertion": (insertion_sort, lambda n: (list(range(n, 0, -1)),)),
    "matrix": (matrix_fill, lambda n: (n // 4,)),
}


def med(xs):
    return statistics.median(xs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--runs", type=int, default=9)
    ap.add_argument("--workload", default="bubble", choices=sorted(WORK))
    ap.add_argument("--json")
    a = ap.parse_args()
    fn, mk = WORK[a.workload]
    base = []
    for _ in range(a.runs + 2):
        args = mk(a.n)
        t = time.perf_counter(); fn(*args); base.append(time.perf_counter() - t)
    traced_fn = trace(open=False, detail="structure")(fn)
    tr, events = [], 0
    for _ in range(a.runs + 2):
        args = mk(a.n)
        t = time.perf_counter(); traced_fn(*args); tr.append(time.perf_counter() - t)
        try:
            events = len(traced_fn.recording.events)  # type: ignore[attr-defined]
        except Exception:
            pass
    b, t = med(base[2:]), med(tr[2:])
    out = {"workload": a.workload, "n": a.n, "python": sys.version.split()[0], "untraced_ms": round(b * 1000, 3), "traced_ms": round(t * 1000, 3), "overhead_x": round(t / b, 2), "events": events}
    print(json.dumps(out))
    if a.json:
        Path(a.json).write_text(json.dumps(out, indent=2))


main()
