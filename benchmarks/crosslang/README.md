# Cross-language equivalent programs

Small programs with the same observable computation in Python, C++, and Java.
Used to prove scene/plan parity (not step-count equality).

| Stem | Idea |
| --- | --- |
| `maxscan` | linear max over a numeric array (unfamiliar vs Jump) |
| `binsearch` | binary search with `lo`/`hi` window |
| Jump (local `/tmp/av-visual/jump-*`) | Jump Game II |

Generate traces and check parity:

```bash
export ALGOVERSE_OPEN=0
algoverse run --no-open --save /tmp/av-crosslang/maxscan-py.avtrace benchmarks/crosslang/maxscan.py
algoverse run --no-open --save /tmp/av-crosslang/maxscan-cpp.avtrace benchmarks/crosslang/maxscan.cpp
algoverse run --no-open --save /tmp/av-crosslang/maxscan-java.avtrace benchmarks/crosslang/MaxScan.java
algoverse run --no-open --save /tmp/av-crosslang/binsearch-py.avtrace benchmarks/crosslang/binsearch.py
algoverse run --no-open --save /tmp/av-crosslang/binsearch-cpp.avtrace benchmarks/crosslang/binsearch.cpp
algoverse run --no-open --save /tmp/av-crosslang/binsearch-java.avtrace benchmarks/crosslang/BinSearch.java
cd packages/trace && npx tsx scripts/dump-plans.mts /tmp/av-crosslang/maxscan-*.avtrace /tmp/av-crosslang/binsearch-*.avtrace
```

Studio screenshots (reduced motion, seek/reverse): `docs/architecture/engine-overhaul/evidence/{maxscan,binsearch}-*-{mid,end}.png`.
