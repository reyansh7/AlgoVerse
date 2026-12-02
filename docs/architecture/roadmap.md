# Roadmap M2-M8: dependency contracts and acceptance criteria

**Status:** Accepted direction (2026-11-29 approval). M0 and M1 are done. M2 is
implemented on `architecture/v1` with evidence in `m2-evidence/` (see its README
for which criteria are met, measured numbers and open gaps). M3+ not started.

**Product modules (ADR-0015):** one product, internal modules with contracts:
Trace (C1/C2), Adapters (Python now; JS/C++/Java later via the adapter
contract), Diagnostics (`diag` records), Core = local hub (C3; Rust deferred,
ADR-0012), Semantics (C4/C5), Motion (C6), Studio, CLI (C8). No module is a
separate service.
Targets marked *(target)* are proposals until measured; baselines come from
`benchmarks/m1-baseline/` (current code, M1 laptop).

## Rules that apply to every milestone

1. **Evidence, not mockups.** A milestone is complete only when its AC are
   demonstrated by real Python execution through the real user workflow, with
   tests that exercise that workflow. Simulated traces may be used for unit
   tests only.
2. **No gate regressions.** No milestone may turn a passing `tests_gate` test
   red. From M3 on, all `transparency`, `honesty` and `security` tests pass.
3. **Report per milestone:** what was implemented; what was tested; results;
   benchmarks; screenshots/recordings of frontend behaviour; limitations;
   regressions/risks; git checkpoint; next milestone.
4. **Approval required** before destructive git actions, any push or public
   publication, irreversible external actions, or material departures from
   the ADRs.

## Dependency contracts (interfaces between layers)

| Contract | Producer | Consumer | Defined in | Frozen at |
|---|---|---|---|---|
| C1 IR v1 line format | Python backend (any language adapter) | hub, file sink, `@algoverse/trace` v1 reader | `ir-v1/` | M2 (1.0), additive after |
| C2 Backend interface (`start/stop/on_event`, capabilities) | `algoverse.tracing.*` backends | event writer | ADR-0001; `backend-interface.md`, `algoverse/tracing/__init__.py` | **frozen at M3** (v1, additive only) |
| C3 Hub HTTP/SSE API (`POST /v1/sessions/{id}/events`, `GET /v1/sessions/{id}/stream` SSE, `GET /v1/sessions`, static Studio) with token + Host/Origin rules | hub | SDK writer, Studio | ADR-0004; OpenAPI-ish doc in M2 | M2 (v1 routes) |
| C4 Replay API (`seek(seq) -> State`, checkpoints) | `@algoverse/trace` replay (Worker) | semantic engine, Studio | M2 doc in `packages/trace` | M4 |
| C5 Semantic op stream (`SemanticOp` in `ir-v1.ts`) | semantic engine (Worker) | animation compiler, Studio | ADR-0005, ADR-0016 (v1 frozen) | M4 |
| C6 Scene/transition model (stable ids, primitives) | animation compiler | renderers | ADR-0006 | M5 |
| C7 Renderer + semantic extension interface (for contributors) | renderer/semantic plugins | Studio | M5 doc | M6 |
| C8 Python public API (`trace`, `Recording`, `run`, `open`, `annotate`, CLI) | SDK | users | `api.md`, ADR-0014 | M7 (0.x until then) |

## M2: Beautiful end-to-end walking skeleton

**Depends on:** C1 (1.0), C3 (v1 routes). **Produces:** first implementations of C1-C5 sufficient for two workloads.

Scope: `algoverse.trace` (decorator + context manager) on the `sys.monitoring`
backend for CPython 3.12+ (settrace path may be a stub that fails open with a
`diag`), IR v1 writer, secure hub with SSE, Studio shell (Vite + React) bundled
from a local build, replay + minimal semantic recognition (array element
swaps/writes/compares only from evidence; graph frontier/visited from container
mutations), animation with stable ids, and seekable playback.

Acceptance criteria (all required):

1. **Real execution:** `python examples/m2/bubble_sort.py` and `python examples/m2/bfs_grid.py`
   (unmodified user-style code; `@trace` is the only Algoverse line) run real
   CPython 3.12+ code. One array algorithm (in-place sort) and one non-array
   algorithm (BFS over a `dict[int, list[int]]` graph) are both covered.
