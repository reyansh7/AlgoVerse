# Performance report

Measured 2026-12-13 on Windows 11, on the uncommitted `release/goal-v1` tree,
one program at a time. Linux and macOS have not been measured.

**The 3 s target is met for Python, roughly met for small Java programs, and not
met for C++.** No speed was gained by recording less: traces compared before and
after the C++ change are identical apart from timestamps and paths.

## Benchmark sets (traced wall time per program, seconds)

| Set | Programs | p50 | p95 | max | untraced p50 |
|---|---|---|---|---|---|
| Python | 62 | 0.13 | 0.14 | 0.20 | 0.06 |
| Python, second set | 33 | 0.14 | 0.18 | 0.19 | 0.06 |
| C++ | 44 | 10.4 | 17.6 | 122 | 0.54 |
| C++, second set | 33 | 12.3 | 34.3 | 83 | 0.17 |
| Java | 44 | 3.55 | 4.34 | 4.54 | 0.11 |
| Java, second set | 34 | 3.42 | 4.18 | 4.27 | 0.10 |

## Before and after (median, seconds)

| Set | Before | After |
|---|---|---|
| C++ | 13.8 | 10.4 |
| C++, second set | 13.6 | 12.3 |
| Java | 4.04 | 3.55 |
| Java, second set | 4.10 | 3.42 |

## Cold and warm

Cold is the first run with an empty compile cache; warm is the median of the
next five. Peak memory is for the whole process tree.

| Language | Program | Cold s | Warm s | Peak MB | Events | Trace KB |
|---|---|---|---|---|---|---|
| Python | quick_sort | 0.15 | 0.14 | 21 | 191 | 23 |
| Python | dijkstra | 0.14 | 0.14 | 21 | 183 | 24 |
| C++ | quick_sort | 13.1 | 10.5 | 155 | 178 | 23 |
| C++ | dijkstra | 11.8 | 11.9 | 166 | 131 | 18 |
| Java | quick_sort | 4.19 | 2.86 | 273 | 190 | 24 |
| Java | dijkstra | 4.42 | 3.10 | 280 | 213 | 30 |

## Where the time goes

**Java.** A one-line program took about 3.6 s, so the cost was startup. The
tracer's own source was recompiled on every run; it is now cached, which took
about 1 s off. What remains is mostly two JVM launches. Lighter JIT and GC flags
on the tracer's JVM made no measurable difference.

**C++.** Almost all of it is round trips to GDB over its MI interface. Each
command costs about 14 ms on Windows. The likely cause, not confirmed in GDB's
source, is that GDB polls an idle input pipe with a sleep that Windows rounds up
to a timer tick. A sample program needs several hundred commands. The change in
this round stopped probing plain numbers and functions as if they were
containers. The bundled GDB has no Python support, so the stepping cannot be
moved inside the debugger.

## Ways to reach the target for C++

Each needs a decision or a prototype; none has been built.

1. Bundle a GDB with Python support and step in-process. Changes the toolchain.
2. Prototype another backend (for example LLDB) and benchmark it beside GDB.
3. Batch more commands after each stop. Small gain, about 10% estimated.
