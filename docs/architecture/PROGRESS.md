# Algoverse architecture work - PROGRESS (resume file)

Last updated: 2026-11-29 ~19:00 IST by the M2 executor agent.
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

**M2 (walking skeleton): implemented and committed at e7dc4a5; one target
missed (traced slowdown, see below).** M3 started: slice 1 landed (replay
fidelity tests). M3 is NOT done.

## Commits on architecture/v1 (local only, never pushed)

| SHA | What |
|---|---|
| ef7cc1b | M2 walking skeleton: `algoverse.trace` on sys.monitoring, IR v1 writer, secure stdlib hub + SSE, Vite+React Studio source, failure diagnostics, limits/timeout policy, tests, docs (ADR-0015, hub-api.md, m2-licenses.md) |
| 1be30fa | provenance = weakest evidence (hero pill removed, inspector Evidence tab), wrapped code lines, failure fault strip + approved terminal diagnostic, composed generic scene, `animate()`, first-step perf spec |
| e7dc4a5 | final-state view after return, AC9 structure-mode bench entry, laptop benchmark JSON, m2-evidence, PROGRESS.md (**M2 checkpoint**) |
| c2d3998 | M3 slice 1: `tests_gate/test_m3_reconstruction.py` (9 tests, all pass) |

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
```

## Test commands and latest results

| Suite | Command | Laptop (Windows) | Box (Linux) |
|---|---|---|---|
| legacy unittest | `cd sdk\python; ..\..\.venv\Scripts\python.exe -m pytest tests -q` | 159 passed, 1 skipped | 159 passed, 1 skipped |
| release gate | `... -m pytest tests_gate -q` | 51 failed (legacy visualize/session only = M1 baseline), 127 passed, 6 xfailed at ef7cc1b; M2 subset 48/48 at 1be30fa | same split |
| M2 subset | `... -m pytest tests_gate/test_m2_failures.py tests_gate/test_m2_runtime.py tests_gate/test_trace_m2.py tests_gate/test_security_hub.py tests_gate/test_live_sse.py` | 48 passed | 48 passed |
| TS core | `cd studio; $env:ALGOVERSE_PYTHON=...; npm test` | 28/28 | 28/28 |
| E2E | `cd studio; $env:PW_CHANNEL="chrome"; npx playwright test` | 8/8 (live, perf, playback x2, studio x4) | 8/8 (bundled Chromium) |
| no-algorithm-branching | `node scripts/check-no-algorithm-branching.mjs` | - | pass (now scans `studio/src`) |

Laptop E2E note: Playwright 1.65.1's bundled Chromium is not installed on the
laptop; `PW_CHANNEL=chrome` uses installed Chrome. `npx playwright install
ffmpeg` was run once (1.6 MB into %LOCALAPPDATA%\ms-playwright) for video.

## Benchmarks (laptop, `benchmarks/m2/bench_m2.py`, same harness as M1)

Results: `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs.json`.
Hub spawn->healthy 232 ms (M1 viewer 532 ms); first rendered step 661 ms after
process spawn (target <= 1 s: met); bubble n=200 517x default / 323x
`detail="structure"` (target <= 50x: **missed**; M1 visualize 1117x);
`import algoverse` 206 ms (unchanged from M1, legacy eager imports).

## Known gaps / limitations (honest)

1. Traced slowdown far above the 50x target (bottleneck: per-line Python
   callbacks, per-mutating-line identity diff, per-event dict/encode).
2. Limits stop recording (no degrade-first yet); `max_bytes` is estimated.
3. One extra traceback frame (`algoverse/tracing/api.py`, wrapper), documented.
4. `import algoverse` still pays the legacy package's eager imports (~139 ms).
5. Graph "visit/discover/path" steps are `inferred` (role interpretation).
6. Return steps in the generic scene have no source line highlight.
7. "CI on Linux" is a box run from a file copy, not GitHub Actions.
8. settrace (3.11) backend is a fail-open stub (M3).

## Remaining work - next exact steps

1. (done) M2 checkpoint e7dc4a5.
2. (done) M3 slice 1: replay-fidelity suite `tests_gate/test_m3_reconstruction.py`
   - list ops (append/extend/insert/pop/remove/sort/reverse/slice assign/
   del slice/+=/*=/clear), dict ops (update/setdefault/pop/popitem/del/|=,
   order checked), set ops (add/discard/update/|=/-=/^=/clear), nesting +
   aliasing, forced address reuse (live objects never share an oid),
   recursion (merge sort), generator + closure, handled exceptions. All 9
   pass on the box (Linux 3.13.5) and the laptop. Found no reconstruction bug.
3. M3 next exact step: attribute mutation (`obj.attr = v`, objects held in
   attributes) - today user-class instances are `opaque`, so mutations through
   attributes are not reconstructed (gap). Then the settrace backend for 3.11
   (needs a 3.11 interpreter: none on the laptop; install via `uv python
   install 3.11` on the box first, not on the laptop without approval).
4. Remaining M3 per roadmap + ADR-0001: freeze C2 backend interface; settrace backend for
   3.11 emitting the same IR; identity without id() aliasing (generation
   counters, already `gen` in obj.new); list/dict/set mutation reconstruction
   coverage (sort/reverse/extend/slice assignment/setdefault/update/pop);
   helpers/recursion/closures/generators/handled exceptions; AST lens OFF until
   it passes the full transparency suite; structure-only mode without LINE
   events (overhead); limits degrade before stopping; keep timeout opt-in.
3. M4-M8 sequentially per roadmap.md.

## Blockers

None requiring authorization at this point.
