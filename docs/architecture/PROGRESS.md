# Algoverse architecture work - PROGRESS (resume file)

**Canonical tree (2026-12-02):** `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse`, branch `architecture/v1`. `C:\Users\reyan\Algoverse-dev` is a detached archive of `cdf4191` and is not the place to commit. Do not delete it, the recovery worktree, or `Algoverse-m2-staging\toolchains` without approval. See `docs/architecture/HANDOVER.md`.

Last updated: 2026-12-02 05:25 IST (Asia/Calcutta). Hardening pass + FINAL REPORT. C# at 2ea8d63. Rust at a51e5a9. Java at 858fc68. Go at d651909. C++ at d5196d7. C at 37da6be. TypeScript at d1c8239. JS at a4a7203. M8 groundwork at 1dc1fa4. M7 at 2645931. CI + lint at 350809f; diagnostics 80c9871; robustness at 1c98a29. M5 accepted at e86c012. M6 accepted at e0ae0b8 (feature 34232e3 + follow-up). Legacy 50 tests_gate failures fixed at 75a56f5. Import latency + structure-mode 50x at c7e437c / ef66973 / c61817e / 00fda90. Independent heldout2 labelled at ac278dd and scored once (this PROGRESS). architecture/v1, local only, no push.
Keep this file accurate; it is what the next agent reads first.

## M9 (Final Product Excellence) - STATUS (updated 2026-12-02 2026-12-02 14:58 IST)

