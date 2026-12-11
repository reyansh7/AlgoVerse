# Progress: release mission (2026-12-11)

Verdict so far: **NO-GO**. Nothing committed, pushed or published. Never `git checkout` a file that was
modified before this session. Diff snapshot: session scratchpad `session-m1.patch`.

## Fixed (regressions in `tests/test_release_fixes.py`)
Java main class, JDK step filter, recursion frames, user objects/statics. C++ recursion (stack depth),
calls inside `return`, unwind recovery, pointer struct graphs (`cxx_objects.py`). C-family stderr/stdout.
GDB chunked reads (legacy.cpp >300s -> 96s). `run` stdout clean, honours ALGOVERSE_OPEN. NUL stdin.
User site-packages excluded. C# crash. Gap reasons schema-valid. Studio: constant index bound drawn,
panel card no longer clipped. Python binary-search example verified in browser.

Also done: items 1-4 and 6 of the old list; tsc `--ignoreConfig`; `requires-python>=3.11`; Java arrays
tracked by object identity; schema shapes (exc, outcome, snapshot->replace); C++ return values via entry
breakpoints; templates. Benchmark `python benchmarks/unseen/run.py` (stdio+exit parity, schema, complete,
call count, return value, final array): py 52/52, cpp 29/29, java 26/26.

Since then: benchmark is 150 programs, all passing, with per-event invariants; container caps raise
gaps; README rewritten; `FINAL_AUDIT.md` written (NO-GO).

## Final release mission (2026-12-11, second session)
Run heavy jobs one at a time, foreground, <10 min chunks (machine is short of memory; a
background run was reaped). Close stdin (`< /dev/null`) or `algoverse run` waits on it.

Done and verified:
- Full pytest before the fixes below: 590 passed, 14 skipped, 6 xfailed, 0 failed.
- New oracle `benchmarks/oracle/oracle.py` (10 programs x py/cpp/java): all 30 match.
- Fixed: stale caller locals at mid-line calls (all 3 tracers); C++ frame args, changed
  parameters, reference aliasing, unconstructed containers read as data, vectors > 4096
  silently skipped, trailing digits of stdout swallowed; POSIX signal exit (`-n`, CLI
  re-raises; untested on Linux). Tests: `tests/test_trace_fidelity.py` (23 pass).

Later in the same session:
- C++: strings inside any container, `unordered_map<string,..>`, never-read containers now
  raise a gap, half-built vectors no longer reported as cut.
- C++ speed: Windows GDB stalls 15 ms whenever its input pipe is empty (verified), so queries
  are batched per stop (`GdbSession.prefetch`). Recordings identical to before batching.
  Do not add `set can-use-hw-watchpoints 0`: it did not help in a real session.

## Open work, in order
1. perf.py numbers; Studio Playwright (seek = step forward = step back; footnote overlap).
2. Interactive stdin check; Linux C++/Java (signal exit untested there); CI (tests must fail,
   not skip, without toolchains); publish.yml; PyPI name; wheel/sdist; README.
3. Frozen-tree verification (pytest, 150 benchmark, oracle, engine, tsc, gate), advisor,
   FINAL_AUDIT.md. Ask before commit/push.

## Known limitations
- C++ about 200ms per step; benchmark median 13s per program, max 64s.
- Java startup about 5s per run.
- CPython 3.11 records no call.native for module functions such as heapq.
- TS/C# deferred issues: `fs` types, C# stderr on stdout.

## Session 3 log (2026-12-12): drive to GO/NO-GO. Local commits only; the user does all pushing.
- Step 0 done: work committed locally in 9 commits (59a3702..9d12a36). `test_algo.py` (scratch, user's) left uncommitted on purpose.
- Step 1 done: mutation proof that the 3 changed expectations + footnote spec still fail when behaviour breaks (logs: scratchpad mut1.log, mut2b.log, mut3.log, mut4.log). m4: "Done ·" sentence fails; bfs+bubble smoothness: tween removed gives 2 distinct frames < 4; failure workload: CAP_CELLS=4 fails; footnote: card-escaping note fails in tree and linked_list. Mutations reverted, tree clean. (A first smoothness mutation on advancePlay did not bite because keyboard steps use the target tween; the tween mutation is the real guard.)
- Step 2a done: C++ benchmark alone, `--jobs 1` (scratchpad cpp_j1.log/json): 44/44, median 14.95 s, max 137.4 s = `deep_recursion` (depth-150 recursion, 771 events). Alone x3: 130.1/120.6/128.9 s, so NOT load noise (the earlier 208 s ran with the default `--jobs 4` plus other jobs). Not a regression: baseline c6fc7d3 records 17 events for the same program (it did not trace the recursion); the current tracer records 271 events at depth 50 (27 s) and 771 at depth 150. About 100 ms/event at depth 50, 170 ms/event at depth 150: documented ~200 ms/step plus a mild per-stop `-stack-list-frames` depth term. The recorded 64 s max matches `n_queens` (60 s now). Status: ACCEPTED RISK, needs user sign-off (C++ max 137 s alone).
- Step 2b done: structure-mode overhead, 9 runs x median-of-21 on an idle machine (scratchpad overhead.log): min 33.1x, median 37.8x, max 59.4x, bimodal (33-38x and 50-59x). Median is below the 50x bar; single runs straddle it. Nothing enforces 50x in code; proposal: define the bar as median of >=7 runs. perf.spec.ts measures first-step latency, not overhead (different method). `benchmarks/unseen/perf.py` (scratchpad perf.log): py 0.18 s, cpp 15.0/19.9 s, java 4.7/5.3 s warm.
- Step 3 done: wheel + sdist built to scratchpad dist/ (build.log): both contain cxx_objects.py, cxx_callables.py, JavaTrace.java and `_studio/index.html` + 3 assets; no .pyc/.env/node_modules. Installed each into its own clean venv (algoverse.__file__ inside the venv site-packages; run from outside the repo): `algoverse doctor` reports Studio packaged; `algoverse run` on py/cpp/java prints 42, piped stdin works; `twine check --strict` PASSED for both. Only Python 3.13 on Windows exercised here (the 3.11-3.14 x 3-OS matrix is CI-only: pending user push).
