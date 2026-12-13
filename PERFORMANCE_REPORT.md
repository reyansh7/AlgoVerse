# Performance report

Measured 2026-12-14 on Windows 11, on the committed `release/goal-v1` code, one
program at a time.

**The 3 s target is met for Python, Java and, at the median, for C++ on Linux. It
is not met for C++ on Windows.** No speed was gained by recording less.

## Windows benchmark sets (traced wall time per program, seconds)

| Set | Programs | p50 | p95 | max | untraced p50 | at or under 3 s |
|---|---|---|---|---|---|---|
| Python | 62 | 0.21 | 0.24 | 0.27 | 0.08 | 62 |
| Python, second set | 33 | 0.20 | 0.21 | 0.22 | 0.07 | 33 |
| Java | 44 | 1.76 | 2.65 | 2.76 | 0.12 | 44 |
| Java, second set | 34 | 1.86 | 2.73 | 3.76 | 0.13 | 33 |
| C++ | 44 | 6.69 | 10.39 | 25.58 | 0.26 | 0 |
| C++, second set | 33 | 5.53 | 12.54 | 41.31 | 0.26 | 0 |

C++ medians varied between about 5.5 and 6.7 s from run to run on this machine.
Alternating old and new code on the same programs showed no difference beyond
that noise.

## Linux benchmark sets

Ubuntu under WSL2 on the same laptop.

| Set | Programs | p50 | max | at or under 3 s |
|---|---|---|---|---|
| Python | 62 / 33 | 0.06 / 0.07 | 0.09 | all |
| Java | 44 / 34 | 1.28 / 1.29 | 3.45 | nearly all |
| C++ | 44 | 1.54 | 11.67 | 36 |
| C++, second set | 33 | 1.64 | 50.86 | 27 |

macOS has not been measured.

## Earlier measurements (median, seconds)

| Set | Earlier in this release | Now |
|---|---|---|
| C++ | 13.8, then 10.4 | 6.69 |
| C++, second set | 13.6, then 12.3 | 5.53 |
| Java | 4.04, then 3.55 | 1.76 |
| Java, second set | 4.10, then 3.42 | 1.86 |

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
