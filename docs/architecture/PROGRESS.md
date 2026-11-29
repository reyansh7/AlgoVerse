# Algoverse architecture work - PROGRESS (resume file)

Last updated: 2026-11-29 ~19:40 IST by the M2/M3 executor agent.
Keep this file accurate; it is what the next agent reads first.

## Where the work lives

- Worktree (the ONLY place to commit): `C:\Users\reyan\Algoverse-dev`, branch
  `architecture/v1`, laptop machine `fc068e01-b49e-46e7-a98b-cd8e7b5d6cd9`.
  Venv `.venv\Scripts\python.exe` (CPython 3.13.11), Node 22.13.1, npm 11.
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
hang fixed, hub lifecycle test) landed. M3 is NOT done (see gaps).

## Commits on architecture/v1 (local only, never pushed)

| SHA | What |
|---|---|
| ef7cc1b | M2 walking skeleton: `algoverse.trace` on sys.monitoring, IR v1 writer, secure stdlib hub + SSE, Vite+React Studio source, failure diagnostics, limits/timeout policy, tests, docs (ADR-0015, hub-api.md, m2-licenses.md) |
| 1be30fa | provenance = weakest evidence (hero pill removed, inspector Evidence tab), wrapped code lines, failure fault strip + approved terminal diagnostic, composed generic scene, `animate()`, first-step perf spec |
| e7dc4a5 | final-state view after return, AC9 structure-mode bench entry, laptop benchmark JSON, m2-evidence, PROGRESS.md (**M2 checkpoint**) |
| c2d3998 | M3 slice 1: `tests_gate/test_m3_reconstruction.py` (9 tests, all pass) |
| a1365e4 | PROGRESS SHA record |
| (see git log) | M3 slice 2: slot-hint diff + int fast paths (structure 323x -> 165x), user-object attribute capture (`kind:"object"`, attr.set/attr.del, weakref only, dunder-free), deep nesting + child-container bug fixes, degrade-before-stop limits, legacy session timeout hang fix (+ un-skipped test), hub lifecycle test, Studio object cards, m3-evidence |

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

| Suite | Command | Laptop (Windows) | Box (Linux) |
|---|---|---|---|
| legacy unittest | `cd sdk\python; ..\..\.venv\Scripts\python.exe -m pytest tests -q` | 160 passed (timeout test un-skipped: bug fixed) | 160 passed |
| release gate | `... -m pytest tests_gate -q` | **50 failed / 162 passed / 6 xfailed** (M2: 51/127). All 50 failures are legacy `visualize`/`session`/old-viewer tests (M1 baseline); the legacy timeout-hang test now passes | 50 failed / 161 passed (before the hub test was added) |
| M3 new | `tests_gate/test_m3_reconstruction.py test_m3_policy.py test_m3_hub_lifecycle.py` | 21 + 8 + 1 pass | same |
| TS core | `cd studio; $env:ALGOVERSE_PYTHON=...; npm test` | 30/30 | 30/30 |
| E2E | `cd studio; $env:PW_CHANNEL="chrome"; npx playwright test` | 9/9 (live, perf, playback x2, studio x5 incl. objects) | 9/9 |
| no-algorithm-branching | `node scripts/check-no-algorithm-branching.mjs` | pass | pass |
| legacy timeout repro | `ALGOVERSE_RUN_TIMEOUT_REPRO` loop of the old SafetyTests test | 20/20 pass (Windows) | 20/20 (Linux) |

Laptop E2E note: Playwright 1.65.1's bundled Chromium is not installed on the
laptop; `PW_CHANNEL=chrome` uses installed Chrome. `npx playwright install
ffmpeg` was run once (1.6 MB into %LOCALAPPDATA%\ms-playwright) for video.

## Benchmarks (laptop, `benchmarks/m2/bench_m2.py`, same harness as M1)

M3 slice 2: `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3.json`
(M2: `...-r7-7840hs.json`). Bubble n=200 `structure` 323x -> **165x**
(379 -> 194 ms, 310k events/s); default 517x -> **261x**; n=500 580x -> 308x.
Hub spawn->healthy 219 ms; first rendered step 648 ms; `import algoverse`
185 ms. Table and analysis: `m3-evidence/README.md`.

## Known gaps / limitations (honest)

1. Overhead: structure 165x vs the M3 target 20x (and AC9 50x). Capture
   rate target (>= 300k ev/s) met. The worst case records one exact event per
   swap; a pure-Python floor is ~50x. Next: coarser structure IR (e.g. one
   `swap` op instead of two `set`s needs an IR addition, ADR) or native capture.
2. M3 AC "all tests_gate transparency/honesty/security pass" is NOT met: 50
   legacy `visualize`/`session`/old-viewer failures remain (not skipped, not
   weakened). Fixing them means changing the legacy tracer/viewer for real or
   retiring it per MIGRATION (needs a decision).
3. settrace backend for 3.11: still a fail-open stub (next slice; 3.11.9
   exists on the laptop, venv inside the worktree allowed).
4. C2 backend interface not yet frozen (next slice, with settrace).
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

1. (done) M2 checkpoint e7dc4a5; M3 slice 1 c2d3998.
2. (done) M3 slice 2 (this commit): see table above.
3. NEXT: settrace backend for CPython 3.11 emitting the same IR.
   `py -V:3.11 -m venv .venv311` inside the worktree (gitignored), install the
   SDK editable + pytest + jsonschema, run `test_m3_reconstruction.py`,
   `test_trace_m2.py`, `test_m2_failures.py` under 3.11 (remove the 3.12+
   skips only where the settrace backend passes for real).
4. Freeze C2 (backend interface: `start/stop`, capabilities, event sink) in
   `tracing/__init__.py` docstring + docs/architecture; record in roadmap.
5. Overhead: evaluate an IR 1.x additive `obj.mut op:"swap"` (ADR) and
   skipping LINE events for lines with no stores/mutations in structure mode.
6. Then M4 (semantic intelligence) per roadmap.md once M3 AC are met or the
   remaining gaps are accepted.

## Blockers

None requiring authorization at this point.
