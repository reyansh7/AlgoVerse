"""A/B helper: bubble_sort n=200 traced (structure, lines) with the SDK from a
given checkout root, so two versions can be compared on one machine.

    <python> benchmarks/m2/ab_bubble.py <checkout-root> benchmarks/m1-baseline/bench_m1.py
"""
import importlib.util
import os
import statistics
import sys
import time

root = sys.argv[1]
sys.path.insert(0, os.path.join(root, "sdk", "python"))
spec = importlib.util.spec_from_file_location("bench_m1", sys.argv[2])
m1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m1)  # type: ignore[union-attr]
import algoverse  # noqa: E402
from algoverse import trace  # noqa: E402

print(algoverse.__file__)
for detail in ("structure", "lines"):
    f = trace(open=False, detail=detail)(m1.bubble_sort)
    ts = []
    for _ in range(7):
        a = list(range(200, 0, -1))
        t = time.perf_counter()
        f(a)
        ts.append((time.perf_counter() - t) * 1e3)
    print(detail, round(statistics.median(ts), 1), "ms", len(list(trace.last.events())), "ev")