Start: 7bfdf4a. Scratch/evidence: `C:\Users\reyan\Algoverse-m2-staging\m9\` (galleries g0..g7, patch scripts p*.py, base/perf-first-step.json = baseline latency). Gallery tool: `PW_CHANNEL=chrome node scripts/m9-gallery.mjs <outdir> [--video] [--at=0.4,0.8] <programs...>` (dev gallery programs in `examples/m9/`; NEVER tune the recogniser on heldout/heldout2; heldout3 must be written+labelled BEFORE scoring and scored once).
TS tests: `cd studio; npm test` (56). Python: `PYTHONPATH=sdk/python .venv\Scripts\python.exe -m pytest sdk/python/tests sdk/python/tests_gate -q` (512 passed, 2 skipped, 6 xfailed at this point). Gate: `node scripts/check-no-algorithm-branching.mjs` (do not match program names; producer flags like `fn.implicit` are the sanctioned route).

DONE (committed): (1) toolchain discovery (tools.py rewrite: env > ~/.algoverse/config.toml > PATH > standard roots; `algoverse toolchain add|list`; doctor verifies the adapter's pick; newest compiler + newest accepted -std; DOTNET_ROOT passed to netcoredbg - this fixed a real hang that only a pre-set DOTNET_ROOT had hidden). User-level config created at `C:\Users\reyan\.algoverse\config.toml` pointing at the staging toolchains dir. (2) additive IR field `fn.implicit` (compiler-made scopes).
DONE (committed fe9e445): evidence-only cursors (`ir1/cursors.ts`: index variables incl. one-/two-hop derived bounds, only drawn on the sequence they subscript), recursion call-tree panel (engine `calltree`, implicit scopes folded), call-stack hides implicit frames and splits side panels (no title overlap), negative-rx SVG fix, label fitting in marks, generic stage cursors over list cells, numeric variable-history sparklines (`SeriesStrip.tsx`) for scalar-only programs.
DONE (committed after that): e357d33 tracing fast path (structure-mode overhead 45.8x -> ~43x on bubble n=200; floor with a no-op LINE callback is 4.5x, ~2.5 us per swap line remains; the 20x target is NOT reachable in pure Python, recorded); a986362 IR fn.implicit; 85fca87 live-link switch interval (hub URL ~0.5 s on heavy programs), structure-detail array steps, bounded live analysis prefix (60k events), latency e2e (heavy workloads first marks 0.83-0.93 s); 73f77db recognition: or/not/partial-operand compare facts + container-linked trees (trie, n-ary) + probes (examples/m9/semantics); c42298f/fa9fa0a heldout3 (21 programs, labelled before scoring, scored ONCE: ops 0.887/0.797, structures 0.947/0.923; target missed, see corpus/HELD-OUT-3.md); e33abda paint: culling + batching + allocation-free unchanged marks (50k marks p95 30.6 -> 11.7 ms, 32 -> 85 FPS on the laptop, benchmarks/m9/paint-laptop-{before,after}.json); 4bcb229 diagnostics: trace(expect=/check=) and algoverse.check() invariants (confirmed-only, never calls user dunders).
LEFT (priority order, as of 2026-12-02 14:58 IST): string/set panel polish + recordings into docs/architecture/m9-evidence; Studio e2e re-run + m9 specs; xfail investigation (async/worker-thread frames: still unsupported, honestly marked); conformance expansion for 9 languages; coverage.py; GitHub CI prep; README/docs/diagrams; clean wheel install verification; final report. TS tests: 58.
Observed bundle: 90.2 KB gz after the M9 UI work.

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
  `/workspace/algoverse-m2-shots/{laptop,box}/`. M4: `docs/architecture/m4-evidence/`
  (18 PNGs), laptop sets in `C:\Users\reyan\Algoverse-m2-staging\evidence-m4-laptop-{313,311}\`,
  box copy `/workspace/algoverse-m4-shots/`. M5: `docs/architecture/m5-evidence/`
  (72 PNGs + 12 webms + README), box copy `/workspace/algoverse-m5-shots/`.
- NEVER TOUCH: `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse` (main @
  7ced33d, dirty, index SHA256 D8106C30...F65F814F, **206** porcelain lines
  via `GIT_OPTIONAL_LOCKS=0 git status --porcelain=v1 -uall` — always use
  both flags; omitting `-uall` under-counts untracked files),
  recovery git dir `C:\Users\reyan\Algoverse-recovery\checkpoint-wt` on
  `recovery/pre-architecture-m0` @ 45be64c. No push, no PyPI, no
  reset/clean/stash/rebase/force.

## Current milestone

**M2 (walking skeleton): implemented and committed at e7dc4a5.** M3 in
progress: slice 1 (replay-fidelity tests) and slice 2 (overhead halved,
attribute/object reconstruction, degrade-before-stop limits, legacy timeout
hang fixed, hub lifecycle test) and slice 3 (settrace backend for CPython
3.11 emitting the same IR, C2 frozen, exception-event fidelity, binary_search
regression fixed, nested containers in object cards) and slice 4 (overhead:
compact GC-untracked hot events, silent-line skip, cross-session caches; 3.11
thread gap) landed. M3's code work is closed with the remaining items written
down below as **accepted-for-now gaps** (structure 20x still missed; no CI
matrix). AC9 50x is now met on the laptop (45.8x). M3 acceptance criterion "all tests_gate pass" is now **met** for
the previously failing legacy 50: 0 failed on CPython 3.11 and 3.13. The
6 remaining xfails are the documented unsupported-scope cases (async body,
worker-thread frames) for all three tracers. Every `[trace]` case still passes.

**M4 (semantic intelligence): implemented, measured, committed (e36cb08 +
PROGRESS 9ed8133).** Held-out op precision **0.917 / 0.900** vs 0.95 target;
see `corpus/REPORT.md`. Not retuned.

**M5 (universal animation engine): implemented, evidenced, and committed
at d99fc9a** (architecture/v1, local only, no upstream, no push).
Scene graph (`packages/trace/src/ir1/engine/`) with stable ids, deterministic
layouts, `interpolate(a,b,t)`, checkpoints; `Engine.sceneAt(i)` is a pure
function of `i` (linear == random seek == reverse, 125 traces / 12,514 scenes).
Studio `EngineStage` fetches scenes on demand, SVG ≤ 2000 marks / Canvas above.
All ADR-0006 primitives are produced by real programs (unit test). Visual
iteration this slice: graph visited/frontier contrast, no gold rings on Done,
redundant `KIND · KIND` captions skipped, `Visit "A"` narration, false
"list is sorted" only when in-place order mutations were observed.
See `docs/architecture/m5-evidence/README.md` and `benchmarks/m5/results-box-m5.json`.

**M5 follow-ups (string/set/map panels, packing, early-exit, call-site, honest paint):** implemented on this slice (SHA recorded at land). `Engine` draws `string`, `set`, and `map` panels (`examples/m5/string_scan.py`, `set_unique.py`, `map_count.py`). A string panel is chosen from a string *frame argument* when the recogniser left string oids empty (recognize.ts was not retuned). Empty secondary panels collapse to a 28 px caption bar via `layoutBoxes(state)`, a pure function of step `i` (seek stays stable). `Engine.plan` stops applying events once `maxSteps` is reached, does not add Done, and reports `omitted`; a 12,000-write synthetic stream plans 80 steps in ~10–16 ms on the box. `frame.enter` highlights the caller's current line, not the callee `def`. Honest 50k Canvas FPS is interpolate + `paintFrame` in Chromium, flushed with `getImageData` (`cd studio && $env:PW_CHANNEL='chrome'; npm run bench:paint`). Official laptop (HP Omen 16, AMD Ryzen 7 7840HS, HeadlessChrome, Asia/Calcutta): 50k-mark p95 **32.2 ms / ~31.1 FPS**, 60 FPS **not met**; 2k-mark (SVG budget) p95 13.2 ms / ~75.8 FPS (60 FPS met); representative 48-mark scene p95 0.70 ms (60 FPS met; one warmup-ish max of 148 ms). Unofficial box (Xeon): 50k p95 36.0 ms / ~27.8 FPS, also not 60. Results: `benchmarks/m5/results-paint.json` (official) and `results-box-paint.json`. Adding map/set/string panels does not steal the generic scene from programs such as `generic-squeeze` or `objects-lru` (legacy coverage is computed without the new panels). `gen-fixtures.mjs` now emits the string/set/map example traces.

**M6 (production Studio): implemented, evidenced, and committed at 34232e3.** Studio is the single viewer (ADR-0007).

- Open / drop `.avtrace` (IR v1 NDJSON, gzip) and legacy v0.x JSON
  (`parseTrace` + `reduceTrace`). A second file **resets** the worker.
  v0 steps are `p: "reconstructed"`. C5 recognition is not run; no IR v1
  events are invented. Non-array, non-graph v0 documents use the generic
  inspector. Honest limitation, shown as a Diagnostics *note*.
- Open, Export HTML (`e`), fullscreen/focus (`f`), keyboard-only help with
  a focus trap, skip link, `:focus-visible`. Responsive at 360 px (the old
  `minmax(360px)` column overflowed a 360 px viewport; layout now stacks at
  720 px and the stage keeps a real minimum height).
- HTML export is a single portable file (CSS/JS/worker/trace inlined; blob
  URLs created at open time). Verified by booting the exported file.
- Diagnostics tab labels **confirmed** (corrupt stream, recorded exception,
  gaps, parse problems) vs **inferred** (faults) vs **notes** (legacy replay).
- axe-core 4.14 (`@axe-core/playwright`, MPL-2.0, **devDependency only**):
  zero serious/critical on a loaded v0 bubble. Contrast tokens (`--faint`)
  were raised to meet 4.5:1; the title is an `h1`.
- Initial gzip budget: **88,194 bytes** (`index-*.js` 81,912 + `index-*.css`
  6,282) vs 300 KB. Enforced by `studio/scripts/check-dist.mjs`. Worker is
  lazy (~119 KB raw) and includes the v0 reducer.
- Playwright `e2e/m6.spec.ts` **8/8** on the box with `PW_CHANNEL=chrome`
  after a fresh `npm run build`. Visual baselines: light/dark × desktop/mobile.
- Bug found by inspecting the PNGs (not the test count): reduced-motion
  `.xfade` was `position: absolute` inside a shrink-wrapped `.stage-main`,
  so array bars were in the DOM at height 0. Fixed (`align-self: stretch`,
  min-height, stacked `auto auto` rows on narrow viewports).
- Retirement (architecture/v1 only, after v0 load works):
  `packages/player-embed` is removed on land (`git rm`); `/trace` becomes a
  notice page pointing at Studio; Learn is untouched; `algoverse-viewer` is
  left as a compatibility path (CLI retarget is M7). See
  `docs/architecture/MIGRATION-studio.md`.

Box IR v1 unit tests: **48/48** (40 existing + 8 classify/legacy/rewrite).
Laptop after land + fresh `npm run build`: unit 8/8, Playwright `PW_CHANNEL=chrome` **8/8** (Linux + win32 visual baselines). `packages/player-embed` removed; `/trace` is a retirement notice. Initial gzip 88,194 bytes.


**Legacy 50 gate failures (post-M6): fixed and committed at 75a56f5.**
The 50 `tests_gate` failures were all `[visualize]` / `[session]` / old-viewer
cases (honesty, transparency, properties, security_viewer, scope). They were
fixed for real; no gate test was skipped, deleted, or weakened. `[trace]` is
unchanged.

- `@visualize` default path is observation-first: it does not wrap list/tuple
  arguments in `TraceArray` (that broke identity, in-place mutation, builtins,
  and invented compares). Non-list arguments are traceable. Program stdout is
  left alone. Teaching wrap is opt-in via `story=` or `wrap=True`, or an
  already-built `TraceArray`.
- `InstrumentationSession` observes user helpers called from allowed frames
  (not the stdlib or the `algoverse` package). Compact mode still skips `line`
  events but records every local assign (observation must not depend on names).
  Settrace `exception` events are no longer recorded as `error`; a failure is
  recorded only when the exception escapes `run()`. Tracer faults fail open;
  `TimeoutError` / `KeyboardInterrupt` / `SystemExit` are re-raised. If the
  hook is dropped after a swallowed timeout, `run()` still honours the deadline.
- AST rewrite executes against the function's real module globals so `global`
  writes are visible (CPython `STORE_GLOBAL` bypasses dict-subclass hooks).
  The reserved `__algoverse_cf__` emitter stays in those globals so generators
  keep working; `TimeoutError` is not swallowed by emitter `except Exception`.
- Viewer (`algoverse-viewer` compatibility path): accepts Trace v0.3; no
  wildcard CORS; foreign Origin and spoofed `Host` are refused; `GET /api/trace`
  requires a process session token; static text has a single `Content-Type`;
  `trace_cache_path()` is process-unique; `ensure_viewer` is loopback and
  owned (no `DETACHED_PROCESS` / `start_new_session`).
- Story layer (`apply_story`) remains a filtered teaching view: it drops
  bookkeeping assigns and 3.11 `<listcomp>` frames, which fixes the previously
  3.11-only `test_merge_story_shows_divide_conquer_merge` failure. Raw traces
  still contain those events.

Box results (`sdk/python`, `PYTHONPATH=sdk/python`):

| Suite | 3.11.18 | 3.13.5 |
|---|---|---|
| `pytest tests tests_gate -q` | **389 passed, 34 skipped, 6 xfailed** | **423 passed, 6 xfailed** |
| `pytest tests_gate -q` | **229 passed, 34 skipped, 6 xfailed** (was 50 failed / 179 passed / 34 skipped / 6 xfailed) | **263 passed, 6 xfailed** (was 50 failed / 213 passed / 6 xfailed) |

Laptop (CPython 3.13.11 / 3.11.9) after land: tests_gate **263 passed / 6 xfailed** (3.13) and **229 passed / 34 skipped / 6 xfailed** (3.11); `tests` **160 passed** on both (including the former 3.11-only merge-story failure).

**Import latency + structure-mode overhead (post-legacy-50): c7e437c, ef66973, c61817e, 00fda90.**

- `import algoverse` is now PEP 562 lazy. Public names resolve on first
  access; `emit` is bound eagerly so `from algoverse import emit` is the
  function, not the submodule. A bare import no longer pulls the legacy
  visualizer, AST rewriter, or HTTP viewer (`tests/test_import_surface.py`).
  Quiet laptop warm overhead vs bare interpreter (CPython 3.13.11, 21-run
  median drop min/max, after c7e437c): bare 66.76 ms, `import algoverse`
  75.28 ms, **overhead 8.51 ms** (under the 30 ms target; was 143 ms at
  m3s4). `from algoverse import trace` was then 119.05 ms, **overhead
  52.29 ms**.
- At 00fda90, `tracing.api` defers `inspect`, `webbrowser`, the IR writer,
  `uuid`, `datetime`, and `functools` until a trace actually runs. A later
  laptop run on a slightly busier machine: bare 83.80 ms, `import algoverse`
  100.02 ms, **overhead 16.22 ms**; `from algoverse import trace` 102.40 ms,
  **overhead 18.59 ms**. **Both import targets are now under 30 ms.** Box
  after the same change: import +5.28 ms, trace-import +6.74 ms.
- Structure mode (`detail="structure"`, bubble reversed n=200, AC9): omit
  `var.set` for `for x in range(...)` induction variables (checkpoints still
  see current values); emit one additive `obj.mut op:"swap"` for a true
  two-slot exchange (path `[i, j]`, `v`/`old` are the new/previous values at
  `i`; replay-equivalent to two `set`s). sys.monitoring may DISABLE the
  range() for-line after the first visit; integer locals used by slot hints
  are snapshotted at LINE-enter so a delayed flush still sees the right
  indices. Hinted and full diffs emit the same IR.
- Laptop 3.13.11 (same machine as m3s4): untraced 1.2096 ms, traced 7-run
  median **55.44 ms / 45.83x** (2-run official-style 57.12 ms / 47.22x),
  **19,914 events** (19,900 `op:"swap"`). Previously m3s4 **83.6 ms / 71x /
  59,924 events**. AC9 50x **met**. The 20x target is **not met** (~24 ms
  would be needed). Box 3.13.5: 49.05 ms / 44.73x, same 19,914 events.
- IR v1 schema, types, README, Python/TS replay, semantics, and recognize
  accept `op:"swap"`. Degrade-then-stop policy tests and the limited bubble
  fixture use n=60 so the cap is still reached after the cheaper stream.

Combined Python suites after land (including 3 new import-surface tests and
one compact expand sample): laptop and box **427 passed / 6 xfailed** (3.13)
and **393 passed / 34 skipped / 6 xfailed** (3.11). Studio `npm test`: **48/48**.

**Independent held-out set (heldout2): labelled at ac278dd, scored once after that commit.**

32 new programs, split `heldout2`, verbatim from TheAlgorithms/Python @
`30507bbe41397065728167fb09aa820f9fce8dc7`. None of the ids were in the
original 105. Labels were written from the source and driver (`LABELING.md`)
and committed before the first recogniser run. `recognize.ts` was not edited
for this set (it already accepted additive `op:"swap"` from ef66973). Do not
retune this set or the original `heldout` labels from these numbers. See
`corpus/HELD-OUT-2.md`.

First run (box): 32/32 ran, 0 skipped, 0 raised on CPython 3.13.5 and 3.11.18.
Classification is identical on both interpreters.

| split | ops precision / recall | structures precision / recall |
|---|---|---|
| original heldout (23, earlier first run, 3.13) | 0.917 / 0.859 (TP 55, FP 5, FN 9) | 1.000 / 0.953 (TP 41, FP 0, FN 2) |
| heldout2 (32, this first run, 3.13 and 3.11) | **0.876 / 0.788** (TP 78, FP 11, FN 21) | **0.781 / 0.862** (TP 50, FP 14, FN 8) |

Integrity: 1538 ops (3.13) / 1544 ops (3.11); 0 stamped observed, 0 basis
stronger than evidence, 0 without resolvable evidence. Reports:
`corpus/reports/heldout2-py313.md` and `heldout2-py311.md`.

Honest misses (not retuned): `compare` recall 0.67 (several numeric / string /
DP comparisons not recognised); `write` recall 0.65; `tree` recall 0.00 on
`trie` and `lowest_common_ancestor`; `cell_update` 0.33 / 0.33;
`combination_sum` is FP as stack push/pop; `hash_table` is FP as map/insert.
This is a real generalisation gap versus the original 23-program held-out set.

**CI + local lint.** Workflows in `.github/workflows/` now match this tree
(`docs/architecture/ci.md`). `node scripts/lint.mjs` runs ruff (`E9`,`F`;
config `ruff.toml`), the architecture gate, and Studio `tsc --noEmit`.
Python test extras are `pip install -e "./sdk/python[dev]"`. The Python
matrix is 3.11–3.14 × Ubuntu/Windows/macOS; 3.15 is not included until a
local run exists. Pre-architecture Next.js / core / player-embed / C++ /
Java v0 jobs were replaced, not kept as false greens.

**Diagnostics (terminal + Studio).** `python -m algoverse run script.py`
(`algoverse` console script) compiles the file first; a syntax error is
reported as confirmed syntax and the file is not imported (tested). Encoding
or decode failures are confirmed compile. Exceptions during import or
execution are confirmed runtime; the existing IndexError heuristic stays
inferred (may be wrong). The tracer writes a `diag` with
`data.category=runtime` / `certainty=confirmed` before `session.end` so
Studio can show the same labels (`data-kind` + `data-category` on the
Diagnostics tab). `import algoverse` still does not load the CLI.

**M5 follow-ups** landed at 91263ed (string/set/map panels, seek-stable
packing, plan early-exit, call-site highlight, honest 50k paint FPS).
Accepted; not retuned in this slice.

**M7 (prepare-not-publish).** CLI `open` / `serve` / `export --html` /
`inspect` / `doctor` are implemented (no stubs). `doctor` probes nine
languages (python, javascript, typescript, c, cpp, java, rust, go,
csharp) and reports verified / unverified / missing from a version
command this run. Adapter status is independent: only Python
(`algoverse.tracing`) is shipped; a detected `javac` or `rustc` is not
a claim of IR v1 support. `open`/`export` write a self-contained Studio
HTML with inlined CSS/JS/worker and `window.__AV_TRACE__` so a clean
venv with no Node can replay offline, including legacy v0 JSON.
`serve` starts the loopback hub and prints the Studio URL. `inspect`
summarises IR v1 or labels v0 without inventing IR v1.

Wheel + sdist (`algoverse-0.2.0`) contain the built Studio
(`algoverse/_studio/index.html`). Official laptop clean install:
`python scripts/verify_wheel.py --outside C:\Users\reyan\Algoverse-m2-staging\m7-verify`
(CPython 3.13.11, Node stripped from PATH, `pip install --no-index`)
VERIFY OK; installed copy was
`...\m7-verify\venv\Lib\site-packages\algoverse\` (not the
checkout). Box (unofficial, CPython 3.13.5): same script at
`/tmp/algoverse-m7-verify`, also VERIFY OK, doctor exit 0. CLI tests:
15/15 on laptop 3.13.11 and 3.11.9, and on the box 3.13.5 and 3.11.18.
`node scripts/lint.mjs` passed after the pack metadata fix (PEP 639
`license = "MIT"`).

Official laptop perf gate (`benchmarks/m7/gate.py`): import overhead
median **13.32 ms** vs official ceiling 30 ms (baseline 18.59 ms +/- 50%)
**PASS**. CI job uses `--ci` (200 ms ceiling) so GHA slowness is not
the product AC. Structure 50x / 50k paint are recorded official
numbers (55.44 ms / 45.83x; 32.2 ms p95, 60 FPS not met) with
tolerance bands in `benchmarks/m7/baselines.json`.

Read-only PyPI check 2026-12-02 (Asia/Calcutta):
`GET https://pypi.org/pypi/algoverse/json` returned **404**. Name
appears unregistered. Nothing was uploaded. Trusted Publishing
(`.github/workflows/publish.yml`) is `workflow_dispatch` only and
uploads only if the dispatcher types `publish`. Docs: `docs/architecture/m7.md`,
`licenses.md` (runtime Python deps: none; Studio bundle React 19.2.4 MIT
+ Algoverse MIT; no GPL/AGPL shipped), `CHANGELOG.md`, `mkdocs.yml`.

