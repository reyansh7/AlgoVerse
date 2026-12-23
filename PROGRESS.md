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
- Completion-plan work (`docs/COMPLETION_PLAN.md`), done and committed: fresh program set (`695f736`), typed stdin for C++/Java (`256cf2e`), Studio breakpoints (`25530b1`), `run --timeout` (`f518af1`), failing-line tests (`66f4dbd`), per-category Studio spec at both sizes (`8c39b29`; opt-in through `FRESH_TRACES`, so CI does not run it).
- Criterion 2 (truth matrix): oracle extended to maps, strings, trees, priority queues and object fields, 20 programs per language, 60/60 match. It found C++ objects held by value or reference (and arrays of them) missing from recordings that still said `complete: true`; fixed. Field writes were narrated "Set a value"; fixed.
- Verified 2026-12-13 on the uncommitted tree (Windows): pytest 655 passed / 6 skipped / 6 xfailed, plus 3 failures in `test_require_toolchains.py` (`conftest` name clash with `tests_gate`), fixed and rerun alone with both folders: 3 passed. `test_tty_stdin.py` broke collection on Windows (top-level `import pty`); fixed. Engine 329/329, tsc clean, branching check clean, oracle 60/60 (`docs/TRUTH_MATRIX.md`), unseen benchmark 150/150 with `--jobs 1` on a busy machine (median/max s: py 0.16/0.25, cpp 14.42/115.83, java 4.71/5.34). Not run: Playwright, Linux.
- Silent value loss fixed in the C++, Java and Python tracers (traces claimed `complete: true`). C++: double/bool/char/enum/pair/2D arrays, unreadable members, globals, pointer arrays, return values (compound ones too), calls skipped between back-to-back returns, destructors. Java: `char` recorded as int, boxed and enum locals dropped, enum arrays holding class names, NaN as invalid JSON. Python: `Counter`, `defaultdict`, `OrderedDict`, `array`, `bytearray`, named tuples, `__slots__`. Anything still unreadable is a gap. Tests: `sdk/python/tests/test_native_value_capture.py`.
- Latest checks (Windows, uncommitted tree): pytest 692 passed / 6 skipped / 6 xfailed; engine 330/330; branching check clean; oracle 60/60; stdin, stderr, exit status, compile error and `--timeout` probes in all nine languages end correctly. Unseen + fresh programs: Python 95/95, Java 78/78, C++ 73/77 (`dfs_lambda`, `classes_vector2d`, `heaps_min_heap_class`, `multi_library` report incomplete). Studio build and Playwright 42/42 ran before the latest adapter changes. Not run: Linux, macOS, CI.
- Terminal parity fixes (`tests/test_run_parity.py`): JS/TS, C#, Go `--timeout`; JS slow input killed, repeated calls not entered, async callbacks missing; C# stderr merged and crash exit 0; Python `sys.exit` report on stderr; uncaught C++ exception recorded as handled.
- Open, C++ (reported as gaps, not silent): class returned by value (`operator+`), one-line `empty()` calling a member `empty()`, `vector` of a struct, lambda-captured `vector<bool>` (`dfs_lambda`), `std::tuple`, scalar pointers. Also: a captured lambda variable gets a new object id per frame; C reads arrays after `free`; no diagnostic when GDB cannot list globals.
- Adapter audit: JavaScript/TypeScript, C, Rust, Go and C# were probed. All dropped or invented values while claiming `complete: true` (worst: Rust read any `Vec` as `int`s; Go and C# recorded addresses or pre-declaration zeroes). Now they record or name a gap; per-language coverage is in `LANGUAGE_SUPPORT.md`. JavaScript also leaked inspector text to stderr; fixed.
- Open, other: JavaScript once exited 0xC0000005 with correct stdout (seen once for TypeScript too), not reproduced on rerun. JavaScript emits a second frame for a class field initializer. Python: a `defaultdict` held as an attribute that gains a key by a read is not recorded at that line; watched containers stay alive until the trace ends, so a `__del__` can run late and reorder stdout. C and C++ show allocated-but-unwritten memory as the bytes it holds. C++ and Java still miss the 3 s speed target.
- Changed test expectations: `parse_members` returns array dimensions instead of a bool (`test_release_fixes.py`); the replay test now compares slotted objects attribute by attribute (`test_m3_reconstruction.py`).

## Session 4 (2026-12-13): finish for release. Local commits only; the user pushes.
Committed since pushed `c57446d`: CI and publish pipeline, toolchain/debugger fixes, compiler cache,
queued stepping, deep-stack listing, unset redeclared variables, one-line release loops and returns,
declared queue/stack panels, arrow-key seeking, changelog.
Measured (Windows, `--jobs 1`): quick_sort C++ 4.8 s; C++ medians 5.6 s (unseen) / 5.0 s (fresh),
max 38.6 s; depth-900 recursion Python 0.4 s, Java 5 s, C++ 84 s. Traces compared identical to the
previous tracer. 42/42 Playwright; clean wheel install and README quick start pass; offline export
makes no network request. Full pytest last run before the speed commits (737 passed).

Order of open work:
1. New C++ baseline from `git archive HEAD` (include `docs/architecture/ir-v1`).
2. Cheap C++ speed: cache `whatis` per full function signature; send startup breakpoints in one write.
3. In-process GDB Python: measure the raw step+read floor first (WinLibs GDB, `PYTHONHOME`); build
   only if several times below 15 ms/step, behind a flag, traces identical.
4. Python: watched containers must not delay `__del__` output.
5. Studio: draw graph and tree together (`packages/trace/src/ir1/structures.ts`).
6. `algoverse doctor`, then Rust/Go/C# gaps with whatever toolchains can run.
7. Security review findings. 8. One final battery with `set -o pipefail`. 9. Reports, GO/NO-GO.

## Session 5 (2026-12-14): harden Python, C++, Java

Rust, Go and C# set aside at the user's request (`stash@{0}`, unreviewed). Current results and
release steps: `docs/reports/FINAL_RELEASE_REPORT.md`.