2. **Transparency:** for both programs, traced vs untraced results are identical
   (return value, caller's list mutated in place, graph unchanged, same
   exceptions). All `tests_gate` tests that exercise these shapes pass when
   parametrised with the new `trace` tracer: at minimum `in_place_sort`,
   `returned_object_is_the_argument_object`, `return_preserves_type_and_identity`,
   `element_reads_return_plain_values`, `argument_keeps_its_type`,
   `aliasing_*`, `global_writes_reach_the_module`, `dict_graph_arguments_are_traceable`,
   `non_list_arguments_are_traceable`, `tracer_writes_nothing_to_program_stdout`,
   `internal_tracer_fault_fails_open`, and the two Hypothesis property tests.
3. **Live SSE:** the Studio receives the first event over SSE while the
   program is still running (verified by a test that runs a workload with a
   deliberate in-program pause and asserts the browser rendered step ≥ 1
   before the program returned). Reconnect with `Last-Event-ID` resumes
   without duplicates or loss (test).
4. **Security:** the M2 hub passes all 9 currently failing contract tests in
   `tests_gate/test_security_viewer.py`, ported to the hub (token required,
   Host/Origin enforced, no CORS headers, loopback bind, owned lifecycle,
   per-user isolated storage, single Content-Type), and leaves no process
   running 10 s after an idle timeout configured to 5 s (test).
5. **Semantic ops with provenance:** every displayed operation has `p` and
   evidence `seq` ids; a test asserts that no `compare` is shown without a
   `compare` or `branch` evidence event and that zero producer events carry
   `p: "inferred"`.
6. **Polished, seekable animation:** play, pause, next, previous, scrub, speed
   (0.5x-4x), keyboard shortcuts (Space, ←, →, Home, End), light and dark
   themes, reduced motion. Seeking to any step yields the same scene state as
   linear playback (property test over random seek sequences, both workloads).
7. **Screenshots/recordings:** committed PNGs for both workloads at three
   points (start, middle, end) in light and dark themes, plus one screen
   recording of live playback, all produced by Playwright against the real
   pipeline (not mockups).
8. **Tests:** Python (pytest) + TS (vitest/node:test) + one Playwright E2E per
   workload, all green locally on Windows and in CI on Linux.
9. **Measured, not promised:** import time, hub ready time, time to browser
   launch, time to first rendered step, traced slowdown and trace bytes for
   both workloads, recorded on the M1 laptop with the same method as
   `benchmarks/m1-baseline`. *(Targets: first rendered step ≤ 1 s after
   first event; bubble sort n=200 `detail="structure"` slowdown ≤ 50x.)*

Additional M2 requirements (added 2026-11-29, all evidenced in `m2-evidence/`):
exceptions (IndexError, ZeroDivisionError examples) reach the user unchanged
with an Algoverse diagnostic and an inspectable failed session; a generic
fallback scene for unseen algorithms; semantics independent of identifier
names (renamed-BFS test); the browser is requested during execution through
`webbrowser.open`; the runtime needs no Node/npm/Vite; limits stop recording
(never the program) and `timeout=` is a separate opt-in policy; universal
`diag` schema and adapter contract (ADR-0015).

Out of scope for M2: 3.11 parity, threads/async observation, heaps/trees/DP views, export.

## M3: Universal Python tracing engine

**Depends on:** M2 C1-C3. **Produces:** C2 frozen.

AC: object registry with stable ids (no `id()` aliasing; test with forced
address reuse); mutation reconstruction for list/dict/set/attrs; helpers and
recursion; closures, generators (yield/resume lanes), exceptions
(raise/handled/reraise); settrace backend for 3.11 with the same IR; optional
AST lens passing the full transparency suite; `gap` emission on limits;
**all `tests_gate` transparency, honesty and security tests pass** on CPython
3.11-3.15 x Windows/Linux/macOS in CI; scope xfails updated honestly; overhead
re-measured (*target* bubble n=200 `structure` ≤ 20x on 3.12+; capture
≥ 300k events/s).

## M4: Semantic intelligence

**Depends on:** C4 replay. **Produces:** C5 frozen.