Laptop `doctor` toolchain status from the clean venv (not a support
claim): python / javascript / c / cpp / java / go **verified**;
typescript / rust **missing**; csharp **unverified** (`dotnet.exe`
present, no .NET SDK).

**M8 groundwork (this slice).** ADR-0017 records the language adapter
contract and amends ADR-0011: IR v1 is stable enough to begin adapters;
legacy v0 C++/Java SDKs (main checkout only) are not IR v1 support and
are not in this worktree. The language-independent checker is
`adapters/conformance/check.py` (fixtures `add`, `exc`, `list_mut`).
The shipped Python adapter is green: 5/5 on laptop 3.13.11 and 3.11.9,
and on the box 3.13.5 and 3.11.18. No non-Python adapter is shipped.
Next implementation order: JavaScript (node v22.13.1 verified on the
laptop), then TypeScript (`tsc` missing; may share the JS adapter),
then C/C++ (MinGW 6.3, old), Java (runtime verified, javac not the
binary that succeeded), Rust (missing), Go (1.26.7 verified), C#
(dotnet without an SDK). A language is supported only when doctor
verifies the toolchain, the adapter is shipped, and the suite is green.

**JavaScript adapter (this slice).** Real tracing via the Node inspector
protocol (not a source-level fake). Official laptop Node v22.13.1:
conformance + CLI tests green (26 passed on 3.13.11; 11 JS+conformance
on 3.11.9). Unofficial box Node v24.22.1 also green. Studio evidence:
`docs/architecture/m8-evidence/javascript-studio.png`.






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
| 3309900 | PROGRESS SHA record + preservation check |
| e36cb08 | M4: evidence-only recogniser (`recognize.ts`), C5 frozen (ADR-0016, additive `SemanticOp`), gate covers semantic engine (required files + name-branching patterns), corpus (105 programs, TheAlgorithms/Python @ 30507bb, dev/held-out) + runner + evaluator + reports, structure scene (`structures.ts`, `StructureStage.tsx`), recognition tests (integrity, name independence via automatic renaming, generic fallback), M4 E2E + m4-evidence |
| aa34cda | M3 slice 4: overhead (structure n=200 216 ms -> 79 ms on the same machine, same 59,924 events), compact tuple events + `EventLog` readers, structure-mode silent-line DISABLE with ordered implicit-dunder flush, `_ANALYSIS`/`_SOURCES` caches, swap-pair fast path, settrace thread probe -> `lanes` gap, tests |
| c7e437c | Make `import algoverse` cheap via PEP 562 lazy public names; eager `emit` so `from algoverse import emit` is the function; `tests/test_import_surface.py` |
| ef66973 | Structure-mode overhead: range-for induction `var.set` skip, additive `obj.mut op:"swap"`, hinted-index snapshot + for-line DISABLE, IR/schema/replay/recognize/semantics, policy test n=60 |
| c61817e | Retarget IR tests: swap evidence is one `op:swap` or two `op:set`; limited fixture n=60 so degrade-then-stop still fires |
| 9c41429 | Record import-latency and structure-mode 50x laptop results in PROGRESS.md |
| 00fda90 | Defer inspect, webbrowser and the IR writer until trace actually runs; `from algoverse import trace` laptop overhead 18.59 ms (under 30 ms) |
| ac278dd | Independent heldout2 set: 32 labelled programs from new upstream files, labels written from source, not yet scored |
| 350809f | architecture/v1 CI workflows + local lint (`ruff` E9/F, architecture gate, Studio tsc); `docs/architecture/ci.md` |
| 80c9871 | Confirmed vs inferred diagnostics + `algoverse run` compiles before import |
| f3fa7df | Record first-run heldout2 scores and the lazy trace-import result |
| 1c98a29 | Robustness suite: unseen, large, failing, and soak runs |
| 91263ed | String/set/map panels, seek-stable packing, plan early-exit, honest paint FPS |
| 2645931 | M7: real CLI, wheel+sdist with Studio, clean install, prepare-not-publish |
| 1dc1fa4 | M8: adapter contract, ADR-0017, and IR v1 conformance suite |
| a4a7203 | M8: JavaScript IR v1 adapter with real Node inspector tracing |
| d1c8239 | M8: TypeScript IR v1 adapter (tsc + JS inspector, source maps) |
| 37da6be | M8: C IR v1 adapter with real GDB/MI tracing |
| d5196d7 | M8: C++ IR v1 adapter with real GDB/MI tracing |
| d651909 | M8: Go IR v1 adapter with real Delve JSON-RPC tracing |
| 858fc68 | M8: Java IR v1 adapter with real JDI tracing |
| a51e5a9 | M8: Rust IR v1 adapter with real GDB/MI tracing |
| 2ea8d63 | M8: C# IR v1 adapter with real netcoredbg tracing |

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
.venv\Scripts\python.exe examples\m4\structures_tour.py   # heap + linked list + stack (structure scene)
.venv\Scripts\python.exe examples\m4\table_fill.py        # DP table
.venv\Scripts\python.exe examples\m4\tree_insert.py       # binary search tree
.venv\Scripts\python.exe examples\m5\linked_list.py       # linked list + pointers
.venv\Scripts\python.exe examples\m5\stack_queue.py       # stack + queue
.venv\Scripts\python.exe examples\m5\call_stack.py        # recursion / call stack
.venv\Scripts\python.exe examples\m5\graph_dfs.py         # graph + frontier stack
.venv\Scripts\python.exe examples\m5\insertion_shift.py   # array scene (insertion)
.venv\Scripts\python.exe examples\m5\map_count.py         # generic map view
.venv\Scripts\python.exe examples\m5\generic_points.py    # generic object fallback
```

M4 corpus (traces are gitignored):

```powershell
$env:PYTHONPATH="sdk\python"; .venv\Scripts\python.exe corpus\run_corpus.py corpus\out-py313
cd studio; npx tsx ../corpus/evaluate.ts ../corpus/out-py313 --split heldout
```

## Test commands and latest results

Import + structure-overhead verification, 2026-12-02 ~02:08-02:16 IST
(Asia/Calcutta), at c61817e (tests run after ef66973 and the IR-test
follow-up). Laptop Windows CPython 3.13.11 / 3.11.9; box Linux 3.13.5 /
3.11.18.

| Suite | Command | Laptop 3.11.9 | Laptop 3.13.11 | Box 3.11 / 3.13 |
|---|---|---|---|---|
| `tests` + `tests_gate` | `<py> -m pytest tests tests_gate -q` | **393 passed / 34 skipped / 6 xfailed** | **427 passed / 6 xfailed** | same (3.11.18 / 3.13.5) |
| import surface | `pytest tests/test_import_surface.py -q` | (in the combined run) | 3/3 | 3/3 |
| TS core | `cd studio; $env:ALGOVERSE_PYTHON=<py>; npm test` | | **48/48** | (not re-run as a box command this slice) |

Previous M5 verification, 2026-12-02 ~00:39-00:55 IST (Asia/Calcutta). Laptop Windows
CPython 3.13.11 / 3.11.9; box Linux 3.13.5 / 3.11.18. Python suites then were unchanged
from M4 (no SDK tracer changes in that slice) and were re-run at 2c91402.

| Suite | Command (from `sdk\python`) | Laptop 3.11.9 | Laptop 3.13.11 | Box 3.11 / 3.13 |
|---|---|---|---|---|
| legacy unittest | `<py> -m pytest tests -q` | box: part of 389 passed (merge-story 3.11 failure is fixed) | box: part of 423 passed | **389 passed / 34 skipped / 6 xfailed** (3.11); **423 passed / 6 xfailed** (3.13) for `tests`+`tests_gate` |
| release gate | `<py> -m pytest tests_gate -q` | **229 passed / 34 skipped / 6 xfailed** (was 50 failed) | **263 passed / 6 xfailed** (was 50 failed) | same on laptop 3.11.9 / 3.13.11 and box 3.11.18 / 3.13.5 |
| (gate failures) | | **none** — the previous 50 legacy `visualize`/`session`/old-viewer failures are fixed; 6 xfails remain (async body / worker-thread frames, all three tracers). 0 `[trace]`/M2/M3 failures | | |
| M2/M3 new | `test_m3_compact test_m3_c2_interface test_m3_backends test_m3_reconstruction test_trace_m2 test_m2_failures test_m3_policy test_m3_hub_lifecycle test_m2_runtime` | all pass (31 skips = the two-backends-in-one-interpreter comparisons, which need 3.12+) | all pass | all pass |
| TS core (+5 M5 engine tests; 40 total) | `cd studio; $env:ALGOVERSE_PYTHON=<py>; npm test` | 40/40 | 40/40 | 40/40 (3.13; fixtures need PYTHONPATH) |
| E2E (M2-M5, 24 tests) | `cd studio; $env:PW_CHANNEL="chrome"; npx playwright test` | 24/24 after StructureStage deletion + m4.spec fix (first run 14/24 on a stale bundle) | 24/24 | m5 12/12 and m4 3/3 on 3.13; full 24 not re-run as one box command this turn |
| M4 corpus | `corpus/run_corpus.py` + `corpus/evaluate.ts` | 74 ran, 31 skipped (PEP 695 upstream syntax), 0 raised | 105 ran, 0 raised | identical numbers to the laptop |
| legacy timeout repro | `<py> benchmarks/m2/timeout_repro.py` (SafetyTests timeout test x20) | 20/20 | 20/20 | 20/20 |
| hub security flake | `test_security_hub.py` x10 | | 10/10 after the drain fix (was 1/8 failing with WinError 10053) | |
| no-algorithm-branching (now requires `recognize.ts`, `semantics.ts`, `replay.ts`; forbids name-vs-literal branching and field-name hints in `packages/trace/src/ir1`) | `node scripts/check-no-algorithm-branching.mjs` | pass (88 files) | pass | pass (33 files) |

Laptop E2E note: Playwright 1.65.1's bundled Chromium is not installed on the
laptop; `PW_CHANNEL=chrome` uses installed Chrome. `npx playwright install
ffmpeg` was run once (1.6 MB into %LOCALAPPDATA%\ms-playwright) for video.

M7 pack verify (outside the checkout, Node stripped, `pip install --no-index`):
`python scripts/verify_wheel.py --outside <dir-outside-checkout>`. Official
laptop: VERIFY OK at `C:\Users\reyan\Algoverse-m2-staging\m7-verify`.
Box: VERIFY OK at `/tmp/algoverse-m7-verify`. CLI unit tests
(`test_cli_diagnostics.py`, `test_cli_m7.py`, `test_import_surface.py`):
15/15 on laptop 3.13.11 and 3.11.9 and on the box 3.13.5 and 3.11.18.
Official laptop `python benchmarks/m7/gate.py`: import median 13.32 ms
(PASS vs 30 ms ceiling).

## Benchmarks (laptop, `benchmarks/m2/bench_m2.py`, same harness as M1)

**Import + structure overhead (2026-12-02, CPython 3.13.11, same HP Omen 16
R7 7840HS as m3s4; focused AC9 + import timing, not a full `bench_m2.py`
hub/live rerun):**

| measurement | m3s4 (2026-11-29) | this slice | notes |
|---|---|---|---|
| `import algoverse` warm overhead vs bare | 143.14 ms | **8.51 ms** | bare 66.76, import 75.28; target <30 ms **met** |
| `from algoverse import trace` warm overhead | 143+ ms (import 212.30, bare 69.16) | **18.59 ms** (was 52.29 ms at c7e437c) | after 00fda90: bare 83.80, trace-import 102.40; quieter c7e437c run was 52.29 ms; target <30 ms **met** |
| bubble n=200 `structure` (AC9 ≤50x, then 20x) | 83.6 ms / 71x, 59,924 ev | **55.44 ms / 45.83x**, 19,914 ev | 7-run median drop min/max; 2-run 57.12 ms / 47.22x; 50x **met**, 20x **not met** |

Box 3.13.5 (same events): structure n=200 49.05 ms / 44.73x.

**Slice 4 (previous official full harness): `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3s4.json`** (3.13.11):

| workload | slice 3 (m3s3) | slice 4 (m3s4) | events |
|---|---|---|---|
| bubble n=200 `structure` (AC9 target 50x) | 265 ms / 208x | **83.6 ms / 71x** | 59,924 (unchanged) |
| bubble n=200 default (`lines`) | 392 ms / 312x | **130.9 ms / 100x** | 139,947 (unchanged) |
| bubble n=500 default | | 795 ms / 92x | 874,976 |
| binary_search n=1000 | 1.21 ms / 383x | **0.47 ms / 171x** | 109 (unchanged) |
| fib(15) | | 15.7 ms / 232x | 7,899 |
| bfs 15x15 dict graph | | 19.4 ms / 329x | 6,303 |
| M2 demo bubble n=20 | | 1.16 ms / 114x | 1,110 |

A/B on the same machine, interleaved, `benchmarks/m2/ab_bubble.py`, bubble
n=200, 7-run medians, 2 rounds (3.13.11): cc86896 structure 234.6/227.4 ms,
lines 399.9/397.1; 3309900 structure 216.6/221.0, lines 397.0/371.3;
**slice 4 structure 78.5/79.5, lines 120.0/132.7**. Event counts are identical
in all three versions (no events dropped). 3.11.9 (settrace): 3309900
structure 342.3 / lines 515.8 ms -> slice 4 98.6 / 179.3 ms (untraced 1.12 ms:
~88x / ~160x).

Profile findings (py-spy + cProfile, box 3.13, bubble n=200 structure):
- ~30-45% of traced time was the cyclic GC repeatedly traversing the ~60k
  event dicts (each holds nested dicts, so they stay GC-tracked). Hot events
  (line, branch, int var.set, int obj.mut set) are now stored as flat tuples
  of atoms, which CPython untracks after one collection; `EventLog.expand()`
  rebuilds the exact IR dict (same keys, same order; `dumps_line` output is
  byte-identical, tested). The wire format and NDJSON are unchanged.
- LINE callbacks on lines with no store, mutation, call-like instruction or
  hint return DISABLE in `structure` mode (the line is still the current
  line for the next event; implicit dunder calls flush the pending caller
  line first so ordering is unchanged: `silent_dunder` cross-backend test,
  mutation-checked).
- Per-code analysis and source reads are cached across sessions (weakref +
  fid validated; bounded).
- Remaining cost is spread: slot-hint diff ~44%, flush ~21%, line callback
  ~15%. No single hotspot is left for native code; no Rust.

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

## M4 results (real corpus runs; full tables in `corpus/REPORT.md`)

Corpus: 105 labelled programs (109 upstream files) from TheAlgorithms/Python at
`30507bbe41397065728167fb09aa820f9fce8dc7`, verbatim, MIT; drivers only call
upstream code. Dev 82 (recogniser tuned on it), held-out 23 (labelled after
development stopped, scored once; recogniser SHA-256 828c90bb... recorded,
regenerated report identical). Program-level micro-averages:

| split | Python | n | op P | op R | structure P | structure R |
|---|---|---|---|---|---|---|
| **held-out** | 3.13 | 23 | **0.917** | 0.859 | 1.000 | 0.953 |
| held-out | 3.11 | 16 | 0.900 | 0.878 | 1.000 | 0.969 |
| dev | 3.13 | 82 | 0.965 | 0.892 | 0.977 | 0.903 |
| dev | 3.11 | 58 | 0.974 | 0.879 | 0.979 | 0.877 |
| all | 3.13 | 105 | 0.955 | 0.885 | 0.983 | 0.914 |

Per-op held-out precision (3.13): swap 0.80, compare 1.00, read 1.00, write
0.71, insert 0.86, delete 1.00, enqueue/dequeue 1.00, link 1.00, visit 0.67,
cell_update 1.00, push/pop n/a (0 emitted; 1 missed). Integrity on every run:
0 ops stamped `observed`, 0 basis stronger than evidence, 0 unresolvable
evidence. One held-out label error found during diagnosis (check_cycle
`delete`, recall only) is documented, not corrected.

## Known gaps / limitations (honest)

0. **M4 precision target (0.95) NOT met on held-out code** (0.917 / 0.900).
   Failure modes: library-internal fields surfaced as writes (`queue.Queue`),
   list-of-lists adjacency not recognised as a graph, boolean DP tables taken
   for visited grids, holder-field (linked) stacks/queues not recognised,
   compares under `not`/`or`/conditional expressions skipped, slice reversal
   counted as swap. Dev-only: `defaultdict` opaque (tracer gap), ring-buffer /
   two-stack queues, temp-variable heaps. Recall 0.86-0.89.
   Studio: the structure scene is chosen only when its panels carry >= 50% of
   the recognised non-read ops (otherwise the generic/array view, which hides
   less); dict-trees are not drawn as trees; panels cap at 32 cells / 14x14 /
   40 nodes with an on-stage "N more not drawn" note.

1. **AC9 50x met; 20x still missed.** Laptop structure n=200 is 45.83x
   (55.44 ms, 19,914 events) vs the old 71x / 83.6 ms / 59,924 events.
   20x would need ~24 ms. Default `lines` detail was not re-benchmarked
   on the laptop this slice (m3s4 was 100x). Remaining cost is the LINE /
   flush / hinted-swap body, not the finish gap scan.
2. **Resolved this slice: M3 AC "all tests_gate pass".** The 50 legacy
   `[visualize]`/`[session]`/old-viewer failures are fixed for real (no
   skipped/deleted/weakened gate tests). 3.11: 229 passed, 34 skipped, 6
   xfailed. 3.13: 263 passed, 6 xfailed. The 6 xfails are the documented
   unsupported-scope cases. `tests/test_story.py::test_merge_story_shows_divide_conquer_merge`
   now also passes on 3.11 (story view drops `<listcomp>` frames that 3.13
   inlines). Laptop confirmation: same counts as the box, plus `tests` 160 passed on 3.11 and 3.13.
3. settrace (3.11): `exc.reraise` and the `exc.handled` after it are
   `reconstructed`; inlined comprehensions on 3.12+ under forced settrace
   order the loop variable's `var.set` earlier (documented + tested: final
   state identical); threads other than the traced one are not observed, but user code running
   on them now yields a `lanes` gap on both backends (settrace: a
   `threading.settrace` probe that clears itself on the first user frame and is
   removed at stop; tested native + forced settrace); if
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
8. **Resolved: both import targets are under 30 ms on the laptop.** Quiet
   `import algoverse` overhead after c7e437c: 8.51 ms. After 00fda90, a
   slightly busier run: `import algoverse` 16.22 ms, `from algoverse import
   trace` 18.59 ms.
9. Graph visit/discover/path steps are `inferred`; return steps in the generic
   scene have no line highlight.
10. **CI workflow files now exist** (`.github/workflows/ci.yml`,
   `trace-conformance.yml`) for architecture/v1: lint, Python 3.11–3.14 ×
   Ubuntu/Windows/macOS, Studio typecheck + unit tests, Playwright e2e.
   They have **not** run on GitHub (branch is local-only, not pushed).
   Local lint (`node scripts/lint.mjs`) is green: ruff E9/F, architecture
   gate, studio `tsc --noEmit`. CPython 3.15 is still not in the matrix
   (no local run yet). Pre-architecture Next.js / C++ / Java v0 jobs were
   not kept.
11. AST lens stays OFF.
12. Async bodies (session ends when the coroutine is returned) and worker
   threads remain strict xfails in `test_scope_async_threads` for `[trace]`
   (reason text describes the actual behaviour).
13. **50k Canvas 60 FPS is not met** on a real paint measurement
   (interpolate + `paintFrame` + `getImageData` flush in Chromium).
   Official laptop (R7 7840HS): 32.2 ms p95 / ~31.1 FPS at 50k marks.
   Unofficial box: 36.0 ms p95 / ~27.8 FPS. The 2k-mark budget does
   make 60 FPS on the laptop (13.2 ms p95). Representative scenes
   (tens of marks) are well under 16 ms. See
   `benchmarks/m5/results-paint.json`.

## Remaining work - next exact steps

1. (done) M2 e7dc4a5; M3 slices 1-4 (c2d3998, cc86896, 1e55672, aa34cda).
2. (done) M4 at e36cb08 (precision target missed on held-out; recorded).
3. (done) M5 at d99fc9a, plus a follow-up that deletes leftover
   `studio/src/StructureStage.tsx` (the hash-diff land did not remove files
   deleted on the box, so the first laptop `npm run build` failed and E2E
   ran a stale bundle). After the delete: laptop build OK, Playwright
   **24/24** with `PW_CHANNEL=chrome`. Also tighten m4.spec: panels are
   contained (tree now also has callstack) and highlight-count ignores
   call-stack frames. Laptop+box Python/TS numbers are in "Test commands".
4. (done) M6 at 34232e3, accepted at e0ae0b8: open/reset, v0 JSON
   replay, keyboard/fullscreen, 360 px, HTML export, diagnostics labels,
   axe zero serious/critical, visual baselines, bundle 88 KB gzip, retirement
   docs + player-embed/`/trace` removal on architecture/v1 at land.
5. (done) Legacy 50 `tests_gate` failures fixed at 75a56f5:
   real (visualize/session/viewer); unit tests retargeted to the honest
   contracts; 3.11 merge-story failure also fixed. Laptop 263/6 and 229/34/6.
6. (done) Import latency: `import algoverse` 8.51 ms quiet / 16.22 ms later
   on the laptop (under 30 ms) at c7e437c. `from algoverse import trace`
   18.59 ms at 00fda90 (under 30 ms) after deferring `inspect` /
   `webbrowser` / writer. Structure 50x met at ef66973 (45.83x laptop,
   19,914 events); **20x not met**.
7. (done) Independent held-out set `heldout2`: 32 new programs labelled from
   source at ac278dd, scored once afterwards (ops 0.876 / 0.788, structures
   0.781 / 0.862). Not retuned.
8. (done) CI workflow files + local lint at 350809f (`docs/architecture/ci.md`).
9. (done) Terminal + Studio diagnostics at 80c9871: categories syntax /
   compile / runtime / logic, labelled confirmed vs inferred.
   `python -m algoverse run` compiles before any import. Other CLI
   commands (`open`/`serve`/`export`/`inspect`/`doctor`) were implemented
   for real in M7 (this slice).
10. (done) Robustness suite (`tests_gate/test_robustness.py`): unseen
    program, large data with a visible cap gap, custom objects, deep
    recursion + RecursionError identity, worker-thread lanes gap,
    mid-run failure, and a bounded default soak. The ten-minute soak is
    opt-in (`ALGOVERSE_SOAK=1`) so CI stays short. Async bodies and
    worker-thread frames remain the documented unsupported-scope xfails.
    NEXT was M5 follow-ups (now done, this slice), then M7
    prepare-not-publish, then M8 adapter groundwork. Optional later:
    honest structure 20x; recogniser generalisation only as
    evidence-based rules validated on dev, then a new heldout3 labelled
    before scoring (do not retune heldout/heldout2).
11. (done) M5 follow-ups at 91263ed: string/set/map panels, empty-panel
    packing with seek-stable `boxAt(i)`, `Engine.plan` early-exit on
    write-heavy traces, call-site highlight, honest 50k Canvas paint
    measurement (60 FPS not met; recorded, not faked).
12. (done) M7 prepare-not-publish (this slice): CLI `open`/`serve`/
    `export --html`/`inspect`/`doctor` are real (no stubs). `doctor`
    lists nine languages with verified/unverified/missing toolchain
    status; only the Python IR v1 adapter is shipped. Wheel+sdist
    include the built Studio. Box clean venv install outside the
    checkout (`/tmp/algoverse-m7-verify`) with Node stripped from PATH
    and `pip install --no-index` succeeded: `doctor`, `run --save`,
    `inspect`, `export`, `open --no-browser` all worked (doctor exit 0).
    Official laptop verify (CPython 3.13.11, same script at
    `C:\Users\reyan\Algoverse-m2-staging\m7-verify`, Node stripped,
    `--no-index`): VERIFY OK; install path was the venv site-packages
    (not the checkout). Official import gate median 13.32 ms vs 30 ms
    ceiling (PASS). Laptop doctor (clean venv): python/javascript/c/cpp/
    java/go verified; typescript/rust missing; csharp unverified (dotnet
    without an SDK). Docs
    (`docs/architecture/m7.md`, `licenses.md`, `CHANGELOG.md`,
    `mkdocs.yml`, SDK README), MIT `LICENSE`, perf gates
    (`benchmarks/m7/gate.py`, official import ceiling 30 ms; CI band
    200 ms). Read-only PyPI check 2026-12-02 (Asia/Calcutta):
    `GET https://pypi.org/pypi/algoverse/json` returned 404 (name
    appears unregistered). Trusted Publishing workflow
    (`.github/workflows/publish.yml`) is manual and uploads only if
    the dispatcher types `publish` — not run, nothing uploaded.
