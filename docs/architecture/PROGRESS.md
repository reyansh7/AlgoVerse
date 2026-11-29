# Algoverse architecture work - PROGRESS (resume file)

Last updated: 2026-11-29 ~20:20 IST by the M2/M3 executor agent.
Keep this file accurate; it is what the next agent reads first.

## Where the work lives

- Worktree (the ONLY place to commit): `C:\Users\reyan\Algoverse-dev`, branch
  `architecture/v1`, laptop machine `fc068e01-b49e-46e7-a98b-cd8e7b5d6cd9`.
  Venv `.venv\Scripts\python.exe` (CPython 3.13.11), Node 22.13.1, npm 11.
  3.11 venv `.venv311\Scripts\python.exe` (from the existing laptop CPython
  3.11.9 via `py -V:3.11 -m venv .venv311`; gitignored; pytest, jsonschema,
  hypothesis, `pip install -e sdk/python`).
- Box staging copy (scratch, NOT authoritative): `/workspace/av-m2` (git repo
  with a private base commit; files are copied to the laptop as zips and
  committed there). Box python: `/workspace/.venv-av/bin/python` (3.13.5).
- Evidence: `docs/architecture/m2-evidence/` (committed PNGs + perf JSON +
  live webm); full sets incl. large webms in
  `C:\Users\reyan\Algoverse-m2-staging\evidence-laptop\` and on the box in
  `/workspace/algoverse-m2-shots/{laptop,box}/`.
- NEVER TOUCH: `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse` (main @
  7ced33d, dirty, index SHA256 D8106C30...F65F814F, 206 porcelain lines),
  `C:\Users\reyan\Algoverse-recovery\`, branch `recovery/pre-architecture-m0`
  @ 45be64c. No push, no PyPI, no reset/clean/stash/rebase/force.

## Current milestone

**M2 (walking skeleton): implemented and committed at e7dc4a5.** M3 in
progress: slice 1 (replay-fidelity tests) and slice 2 (overhead halved,
attribute/object reconstruction, degrade-before-stop limits, legacy timeout
hang fixed, hub lifecycle test) and slice 3 (settrace backend for CPython
3.11 emitting the same IR, C2 frozen, exception-event fidelity, binary_search
regression fixed, nested containers in object cards) landed. M3 is NOT done
(see gaps).

## Commits on architecture/v1 (local only, never pushed)

| SHA | What |
|---|---|
| ef7cc1b | M2 walking skeleton: `algoverse.trace` on sys.monitoring, IR v1 writer, secure stdlib hub + SSE, Vite+React Studio source, failure diagnostics, limits/timeout policy, tests, docs (ADR-0015, hub-api.md, m2-licenses.md) |
| 1be30fa | provenance = weakest evidence (hero pill removed, inspector Evidence tab), wrapped code lines, failure fault strip + approved terminal diagnostic, composed generic scene, `animate()`, first-step perf spec |
| e7dc4a5 | final-state view after return, AC9 structure-mode bench entry, laptop benchmark JSON, m2-evidence, PROGRESS.md (**M2 checkpoint**) |
| c2d3998 | M3 slice 1: `tests_gate/test_m3_reconstruction.py` (9 tests, all pass) |
| a1365e4 | PROGRESS SHA record |
| cc86896 | M3 slice 2: slot-hint diff + int fast paths (structure 323x -> 165x), user-object attribute capture (`kind:"object"`, attr.set/attr.del, weakref only, dunder-free), deep nesting + child-container bug fixes, degrade-before-stop limits, legacy session timeout hang fix (+ un-skipped test), hub lifecycle test, Studio object cards, m3-evidence |
| 1e55672 | M3 slice 3: `tracing/settrace.py` (3.11, same IR; re-raise `reconstructed`), C2 frozen (`backend-interface.md`, interface test), monitoring exception fidelity (handled at the except line, cleanup-handler noise dropped), statement-index cache (binary_search 2232x -> 383x), hub drains rejected POST bodies (Windows 10053 flake), nested list/dict visuals inside object cards, generic "current operation" labels, tests on 3.11 + 3.13 |

## How to run (laptop worktree)

```powershell
cd C:\Users\reyan\Algoverse-dev
# build-time only (Node): produces sdk\python\algoverse\_studio (gitignored)
cd studio; npm ci; npm run build; cd ..
# runtime (no Node needed): opens the Studio served by the stdlib hub
.venv\Scripts\python.exe examples\m2\bubble_sort.py
.venv\Scripts\python.exe examples\m2\bfs_grid.py
.venv\Scripts\python.exe examples\m2\failing_index.py   # exits 1, Studio stays up
.venv\Scripts\python.exe examples\m2\run_length.py      # generic fallback scene
.venv\Scripts\python.exe examples\m3\lru_cache.py        # plain class: attributes reconstructed
```

## Test commands and latest results

Slice 3, laptop (Windows), both interpreters; box (Linux) 3.13.5 + 3.11.18.

| Suite | Command (from `sdk\python`) | Laptop 3.11.9 | Laptop 3.13.11 | Box 3.11 / 3.13 |
|---|---|---|---|---|
| legacy unittest | `<py> -m pytest tests -q` | 159 passed, 1 failed (`test_story::test_merge_story_shows_divide_conquer_merge`: legacy story layer on 3.11, fails without any of our changes) | 160 passed | same split |
| release gate | `<py> -m pytest tests_gate -q` | **50 failed / 167 passed / 31 skipped / 6 xfailed** | **50 failed / 198 passed / 6 xfailed** | 50/164/31/6 and 50/195/6 |
| (gate failures) | | the same 50 legacy `visualize`/`session`/old-viewer tests on both: transparency 26, security_viewer 9, observation_honesty 8, transparency_properties 4, scope_async_threads 3 | | |
| M2/M3 new | `test_m3_c2_interface test_m3_backends test_m3_reconstruction test_trace_m2 test_m2_failures test_m3_policy test_m3_hub_lifecycle test_m2_runtime` | all pass (31 skips = the two-backends-in-one-interpreter comparisons, which need 3.12+) | all pass | all pass |
| TS core | `cd studio; $env:ALGOVERSE_PYTHON=<py>; npm test` | 30/30 | 30/30 | 30/30 |
| E2E | `cd studio; $env:PW_CHANNEL="chrome"; npx playwright test` | 9/9 (settrace) | 9/9 | 9/9 |
| legacy timeout repro | `<py> benchmarks/m2/timeout_repro.py` (SafetyTests timeout test x20) | 20/20 | 20/20 | 20/20 |
| hub security flake | `test_security_hub.py` x10 | | 10/10 after the drain fix (was 1/8 failing with WinError 10053) | |
| no-algorithm-branching | `node scripts/check-no-algorithm-branching.mjs` | pass | pass | pass |

Laptop E2E note: Playwright 1.65.1's bundled Chromium is not installed on the
laptop; `PW_CHANNEL=chrome` uses installed Chrome. `npx playwright install
ffmpeg` was run once (1.6 MB into %LOCALAPPDATA%\ms-playwright) for video.

## Benchmarks (laptop, `benchmarks/m2/bench_m2.py`, same harness as M1)

Slice 3: `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3s3.json`.
binary_search n=1000: M2 1.09 ms (408x) -> slice 2 5.50 ms (2233x, a real
regression: every session re-parsed the whole source file for slot hints) ->
slice 3 **1.21 ms (383x)**, 109 events in every version. Fix: parse only if a
line can carry a hint, and cache the statement index per source text.
Bubble n=200 `structure` 265 ms (208x) and default 392 ms (312x) in this run;
an A/B on the same machine minutes later (`benchmarks/m2/ab_bubble.py`, cc86896 code vs slice 3
code, 2 rounds each) gave structure 214/226 vs 218/209 ms and default
413/408 vs 392/395 ms: no code regression, the laptop was ~10% slower than
at 19:22 (slice 2 run: 194 ms / 165x). Hub 235-268 ms, first rendered step
670 ms median (`m3-evidence/perf-first-step.json`).

## Known gaps / limitations (honest)

1. Overhead: structure 165x vs the M3 target 20x (and AC9 50x). Capture
   rate target (>= 300k ev/s) met. The worst case records one exact event per
   swap; a pure-Python floor is ~50x. Next: coarser structure IR (e.g. one
   `swap` op instead of two `set`s needs an IR addition, ADR) or native capture.
2. M3 AC "all tests_gate transparency/honesty/security pass" is NOT met: 50
   legacy `visualize`/`session`/old-viewer failures remain (not skipped, not
   weakened). Fixing them means changing the legacy tracer/viewer for real or
   retiring it per MIGRATION (needs a decision).
3. settrace (3.11): `exc.reraise` and the `exc.handled` after it are
   `reconstructed`; inlined comprehensions on 3.12+ under forced settrace
   order the loop variable's `var.set` earlier (documented + tested: final
   state identical); threads other than the traced one are not observed; if
   another tracer is installed the program runs untraced with a gap (tested).
   The two-backend identical-stream comparison runs only on 3.12+.
4. C2 frozen (v1). Changes must be additive.
5. Limits are checked every 512 events, so limits below ~700 events stop
   without degrading first; `max_bytes` is estimated.
6. Object capture: reading `__dict__` on 3.12+ materialises inline-attribute
   dicts (memory layout only, not semantics). `__slots__`, C types, built-in
   subclasses, exceptions stay opaque. Objects deeper than `max_depth` at first
   sighting are opaque.
7. One extra traceback frame (wrapper), documented.
8. `import algoverse` still pays legacy eager imports.
9. Graph visit/discover/path steps are `inferred`; return steps in the generic
   scene have no line highlight.
10. CI matrix (3.11-3.15 x Win/Linux/macOS) does not exist: laptop + box only.
11. AST lens stays OFF.

## Remaining work - next exact steps

1. (done) M2 checkpoint e7dc4a5; M3 slice 1 c2d3998; slice 2 cc86896; slice 3 1e55672. Preservation re-verified after 1e55672: main 7ced33d, index D8106C30...F65F814F, 206 lines, recovery 45be64c, no python processes left.
2. NEXT overhead (structure 208x/165x vs target 20x): profile on the laptop
   (sys.monitoring callback cost per LINE vs per-event dict building); try
   skipping LINE events on lines with no stores/mutations/branches in
   structure mode, compact event tuples encoded lazily, and an additive IR
   `obj.mut op:"swap"` only via ADR. No Rust unless a laptop profile shows an
   end-to-end win.
3. Per-code analysis is still redone per session (~0.45 ms/code): cache the
   pure parts (`_analyse`, exception layout) across sessions.
4. The 50 legacy gate failures: need a decision (fix legacy tracer/viewer for
   real or retire per MIGRATION). Not skipped, not weakened.
5. CI matrix 3.11-3.15 x Win/Linux/macOS does not exist (laptop + box only).
6. Then M4 (semantic intelligence) once M3 is honestly evidenced.

## Blockers

None requiring authorization at this point.
