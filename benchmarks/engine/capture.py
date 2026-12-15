"""Supplement the 250 recordings retained by unseen/run.py and fresh/run.py."""
from __future__ import annotations

import argparse
import itertools
import json
import os
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "unseen"))
import run as unseen  # noqa: E402


PRIM = """import sys
def f(cost):
    used = {0}
    total = 0
    while len(used) < len(cost):
        weight, vertex = min((cost[u][v], v) for u in used
                             for v in range(len(cost)) if v not in used)
        total += weight
        used.add(vertex)
    return total

n = int(input())
cost = [list(map(int, input().split())) for _ in range(n)]
answer = f(cost)
print(answer)
print("#ret=" + str(answer), file=sys.stderr)
"""

# Sorted values alone cannot establish a heap. Jagged, out-of-range data
# and a scalar lookup table provide no evidence of adjacency or tree links.
AMBIGUOUS = """import sys
def f(heap, graph, tree):
    alias = heap
    alias[2] = graph[1][0] + tree["left"]
    return heap[2]

r = [2, 3, 5, 7]
answer = f(r, [[42, 10], [12], []], {"left": 4, "right": 8})
print(answer)
print("#ret=" + str(answer), file=sys.stderr)
"""


def spanning_cost(matrix: list[list[int]]) -> int:
    """Enumerate every spanning tree independently of Prim's greedy choices."""
    vertices = range(len(matrix))
    costs = []
    for edges in itertools.combinations(itertools.combinations(vertices, 2), len(matrix) - 1):
        seen = {0}
        for _ in vertices:
            for u, v in edges:
                if u in seen or v in seen:
                    seen.update((u, v))
        if len(seen) == len(matrix):
            costs.append(sum(matrix[u][v] for u, v in edges))
    return min(costs)


def cases(seed: int):
    rng = random.Random(seed)
    values = [rng.randrange(-7, 8) for _ in range(6)]
    for lang in unseen.FILES:
        _, source, stdin = next(p for p in unseen.programs(lang) if p[0] == "bubble")
        old = "5, 2, 9, 1, 5"
        if source.count(old) != 1:
            raise ValueError(f"expected one bubble input in {lang}")
        yield lang, "bubble_seed", source.replace(old, ", ".join(map(str, values))), stdin, values
    for n in (4, 5):
        matrix = [[0] * n for _ in range(n)]
        for i, j in itertools.combinations(range(n), 2):
            matrix[i][j] = matrix[j][i] = rng.randrange(1, 20)
        stdin = f"{n}\n" + "".join(" ".join(map(str, row)) + "\n" for row in matrix)
        yield "py", f"prim_{n}", PRIM, stdin, spanning_cost(matrix)
    yield "py", "ambiguous", AMBIGUOUS, "", 16


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--seed", type=int, default=1729)
    args = parser.parse_args()
    keep = args.directory.resolve() / "extra"
    keep.mkdir(parents=True, exist_ok=False)
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(unseen.SDK), "BENCH_KEEP": str(keep)}
    results = []
    for lang, name, source, stdin, expected in cases(args.seed):
        result = unseen.check(lang, name, source, stdin, env)
        results.append({**result, "seed": args.seed, "expected": expected})
        print(lang, name, result["fail"] or "ok", flush=True)
    with (args.directory / "extra.json").open("x", encoding="utf-8") as out:
        json.dump(results, out, indent=1)
    return int(any(row["fail"] for row in results))


if __name__ == "__main__":
    raise SystemExit(main())
