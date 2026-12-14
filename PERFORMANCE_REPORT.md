# Performance report

Measured 2026-12-14 on Windows 11 (CPython 3.13, w64devkit GCC 16.2, GDB 18.1),
from a frozen copy of commit `0809b64` outside OneDrive, one program at a time on
an idle laptop.

**The 3 s target is met for Python, Java and, at the median, for C++ on Linux. It
is not met for C++ on Windows.** No speed was gained by recording less.

## Windows benchmark sets (traced wall time per program, seconds)

| Set | Programs | p50 | p95 | max | untraced p50 | at or under 3 s |
|---|---|---|---|---|---|---|
| Python | 62 | 0.27 | 0.47 | 0.52 | 0.11 | 62 |
| Python, second set | 33 | 0.24 | 0.30 | 0.32 | 0.09 | 33 |
| Java | 44 | 1.90 | 2.73 | 3.32 | 0.13 | 42 |
| Java, second set | 34 | 1.94 | 2.69 | 4.64 | 0.13 | 33 |
| C++ | 44 | 6.54 | 12.34 | 25.74 | 0.22 | 0 |
| C++, second set | 33 | 5.23 | 12.25 | 42.07 | 0.26 | 1 |

All 250 programs matched their ground truth. The slowest are `n_queens` (C++,
26 s) and `backtracking_permutations` (C++, 42 s), both deep recursion.

Untraced Python was slower on this run than on the earlier one (0.11 against
0.08 s), and traced time rose by the same ratio. A run made while a game was
using two cores measured Java at 2.2 to 2.9 s; do not compare timings taken on
a busy machine.

## Linux benchmark sets

Ubuntu under WSL2 on the same laptop (CPython 3.14, GCC 15.2, GDB 17.1,
OpenJDK 25), second run of 2026-12-14. All 250 programs matched.

| Set | Programs | p50 | max |
|---|---|---|---|
| Python | 62 / 33 | 0.08 / 0.06 | 0.17 / 0.08 |
| Java | 44 / 34 | 1.22 / 1.26 | 2.21 / 3.75 |
| C++ | 44 | 1.87 | 12.38 |
| C++, second set | 33 | 1.51 | 48.78 |

macOS has not been measured.

## Java first run and repeat run

A recursive quicksort, five runs each. A first run uses a changed source file, so
nothing compiled is reused: median 1.51 s (1.46 to 1.72). Repeat run: median
0.89 s (0.89 to 1.10).

## Cases that stay slow

| Case | Time |
|---|---|
| C++ recursion 900 calls deep | about 84 s (was 148 s) |
| Java recursion 900 calls deep | about 5 s |
| Python, a linked list of 3000 nodes | about 10 s |

The Python case is slow because every line re-reads everything reachable.

## Why C++ is slow

Nearly all of the time is GDB stepping. On Windows each resume costs about 19 ms
and each separately sent command about 15 ms. Queries now travel with the step,
the compiler check is cached and deep stacks are read from the top.

A measurement with a Python-enabled GDB stepped and read locals at about 6 ms per
step. That run covered only 73 steps and decoded no containers or objects, so it
is a floor, not a forecast. A real in-process backend is a rewrite of the adapter,
and the bundled GDB has no Python support, so it also means shipping another
debugger. Nothing was built.