13. (done) M8 groundwork at 1dc1fa4: ADR-0017 + `adapters/conformance`
    + Python-adapter tests.
14. (done) JavaScript IR v1 adapter (this slice): real Node inspector
    tracing (`node --inspect-brk` + CDP). `algoverse run file.js`
    auto-detects language, runs `node --check` first (confirmed syntax
    diagnostics with file and line; the program is not executed),
    preserves process exit status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Official laptop Node v22.13.1: 26 passed
    (3.13.11) including JS+CLI+conformance, 11 passed JS+conformance
    on 3.11.9. Box unofficial Node v24.22.1 also green. Studio still:
    `docs/architecture/m8-evidence/javascript-studio.png` (array write
    mid-sort from `visual.js`).
15. (done) TypeScript IR v1 adapter (this slice): user-level
    TypeScript 5.9.3 installed outside the checkout (no admin) at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains` (laptop) and
    `/workspace/algoverse-toolchains` (box). `algoverse run file.ts`
    runs `tsc` (confirmed compile diagnostics with file and line; the
    program is not executed), traces the emit with the JS inspector,
    and remaps locations to the `.ts` source. Official laptop (with
    `ALGOVERSE_TOOLCHAIN_DIR` set): tsc 5.9.3 **verified**, 6/6 tests
    on 3.13.11 and 3.11.9, conformance green. Without that env or
    PATH, `doctor` still reports TypeScript **missing** (honest).
    Studio still: `docs/architecture/m8-evidence/typescript-studio.png`.
16. (done) C IR v1 adapter (this slice): compile with `-g -O0 -std=c11`,
    then real GDB/MI stepping (not a source-level fake). `algoverse run
    file.c` auto-detects C, reports gcc errors as confirmed diagnostics
    with file and line (the program is not executed), preserves the
    program exit status, and writes IR v1 that passes `add`/`exc`/
    `list_mut`. C has no language exceptions; the exc fixture emits a
    documented `gap` (`reason=unsupported`) instead of inventing throws.
    Official laptop: MinGW gcc 6.3.0 + gdb 7.6.1, 6/6 tests on 3.13.11
    and 3.11.9. (C17 is not accepted by this gcc; the adapter uses C11
    and docs flag that limit.) Box unofficial: gcc/g++ 14.2.0 + gdb
    16.3 (installed this slice via apt), also 6/6 on 3.13.5 and 3.11.18.
    Studio still: `docs/architecture/m8-evidence/c-studio.png` (mid-sort
    bars from `visual.c`, C source visible).
17. (done) C++ IR v1 adapter (this slice): compile with
    `-g -O0 -std=c++14`, then the same GDB/MI tracer, with `catch throw`
    / `catch catch` for real C++ exceptions (`exc.raise` / `exc.handled`).
    Official laptop: MinGW g++ 6.3.0 + gdb 7.6.1, 6/6 tests on 3.13.11
    and 3.11.9. GDB 7.6.1 has no `-catch-throw` MI command; the adapter
    falls back to the CLI form, which works. That g++ accepts `-std=c++14`
    (the advertised baseline) and `-std=c++17` experimentally/incompletely,
    and rejects `-std=c++2a` / C++20. The adapter compiles as C++14 and
    docs flag the limit. Box unofficial: g++ 14.2.0 + gdb 16.3, also 6/6
    on 3.13.5. Studio still:
    `docs/architecture/m8-evidence/cpp-studio.png` (mid-sort bars from
    `visual.cpp`, C++ source with iostream visible).
18. (done) Go IR v1 adapter (this slice): `go build -gcflags=all=-N -l`,
    then real Delve JSON-RPC tracing (not a source-level fake).
    `algoverse run file.go` auto-detects Go, reports compile errors as
    confirmed diagnostics with file and line (the program is not
    executed), preserves `os.Exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Panics are observed as `exc.raise` via
    `runtime.gopanic`; a recovered panic is `exc.handled`. Integer
    return values are read from RAX after `stepOut` (amd64). User-level
    Delve **1.27.2** was installed outside the checkout (no admin) at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\bin` (laptop)
    and `/workspace/algoverse-toolchains/bin` (box). Official laptop
    (with `ALGOVERSE_TOOLCHAIN_DIR` set): go 1.26.7 + dlv 1.27.2
    **verified**, 6/6 tests on 3.13.11 and 3.11.9. Without that env or
    `dlv` on PATH, `doctor` reports Go **unverified** (go is present
    but dlv is required to trace) — honest. Box unofficial: go 1.27.3
    + dlv 1.27.2, 6/6 on 3.13.5 and 3.11.18. Studio still:
    `docs/architecture/m8-evidence/go-studio.png` (mid-sort bars from
    `visual.go`, Go source visible).
19. (done) Java IR v1 adapter (this slice): `javac -g`, then real
    JDI tracing via a shipped `JavaTrace` helper compiled against
    `jdk.jdi` (not a source-level fake). `algoverse run file.java`
    auto-detects Java, reports `javac` errors as confirmed diagnostics
    with file and line (the program is not executed), preserves
    `System.exit` status, and writes IR v1 that passes `add`/`exc`/
    `list_mut`. Return values come from `MethodExitEvent.returnValue()`;
    exceptions from `ExceptionEvent` (raise + handled via
    catchLocation); `int[]` mutations from successive JDI array
    snapshots. Fixtures use a non-public `class Main` so filenames
    can stay `add.java` / `exc.java` / `list_mut.java` / `visual.java`.
    Official laptop: Oracle JDK 26.0.2 + `jdk.jdi@26.0.2` (already
    installed; no JDK install this slice), 6/6 tests on 3.13.11
    (35.79s) and 3.11.9 (37.31s). Box unofficial: OpenJDK 25.0.5.1
    + `jdk.jdi@25.0.5.1` (apt `openjdk-25-jdk-headless` this slice),
    6/6 on 3.13.5 and 3.11.18. Studio still:
    `docs/architecture/m8-evidence/java-studio.png` (mid-sort bars
    from `visual.java`, Java source visible; 80 events).
20. (done) Rust IR v1 adapter (this slice): `rustc -g -C opt-level=0
    --edition 2021 --crate-name avprog`, then real GDB/MI tracing
    (not a source-level fake). `algoverse run file.rs` auto-detects
    Rust, reports rustc errors as confirmed diagnostics with file
    and line (the program is not executed), preserves
    `std::process::exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Break on `avprog::main` (not the C ABI
    trampoline). Implicit returns are finished at the function's
    closing brace so integer `frame.exit` values are captured.
    `Vec` / `&mut [i32]` `obj.mut` is reconstructed from GDB
    snapshots (rustc 1.85 Unique vs rustc 1.100 NonNull layouts).
    Panics are observed via `std::panicking::begin_panic` and the
    `catch_unwind` landing pad (`exc.raise` / `exc.handled`). On
    Windows, GDB 18 may skip the `begin_panic` stop during unwind;
    the raise is then recorded from the landing-pad stop (still a
    real debugger event). User-level installs (no admin, outside
    the checkout, PATH not modified): rustup **stable-x86_64-pc-
    windows-gnu** rustc **1.100.1** at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\{cargo,rustup}`;
    portable **w64devkit 2.11.0** (GDB **18.1**, 64-bit) at
    `...\toolchains\w64devkit` because official MinGW gdb 7.6.1
    is a 32-bit binary and cannot load rustc's x86_64 PE. Official
    laptop (with `ALGOVERSE_TOOLCHAIN_DIR` set): rustc 1.100.1 +
    gdb 18.1 **verified**, 6/6 tests on 3.13.11 and 3.11.9. Without
    that env, `doctor` reports Rust **missing** (honest). C/C++
    continue to use the PATH MinGW gdb 7.6.1. Box unofficial:
    rustc 1.85.1 + gdb 16.3, 6/6 on 3.13.5 and 3.11.18. Studio
    still: `docs/architecture/m8-evidence/rust-studio.png`
    (mid-sort bars from `visual.rs`, Rust source visible; 100
    events).
21. (done) C# IR v1 adapter (this slice): file-based `dotnet build
    file.cs -c Debug` from an empty temp cwd (PDB paths stay on
    the original source; the fixture dir is not dirtied), then
    real Samsung netcoredbg GDB/MI tracing (not a source-level
    fake; vsdbg is not used). `algoverse run file.cs` auto-detects
    C#, reports `dotnet` compile errors as confirmed diagnostics
    with file and line (the program is not executed), preserves
    `Environment.Exit` status, and writes IR v1 that passes
    `add`/`exc`/`list_mut`. Integer returns are harvested with
    `-var-create` on the `return` expression (netcoredbg `-exec-finish`
    does not emit `function-finished` / return-value). Exceptions
    come from `-break-exception-insert throw *` (`exception-received`)
    plus `exc.handled` when user code continues after the throw.
    `List<int>` is read via `.Count` and index; `int[]` pretty-prints
    as `{int[4]}` with no `.Length`, so elements come from
    `-var-create` `numchild` / `-var-list-children` or `xs[i]`.
    User-level installs (no admin, outside the checkout, PATH not
    modified): official `dotnet-install` LTS SDK **10.0.404** /
    runtime **10.0.15** at
    `C:\Users\reyan\Algoverse-m2-staging\toolchains\dotnet`
    (box: `/workspace/algoverse-toolchains/dotnet`); Samsung
    **netcoredbg 3.2.0-1092** (MIT, 3.2.0-1 / 9744e1f) at
    `...\toolchains\netcoredbg\netcoredbg\netcoredbg.exe`.
    Official laptop (with `ALGOVERSE_TOOLCHAIN_DIR` set): dotnet
    10.0.404 + netcoredbg 3.2.0-1 **verified**, 6/6 tests on
    3.13.11 (12.03s) and 3.11.9 (12.03s). Without that env,
    `doctor` does not claim C# support from a PATH `dotnet`
    host/runtime alone. Box unofficial: same SDK 10.0.404 +
    netcoredbg 3.2.0-1, 6/6 on 3.13.5 (9.10s) and 3.11.18
    (9.26s). Studio still:
    `docs/architecture/m8-evidence/csharp-studio.png` (mid-sort
    bars from `visual.cs`, C# `sortInPlace` visible, caption
    "Write 3 at index 1 (was 4)"; 100 events, 66769-byte PNG,
    13853-byte avtrace). netcoredbg and the .NET SDK are
    external toolchains, not shipped in the wheel.
22. (done) Hardening pass and FINAL REPORT (this slice). Java /
    Rust / C# were re-run: official 6/6 on 3.13.11 and 3.11.9
    with real tracing (backends jdi, gdb-mi, netcoredbg-mi);
    unofficial box 6/6 on 3.13.5 and 3.11.18. Studio stills
    re-inspected (mid-sort bars, language source visible,
    “Write 3 at index 1 (was 4)”; 80 / 100 / 100 events).
    Doctor is honest with and without `ALGOVERSE_TOOLCHAIN_DIR`.
    Putting w64devkit’s gcc ahead of rustup’s gnu linker on PATH
    breaks rustc linking — documented, not a conformance miss
    (6/6 when gdb is found via the toolchain dir alone).
    Official full matrix: 3.13.11 **500 passed, 1 skipped, 6
    xfailed**, 135 subtests, 186.93s; 3.11.9 **466 passed, 35
    skipped, 6 xfailed**, 174.28s (extra skips are 3.12+
    sys.monitoring tests). Box unofficial: the same counts in
    137.45s / 139.67s. `ruff` (E9/F) clean; architecture gate
    clean (2 allowlisted exceptions, unchanged); Studio `tsc`
    clean; `npm test` 52/52; Playwright **32/32** after updating
    the M5 string/map e2e checks to assert the specialised
    panels from 91263ed (they still expected generic-stage /
    outdated captions). Official import gate **10.56–11.86 ms**
    vs 30 ms (PASS). Structure n=200 (55.44 ms / 45.83x) and
    50k paint p95 32.2 ms were **not re-run** this pass; they
    remain the recorded official laptop figures (20× and 60 FPS
    still not met). Wheel clean-install re-verified at 2ea8d63
    outside the checkout, Node stripped from PATH, offline pip:
    `VERIFY OK` for `algoverse-0.2.0-py3-none-any.whl` (341,505
    bytes) and the sdist (337,470 bytes). Line coverage percent
    is unverified (pytest-cov was not part of the official
    suite). Final report: `docs/architecture/FINAL-REPORT.md`.
    Do not retune the recogniser. Do not push or publish.
23. Next: nothing on this branch except an explicit decision
    from Reyansh to push, tag, or publish. The steps before
    publishing are listed in the FINAL REPORT.

## Blockers

None requiring authorization at this point.
