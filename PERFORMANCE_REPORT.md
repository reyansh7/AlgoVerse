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

## Update: what was measured and changed after 0.2.0 was frozen (commit `cb56982`)

Windows 11, GCC 16.2, GDB 18.1, one program at a time, same laptop. Every number below is from a
single controlled program, not from the benchmark medians (those were run two at a time next to a
browser and are not comparable with the table above).

**Where a C++ trace spends its time** (quicksort, 46 lines, 178 events, warm compile cache):

| Part | Seconds |
|---|---|
| GDB resumes with their queued queries (76, 16 ms each; 5 of them 67 ms for deep reads) | 1.58 |
| Queries sent alone: `-data-evaluate-expression`, 45 times, 15.5 ms each | 0.70 |
| `-break-insert`, 29 times, 15.3 ms each | 0.44 |
| `-gdb-set`, 8 times | 0.12 |
| Other commands (loading symbols 0.19, stack reads, finish) | 0.54 |
| Python-side analysis, process start, tool discovery | about 1.1 |

Every command sent alone costs about 15 ms whatever it does, because Windows GDB looks at its input
pipe once per timer tick. Python's own work is small (cProfile: about 0.14 s parsing GDB's output).

**Change.** The 7 start-up settings, every entry breakpoint and the per-line recovery breakpoints are
independent, so they are now sent in one write (`GdbSession.cmd_many`). GDB wait time fell from 3.38 s
to about 2.4 s. The recording is identical event for event (178 events, compared after removing
timestamps and ids).

| Program | Before | After |
|---|---|---|
| C++ quicksort, warm | 4.45 s | 4.0 to 4.05 s (three runs; one 4.6 s outlier) |
| C++ 6-line program, warm | 1.22 to 1.27 s | 1.1 to 1.3 s |
| C++ 6-line program, new source (compiles) | about 1.5 s | about 1.5 s |

**The 3 s target is still not met on Windows for a C++ program of about 100 steps or more.** Three
programs that are in neither benchmark set, warm, median of four runs:

| Program (unseen) | Language | Lines | Events | Warm median |
|---|---|---|---|---|
| KMP prefix function and search | Python | 29 | 317 | 0.18 s |
| Longest increasing subsequence (patience sorting) | Java | 35 | 277 | 1.20 s |
| Kruskal with union-find | C++ | 43 | 395 | **5.22 s** |

For C++ the floor is one GDB resume per source line at about 15 ms: Kruskal makes 175 resumes
(2.6 s) plus 29 first-time reads and start-up, 3.6 s of GDB waits in all. Getting under 3 s would
mean not stopping at every line, which loses lines and values; that was not done. A 6-line program
traces in 1.1 to 1.3 s. The queries the tracer cannot know in advance (29 to 45 first-time reads per
run) and the 15 ms per resume both need a different debugger interface. No backend was replaced.

Tool discovery (compiler, debugger, standard) is about 0.4 s of the remainder. It is not cached across
runs on purpose: a cached path to a removed or upgraded toolchain would be a worse failure than 0.4 s.

**One-off cold start.** The first C++ run after the machine had been idle took 6.1 s for a six-line
program; the next run with new source took 1.5 s. The difference is the operating system and
antivirus reading the compiler and debugger from disk, not compilation (g++ itself takes 0.15 s).

## Update: Studio checks of this pass (Chromium, 1440 x 900 and 390 x 844)

- Kruskal in C++ (152 steps): moving forward through every step and then backward through every
  step gave the same screen for all 152, and 8 random jumps matched.
- Keyboard: Home, End, left, right and the shortcuts list work with real key presses.
- The 390-pixel layout stacks the panels with no horizontal scroll.
- The exported HTML makes no request beyond itself (one HTML file of 551 KB).
- Studio frame speed was not measured again.

## Update: 0.2.0b1 pass (output capture, archived web app)

Measured 2026-12-15 on the same laptop (Windows 11, GCC 16.2, GDB 18.1, JDK 26, CPython 3.13.11), at
the commit before the report was rewritten. These runs were **not** done on a quiet machine (the
Studio checks and a CI-style build ran just before), so compare them with the earlier tables only
roughly: earlier runs on this laptop moved by up to 40%.

**What changed that could cost time.** Every recording now also keeps the program's stdout and stderr
(one `x-io` event per stream that produced output, at most 256 KiB each). The `gdbmi.py` diff is 21
added lines, all for capture, and the traced event sequence is unchanged (table below). No step is
skipped.