AC: structure recognition (array, string, matrix/table, map, set, linked list,
stack, queue, tree, heap, graph, call tree) and operation recognition (swap,
compare, read/write, push/pop, enqueue/dequeue, insert/delete, link/unlink,
visit, relax, cell update) from evidence only; confidence and evidence on
every op; generic fallback view for unknown programs; a labelled corpus of
≥ 60 programs **written independently of Algoverse** (e.g. from public
textbook-style implementations with varied naming) with measured precision
and recall per op type (*target* precision ≥ 0.95, zero ops with `observed`
provenance that were inferred); architecture gate shows zero algorithm-name
or variable-name branching.

## M5: Universal animation engine

**Depends on:** C5. **Produces:** C6, C7.

AC: scene graph with stable ids; deterministic layouts for array, table,
graph (layered and force-free), tree, heap, stack/queue, linked list, call
stack; all primitives in ADR-0006; forward, reverse and random-seek
equivalence tests over the corpus; checkpointed seek (*target* ≤ 16 ms p95
on a 1M-event trace on the M1 laptop); SVG/Canvas switch with measured
frame rate (*target* 60 fps ≤ 2k marks SVG, ≤ 50k marks Canvas).

## M6: Production Studio

**Depends on:** M5. AC: live execution status, timeline, code sync, state
inspector, explanation line, advanced drawer, fullscreen/focus mode, themes,
responsive layouts (≥ 360 px width), keyboard-only operation, reduced motion;
axe accessibility checks with zero serious/critical violations; Playwright
visual regression baselines (light/dark, desktop/mobile); replay of saved
`.avtrace` and legacy v0.x JSON; HTML export; `player-embed` and `/trace`
retired; bundle size budget (*target* ≤ 300 KB gzip initial).

## M7: Open-source product release (prepare, do not publish)

**Depends on:** M3-M6. AC: wheel contains the built Studio; installs and runs
from a clean venv **outside the source checkout** with no Node; offline
operation (network disabled) works; CLI (`run/open/serve/export/inspect/doctor`);
MkDocs or Next.js docs with examples; CI matrix green; security and
transparency gates blocking; performance regression gates with tolerance
bands; changelog; PyPI name availability re-verified; Trusted Publishing
configured **but no upload without explicit approval**.

## M8: Ecosystem

**Depends on:** C1 stable, C7. Candidates: JS/TS producer, C++/Java retargeted
to IR v1 (ADR-0011), IDE integration, plugins, ML/NN views, video export.
Each enters with its own ADR and AC.

## Required validation (traceability)

| Validation | First milestone | Where |
|---|---|---|
| Traced-vs-untraced differential tests | M1 (exists, failing) -> M2 subset -> M3 all | `sdk/python/tests_gate/test_transparency*.py` |
| Property-based tests | M1 (Hypothesis) | `tests_gate/test_transparency_properties.py`; replay/seek properties in M5 |
| Real-world algorithm corpus (sorting, binary search, BFS, DFS, Dijkstra, DP, recursion, backtracking, custom linked structures, unseen user programs) | M3 (execution), M4 (labels) | `corpus/` (new) |
| Golden trace fixtures (normalised IR) | M2 | `packages/trace/fixtures/v1/` |
| Schema compatibility (v1 minor, v0.x adapter) | M2 | schema tests + `check-schemas` |
| Semantic precision and coverage | M4 | corpus report |
| Deterministic replay | M2 (basic) -> M5 | TS property tests |
| Forward and reverse animation | M2 (basic) -> M5 | TS property tests + Playwright |
| Browser integration | M2 | Playwright E2E |
| Visual regression | M6 | Playwright snapshots |
| Accessibility | M6 (axe), keyboard from M2 | Playwright + axe |
| Local server security | M1 (exists, failing) -> M2 | `tests_gate/test_security_viewer.py` ported to hub |
| Cross-platform | M3 | CI matrix Windows/Linux/macOS x 3.11-3.15 |
| Installed-wheel testing outside the checkout | M7 (smoke from M2) | CI job installs the built wheel in a temp dir |
| Offline usage | M7 (smoke from M2) | test with network disabled |
| Long-running execution, bounded resources | M3 | soak test: 10 min run, memory/disk bounded, `gap` events present |
| Startup and runtime benchmarks | M1 baseline -> every milestone | `benchmarks/m1-baseline/bench_m1.py` successor |
