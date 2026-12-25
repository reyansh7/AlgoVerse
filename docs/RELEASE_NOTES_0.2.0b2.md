# Algoverse 0.2.0b2 (beta)

The second beta. It fixes tracing gaps found by independent testing of `0.2.0b1`, makes seeking in
long recordings fast, and improves how the engine and Studio draw graphs and maps. `0.2.0b1` is
unchanged on PyPI.

This is a **pre-release**:

```bash
pip install --pre algoverse          # or: pip install algoverse==0.2.0b2
algoverse run solution.py
```

## Fixed

- **C++**: a range-`for` written on one line records every value of its variable. A variable declared
  in the body of a one-line loop is a declared gap instead of a stale value.
- **C++ and Java threads**: a program that starts a second thread runs to the end with its output and
  exit status intact. What the other threads do is not recorded; the recording says so and is marked
  incomplete.
- **Arguments** reach the traced Java and C++ program unchanged.
- **Graphs**: self-loops are drawn; parallel edges show their count.
- **Maps** that Java snapshots whole are shown as inserts and overwrites of one key.
- **Studio** scrubbing through a 20,000-step recording over a large array is about 14 times faster.
- **Java** tracing does fewer debugger round trips per stop with the same recording. Gains depend on
  the program: a loop over a `HashMap` and an `ArrayList` went from 121 s (stopped at the time limit)
  to 15 s, a bubble sort from 6.8 s to 4.4 s, and short programs barely changed.

## Know before you use it

- Algoverse is not a sandbox. Traced code runs with your permissions.
- Threads are not recorded in any language (declared gap, recording incomplete).
- C++ tracing records every step through the debugger and costs time on Windows (about 16 ms a stop).
  It does not work on macOS.
- C++ and Java need a `main`.
- C++: allocating with `return new T`, `f(new T)` or `push_back(new T)` and freeing later makes the
  recording incomplete.
- The animation for the same algorithm differs between languages in step granularity and in how maps
  and queues are read; only three of twelve paired test programs match on every checked dimension (five of the nine that differ are explained in the defect ledger; four are not).

Full list: [CHANGELOG.md](../CHANGELOG.md), [LANGUAGE_SUPPORT.md](../LANGUAGE_SUPPORT.md),
[PERFORMANCE_REPORT.md](reports/PERFORMANCE_REPORT.md).