| Check | Result |
|---|---|
| C++ fidelity, 5 programs traced with the code before and after the change | Kruskal (394 events), matrix spiral (63) and backtracking permutations (1,721) are identical event for event after removing the per-run timestamps and session ids. Each recording gains one `x-io` event and its `events` count rises by one. Line events are unchanged in all 5 (e.g. 171 / 171, 865 / 865). |
| The two that differ | Both differ in **uninitialised program memory**, which also differs between two runs of the *old* code: a never-written `int` reads 32758 or 32759 across runs of either build (before: 32758, 32758, 32759, 32758, 32758; after: 32759, 32758, 32758, 32758, 32758), and a heap value reads 9862848 in one old run and 11960000 in another. |
| `benchmarks/unseen/run.py` | Python 62 / 62 (median 0.17 s, max 0.84 s); C++ 44 / 44 (median 5.02 s, max 24.18 s); Java 44 / 44 (median 2.04 s, max 3.43 s) |
| `benchmarks/fresh/run.py` | Python 33 / 33 (median 0.14 s, max 0.17 s); C++ 33 / 33 (median 4.25 s, max 36.20 s); Java 34 / 34 (median 1.53 s, max 2.27 s) |
| `benchmarks/oracle/oracle.py` | 60 / 60 recorded values match ground truth |

For C++ the medians (5.02 s and 4.25 s) are in the same range as the earlier table (4.90 s and
4.36 s); the 3 s target is still **not** met for C++ on Windows from about 100 steps up, and the
reason is unchanged (one debugger resume per source line). The Java unseen median is 2.04 s against
1.51 s before; the same programs, same code path, a busier machine. It was not re-measured on a quiet
machine, so this report cannot say how much of the difference is noise.

**Studio bundle.** Built from the committed source on 2026-12-15: 152,789 bytes compressed
(script 145,514 + style 7,275), as before. The wheel is 535,785 bytes and the sdist 588,345 bytes.
`import algoverse` was not re-measured in this pass; CI's gate (limit 30 ms) passed on the pushed commit.

**Studio end-to-end.** 46 / 46 Playwright tests pass locally and in CI, including the new output
panel tests and the Finished-step pointer check.

## Update: Java read batching (this branch)

The Java tracer spent 70 to 85 % of each stop in JDWP round trips (about 100 to 130 µs each on Windows `dt_shmem`). It now reads all locals, statics and object fields of a stop in one call, caches boxed values, and skips re-reading what the previous line of bytecode cannot have changed (read from the class file; skipping is off for a second thread, a cyclic container or an unreadable class file; `ALGOVERSE_JDI_FULL_READS=1` forces every read).

Measured on the final code on Windows, one run each, on an otherwise idle machine, against the commit before the change (`ddfeb77~1`). Wall seconds of `algoverse run`, including about 2 s of fixed JVM and javac cost. Recordings were compared event by event (ignoring `t`, `session.session`, `session.created`); stdout, stderr and exit status were equal.

| Program | Events | Before | After | Speed-up | Recording |
|---|---|---|---|---|---|
| bubble sort, `int[70]` | 10,145 | 6.8 s | 4.4 s | 1.5 x | identical |
| 30 x 30 DP grid | 3,652 | 6.2 s | 4.4 s | 1.4 x | identical |
| fill and sum `int[300]` in one-line loops | 1,775 | 3.8 s | 3.7 s | 1.0 x | identical |
| recursive `fib(15)` | 8,891 | 4.5 s | 4.4 s | 1.0 x | identical |
| HashMap + ArrayList, 600 iterations | 2,079 after | 121.3 s (cut off at the 120 s tracing budget after 2,060 events) | 14.8 s (ran to the end) | at least 8 x | identical up to the cut-off |

The gain is large when a stop reads many objects (maps, lists of boxed values), moderate for arrays, and absent for one-line loops and plain recursion, which have little to skip. The `int[300]` and map recordings say `complete: false` before and after, because containers over 256 elements are recorded in part. The one-run timings vary by some tenths of a second.

C++ is unchanged: about 16 ms a stop, about 85 % of it GDB's own stepping. A real gain needs a different mechanism (breakpoint-driven stepping or selective instrumentation) and is not part of this release.
