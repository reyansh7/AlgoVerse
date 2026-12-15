# Cross-language equivalent programs

Small programs with the same observable computation in Python, C++, and Java.
Used to prove scene/plan parity (not step-count equality) via `dump-plans.mts`.

| Stem | Idea | Expected scene |
| --- | --- | --- |
| `maxscan` | linear max over a numeric array | `array` |
| `binsearch` | binary search with `lo`/`hi` window | `array` |
| `fib` | recursion / call tree | `structures` |
| `paths` | 2D DP table (unique paths) | `structures` |
| `bfs` | queue BFS over list-of-lists adjacency | `structures` |
| `bfs_map` | queue BFS over dict/map adjacency (Python dict, Java HashMap+ArrayDeque, C++ unordered_map+queue) | `graph` |
| `freq` | map/dict counting | `structures` |
| `alias` | linked nodes with an aliasing ref | `structures` |
| `strwindow` | two-pointer string window (`left < right`) | `structures` |
| `maxscan_renamed` | renamed variables (Python) | `array` |
| `maxscan_alt` | alternative implementation (Python) | `array` |
| `negative_scalar` | negative recognition (scalars only) | `generic` |
| `heldout/twosum` | held-out pair sum (not in training fixtures) | `array` |

Jump Game II (local `/tmp/av-visual/jump-*`) remains the original cross-lang bar fixture.

Generate traces and check parity:

```bash
export ALGOVERSE_OPEN=0
mkdir -p /tmp/av-crosslang
for stem in maxscan binsearch fib paths bfs bfs_map freq alias strwindow negative_scalar; do
  algoverse run --no-open --save /tmp/av-crosslang/${stem}-py.avtrace benchmarks/crosslang/${stem}.py
  algoverse run --no-open --save /tmp/av-crosslang/${stem}-cpp.avtrace benchmarks/crosslang/${stem}.cpp
  # Java: PascalCase source next to the stem (Bfs.java, BfsMap.java, …)
done
# Held-out
algoverse run --no-open --save /tmp/av-crosslang/heldout-twosum-py.avtrace benchmarks/crosslang/heldout/twosum.py
cd packages/trace && npx tsx scripts/dump-plans.mts /tmp/av-crosslang/*.avtrace
```

Studio screenshots (reduced motion, seek/reverse): `docs/architecture/engine-overhaul/evidence/`.
