# Performance report

Measured 2026-12-14 from a frozen copy of commit `83d939a` outside OneDrive, one program at a time,
on one laptop (HP Omen 16, Ryzen 7 7840HS) with nothing else running (2% load after the run).
Windows 11: CPython 3.13.11, w64devkit GCC 16.2, GDB 18.1, JDK 26. Linux: Ubuntu under WSL2:
CPython 3.14.4, GCC 15.2, GDB 17.1, OpenJDK 25. macOS has not been measured.

**The 3 s target is met for Python and Java, and for typical C++ programs on Linux. It is not met
for C++ on Windows.** No speed was gained by recording less.

## Benchmark sets (traced wall time per program, seconds)

`python benchmarks/unseen/run.py --jobs 1` and `python benchmarks/fresh/run.py --jobs 1`. All 250
programs matched their ground truth on both systems.

| Windows set | Programs | p50 | p95 | max | untraced p50 | at or under 3 s |
|---|---|---|---|---|---|---|
| Python | 62 | 0.17 | 0.19 | 0.30 | 0.07 | 62 |
| Python, second set | 33 | 0.17 | 0.19 | 0.20 | 0.06 | 33 |
| Java | 44 | 1.51 | 2.03 | 2.60 | 0.10 | 44 |
| Java, second set | 34 | 1.51 | 2.08 | 2.83 | 0.11 | 34 |
| C++ | 44 | 4.90 | 9.27 | 24.69 | 0.25 | 2 |
| C++, second set | 33 | 4.36 | 10.46 | 35.37 | 0.25 | 6 |

| Linux set | Programs | p50 | max |
|---|---|---|---|
| Python | 62 / 33 | 0.06 / 0.05 | 0.10 / 0.07 |
| Java | 44 / 34 | 1.11 / 1.16 | 2.01 / 3.40 |
| C++ | 44 | 1.45 | 10.93 |
| C++, second set | 33 | 1.43 | 44.21 |

The slowest programs are deep recursion: `n_queens` and `backtracking_permutations`.

Timings on this laptop move with its load: earlier runs the same day measured Windows medians up to
40% higher for Java and C++.

## First run, repeat run, compile cache

`python benchmarks/unseen/perf.py`. A first run compiles; a repeat run reuses the compiled binary.

| Program | Windows first / repeat | Linux first / repeat | Events | Recording |
|---|---|---|---|---|
| Python quicksort | 0.18 / 0.18 | 0.05 / 0.05 | 191 | 23 KB |
| Python Dijkstra | 0.17 / 0.17 | 0.05 / 0.05 | 183 | 24 KB |
| Java quicksort | 2.47 / 0.96 | 2.02 / 0.55 | 190 | 24 KB |
| Java Dijkstra | 2.61 / 1.09 | 2.36 / 0.87 | 213 | 30 KB |
| C++ quicksort | 6.39 / 3.71 | 1.67 / 0.73 | 178 | 23 KB |
| C++ Dijkstra | 7.33 / 5.37 | 4.52 / 3.34 | 131 | 18 KB |

Event counts are the Windows ones.

## Import cost and Studio size

- `import algoverse`: 17.7 ms over a bare interpreter (`benchmarks/m7/gate.py`, limit 30 ms).
- Studio's first load: 152 KB of compressed script and style.
- Studio rendering speed was not measured again for this release. The last recorded figure is a
  32 ms p95 frame at 50,000 elements, short of 60 frames per second
  (`benchmarks/m5/results-paint.json`).

## Large recordings and memory

Linux, Python, peak resident memory of the largest process in the run.

| Program | Time | Events | On disk | Peak memory | Recording |
|---|---|---|---|---|---|
| 500,000-iteration loop | 5.1 s | 1,411,585 | 181 MB | 766 MB | cut at the size limit, marked incomplete |
| 1,500,000-iteration loop | 5.8 s | 1,525,115 | 200 MB | 838 MB | cut at the size limit, marked incomplete |

Both programs printed their correct output. **A long-running program can cost most of a gigabyte of
memory** before the 200 MB recording limit stops it. Memory for C++ and Java was not measured.

## Cases that stay slow

| Case | Time |
|---|---|
| C++ recursion 900 calls deep | about 84 s on Windows |
| Java recursion 900 calls deep | about 5 s |
| Python, a linked list of 3000 nodes | about 10 s |

These three were measured at commit `0809b64`. The Python case is slow because every line re-reads
everything reachable.

## Why C++ is slow on Windows

Nearly all of the time is GDB stepping: each resume costs about 19 ms and each separately sent
command about 15 ms. Queries travel with the step, the compiler check is cached and deep stacks are
read from the top. A faster design needs an in-process GDB backend, which the bundled debugger cannot
host. Nothing was built.
