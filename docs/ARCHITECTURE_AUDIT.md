# AlgoVerse — Architecture Audit

**Status:** Audit only. No code changed. Awaiting approval before refactor.
**Scope:** Full repository at commit `7ced33d` (+ uncommitted working tree).
**Method:** Direct source reading of `sdk/python`, `packages/*/src`, `src/`, `cli/src`, `scripts/`, `benchmarks/`, `e2e/`, `.github/workflows/`. Filenames were not trusted.

---

## 0. Headline

The repository is **substantially more mature than a demo**, and the architecture it
already has is *mostly the one the directive asks for*. `docs/MASTER_SPEC.md`,
`docs/contracts/TRACE_SPEC.md`, and `docs/MIGRATION.md` already state the
trace-first doctrine, and large parts of it are genuinely implemented and tested.

The critical finding is that **the architectural violation is not where one would
expect it**. The player and renderers are clean. The violation lives *upstream*, in
the Python producer:

> `sdk/python/algoverse/story/profiles.py` (2,576 lines) guesses the algorithm from
> the **function name** via `resolve_profile()` and then **rewrites the event
> stream** through a per-algorithm transform before the trace is ever written to
> disk. This is the forbidden "guess algorithm → choose hardcoded path" pattern. It
> has simply been moved *behind* the Trace boundary, where the player's
> algorithm-agnosticism cannot protect against it.

Everything else in this audit is secondary to that.

---

## 1. Current architecture

Three producer pipelines and two player implementations, converging on one
reducer.

```
PRODUCERS                              INTERCHANGE            CONSUMERS

sdk/python  @visualize                 ┌──────────────┐       packages/trace
  sys.settrace + TraceArray proxy      │              │         reduceTrace
  → story rewrite (ALGO-SPECIFIC)  ────┤ TraceDocument├────►    → Frame[]
                                       │   JSON       │         TracePlayer
sdk/cpp, sdk/java  manual emitters ────┤              │            │
                                       └──────────────┘            ├─► src/  Next.js /trace
src/problems  ~196 Learn solutions                                 │     frameToExecutionState
  → ExecutionEvent[] (17 frozen types)                             │     → StructureStage
  → learnEventsToTrace ────────────────────────┘                   │
  → (fallback) eventsToStates ──────► ExecutionState[]             └─► packages/player-embed
                                             │                           vanilla DOM player
src/core/execution/adapters  13 legacy ──────►┘                          (bundled into wheel)
  → ExecutionState[] directly
```

**Package map** (npm workspaces `packages/*` + `cli`, all at `0.2.0`):

| Package | Reality |
|---|---|
| `@algoverse/trace` | The real asset. Schema, validator, reducer, headless player, TS recorder. Zero deps. |
| `@algoverse/core` | Types, themes, `diffStates`, `planAnimation`, scheduler math, error hierarchy, plugin registry (registry is unused). |
| `@algoverse/scene` | `SceneGraph` + `TimelineSpec`, `timelineFromPlan`. Built and tested but **not consumed by the web player** — the React renderers run GSAP directly. |
| `@algoverse/react` | **Empty.** `src/index.ts` re-exports three types from `@algoverse/scene`. No components. |
| `@algoverse/player-embed` | Vanilla DOM player (~1,225 lines) that imports the canonical `reduceTrace`. Bundled into the Python wheel. |
| `@algoverse/cli` | Single command: `run`. Python only. |

---

## 2. Current execution pipeline

`cli/src/run.ts` `main()` (lines 165–214):

1. `parseArgs` — accepts only `run`; `--out`, `--port`, `--no-open`.
2. `runPython()` (lines 108–137) — prepends `sdk/python` to `PYTHONPATH`, sets
   `ALGOVERSE_TRACE_OUT`, then `spawn("python" | "python3", [script])`.
3. `findNewestTrace()` (lines 139–154) — fallback discovery of `*.trace.json`.
4. `parseTrace()` from `@algoverse/trace` — validate.
5. `openTracePlayer()` (`cli/src/serve.ts` lines 44–74) — copy JSON into
   `public/traces/`, open `http://localhost:3000/trace?src=…`.

**The frontend never executes user code.** There is no `src/app/api/` directory.
Learn runs curated `ReferenceSolution.execute()`; the Monaco buffer is display-only
(`src/components/learn/LearnWorkspace.tsx:238` — "Animate always runs the curated
reference engine — never your buffer").

**Execution outcomes are not modeled.** There is no discrimination between success,
syntax error, runtime error, timeout, or cancellation. A Python exception inside
`@visualize` skips the save entirely (`test_visualize.py`), so the partial trace is
lost — the opposite of the "Execution stopped here" requirement.

---

## 3. Current instrumentation system

`sdk/python/algoverse/instrument/session.py` — `InstrumentationSession`.

Mechanism is `sys.settrace` (line 211), scoped to the decorated function's own code
object plus nested `def`/`lambda` code objects collected by `_nested_code_objects`:

```python
self._allowed_codes = _nested_code_objects(self._target_code)
self._prev_trace = sys.gettrace()
sys.settrace(self._on_trace)
```

`_on_trace` (lines 249–297) handles exactly four CPython events:

| CPython event | Emitted |
|---|---|
| `call` | `Trace.call(co_name, args, line)` |
| `line` | `Trace.line(lineno)` + variable diff assigns (suppressed when `compact=True`) |
| `return` | variable diffs + `Trace.return_()` |
| `exception` | **nothing** — passed through silently |

Variable capture is `_snapshot_locals` (lines 118–128): iterate `frame.f_locals`,
skip dunders and structure proxies, keep only JSON-ish values, `copy.deepcopy`.
Change detection is structural equality against the previous snapshot.

### The inference problem in `TraceArray`

`sdk/python/algoverse/instrument/structures/array.py` does not record what
happened; it **guesses what it meant**:

- `_record_read` (lines 193–219): two reads at distinct indices within one source
  line become a `compare` event. The comment is candid —
  *"Paired distinct index reads → best-effort compare (bubble/selection/quick/heap)."*
- `_complete_or_pend_write` (lines 237–257): two writes that happen to exchange
  values become a `swap` event instead of two writes.
- The `line` setter (lines 157–181) emits a `"searching"` highlight for an orphan
  single-index read, described in the docstring as a "probe".

These heuristics are tuned for sorting. A program that reads two array slots for an
unrelated reason gets a fabricated `compare`. This violates invariant 6 of
`MASTER_SPEC.md` ("Never invent a transition").

### What is not instrumented at all

Branches, loop entry/iteration/exit, `break`/`continue`, expression evaluation,
scope enter/exit, property/index reads as distinct events, object creation,
aliasing. Nine of the directive's event families have no producer.

---

## 4. Current Trace schema

`packages/trace/src/schema.ts` and `events.ts`. Two wire versions, `"0.1"` and
`"0.2"`; validator accepts both (`TRACE_VERSIONS`).

```ts
interface TraceDocument {
  version: TraceVersion; language: string; algorithm: string;
  source?: TraceSource; runtime?: TraceRuntime;
  metadata: TraceMetadata;   // requires metadata.initial
  events: TraceEvent[];
}
```

**13 event types** (`TRACE_EVENT_TYPES`, events.ts:215–229):
`assign write compare swap call return line highlight node edge link focus struct`.

Every event carries `{ type, timestamp, data, line?, description?, source? }`.

Bootstrap: `metadata.initial` with at least one of
`array list stack queue map tree heap graph trie table output`.

Validation: `validateTrace` (`serializer.ts:172–249`) checks the envelope and
per-type required `data` fields. JSON Schemas live in `packages/trace/schema/` and
are **hand-written**; `scripts/check-schemas.mjs` enforces schema↔validator parity
over every fixture in the repo. This is a genuinely good guard.

### Gaps against the directive's requirements

| Required | Present |
|---|---|
| `event_id` | ✗ — no stable identity |
| `parent_event` / execution hierarchy | ✗ — flat list only |
| `scope_id` / `frame_id` | ✗ — `data.frame` is a **function name string**, not a frame id; recursion is ambiguous |
| `step` distinct from clock | ✗ — `timestamp` doubles as both |
| `references` / object identity | ✗ — everything is a deep-copied JSON value |
| source column / span | Type exists (`TraceSourceSpan`); **never validated, never emitted** |
| control-flow events | ✗ |
| error events | ✗ |
| checkpoints | ✗ |

`timestamp` monotonicity is documented in `TRACE_SPEC.md` §4 but **not enforced** by
`assertEvent`.

---

## 5. Current variable / state model

Python side: variables are deep-copied JSON snapshots. There is no `id()`-based
identity, no object graph, no aliasing. Two variables referencing the same list
appear as two independent values. This is the single largest modeling gap for the
"reconstruct program state" goal.

TypeScript side: `reduceTrace` (`packages/trace/src/reduce.ts:509–536`) produces
**one absolute `Frame` snapshot per event** via `cloneFrame`:

```ts
for (let i = 0; i < doc.events.length; i++) {
  const event = doc.events[i]!;
  applyTraceEvent(frame, event);
  frames.push(cloneFrame(frame, i, doc.algorithm));
  …
}
```

No deltas. No checkpoints. Memory is O(N × S).

### Semantic inference leaking into the "pure" reducer

`applyTraceEvent` is described as algorithm-agnostic (reduce.ts:3) and is free of
algorithm *names*, but it still invents semantics:

- `write` and `swap` mutate **both** `structures.array` and `structures.heap`
  (lines 224, 276) — "so dual views stay synchronized." That is an assumption about
  what the producer meant.
- `return` with an array value populates `structures.output` (lines 314–318).
- `return` sets `variables.result` (line 312) — a Python return convention.
- `compare` writes `variables.__compare`; `call`/`return` write
  `variables.__callStack` — dunder channels smuggled through the variables map.
- `j === -1` is an undocumented sentinel for scalar compare (line 244).

These are small individually and collectively define a hidden second contract.

---

## 6. Current player architecture

Two UI players, **one reducer** — verified:

- `packages/trace/src/player.ts` — `TracePlayer.load()` calls `reduceTrace` (line
  17); `seek` clamps; `next`/`previous` index into the precomputed array. Backward
  seek is O(1) index lookup, not re-reduction.
- `src/` Next.js `/trace` — `src/store/playerStore.ts` wraps `TracePlayer`; frames
  reach React via `frameToExecutionState`.
- `packages/player-embed/src/player.js:1120–1131` — `loadDoc()` calls the same
  imported `reduceTrace`. **Not a duplicate reducer.**

Playback clock: `src/hooks/useRafPlaybackClock.ts` (shared rAF accumulator) with
`useTracePlaybackClock` deriving per-step delay from the animation plan and awaiting
GSAP drain before advancing.

The only stray reducer is `packages/trace/conformance/check.mjs:18–31`, a
throwaway array-only reducer used by one conformance script.

---

## 7. Current renderer architecture

`src/renderers/StructureStage.tsx` routes on **structure presence plus optional
`metadata.presentation`** (lines 179–235 primary switch, 274–404 presence
fallback chain). `src/core/trace/presentation.ts:59–76` defines the default
priority order.

I grepped `src/renderers/` for `bubble`, `dijkstra`, `bfs`, `dfs`, `binarySearch`,
`algorithm ===`, `algorithmId`. **The only matches are comments forbidding the
practice.** Twelve renderers exist (array, graph, tree, heap, hashmap, queue, stack,
trie, dp-table, linked-list, output, primitives).

**This layer already satisfies the directive.** The permanent test "can I add a new
algorithm without touching the visualizer?" passes here today.

Animation: `diffStates` (`packages/core/src/animation/diff.ts:129–185`) →
`planAnimation` (`orchestrator.ts`) → GSAP in renderers. Both pure functions, no
randomness, no LLM. `src/core/trace/golden-replay.test.ts` snapshots the whole
`reduce → frameToExecutionState → planAnimation` chain across 7 fixtures. Animation
does not write back to stores; `ArrayRenderer`'s local `idState` is presentation-only.

Explanations: `src/engine/explain/explainStep.ts` switches on **event type**, not
algorithm, and prefers authored `event.description` with a `confidence:
"authored" | "derived"` marker. Well designed.

---

## 8. Current SDK / API architecture

Python public surface (`algoverse/__init__.py`): `Trace`, `TraceError`,
`InstrumentationSession`, `TraceArray`, `TraceStructure`, `VisualizedFunction`,
`visualize`, `apply_story`, `validate_story`.

`@visualize` (`instrument/visualize.py`, 442 lines) does 13 things in one function
including argument binding, structure selection, tracing, story rewriting, file
writing, browser launching, and thin-trace warning. It is the product, and it is
overloaded.

Nine structure plugins (`stack queue map tree heap graph list table trie`) use an
**explicit** API (`push`, `enqueue`, `visit`, `insert`) — these are honest and are
the model the rest of the SDK should follow. Only `TraceArray` infers.

`__version__ = "0.1.0"` in `__init__.py` disagrees with `0.2.0` in `pyproject.toml`.

C++ (`sdk/cpp/include/algoverse/trace.hpp`) covers ~8 of 13 event types; Java
(`sdk/java/.../Trace.java`) ~7. Both are manual emitters with wrapper types, not
tracers.

---

## 9. Current CLI architecture

One command. Python-hardcoded (`runPython`, `.py` default output naming, help
text). No `inspect`, `verify`, `play`, or `trace` command despite the CLI contract
doc. `--port` defaults to 3000 and the CLI expects a **separately running**
`npm run dev`; if it is down the user gets a tip, not a server. The Python SDK's own
viewer (`algoverse/viewer/service.py`, port 3210) is a second, unrelated serving
path — two ways to view a trace with no shared story.

---

## 10. Current testing architecture

37 unit tests in `packages/trace` (reduce per-event-type, parse/serialize
round-trip, player navigation). 13 test files under `src/`. 7 in
`packages/scene`/`core`. 12 Python test modules. 1 Playwright spec with 9 structure
screenshots plus a semantic sorted-output assertion.

Notable strengths:
- `scripts/check-schemas.mjs` — schema ↔ validator parity across every fixture.
- `scripts/check-crosslang.mjs` — runs Python/C++/Java producers, compares
  **reduced semantics** (final sorted array), explicitly not bytes.
- `src/core/events/vocabulary.freeze.test.ts` — compile-time freeze of the legacy
  Learn vocabulary so it cannot grow.
- `src/core/trace/golden-replay.test.ts` — determinism goldens.

Gaps: no replay/seek property tests, no checkpoint tests (nothing to test), no
trace-size regression gate, no security tests, no fuzz/property testing of the
validator, no backward-compatibility corpus of old traces. E2E is
`continue-on-error: true` in CI (`.github/workflows/ci.yml`), so screenshots cannot
fail the build.

---

## 11. Existing strengths — preserve these

1. **One canonical reducer**, provably shared by both players.
2. **Renderers route by structure, never by algorithm** — verified by grep.
3. **Schema/validator parity harness** — rare and valuable.
4. **Cross-language semantic conformance** — the right assertion (semantics, not
   bytes).
5. **Real measured benchmarks** with committed baselines, not guesses.
6. **Frozen legacy vocabulary** enforced by the type checker.
7. **Nine explicit structure plugins** that emit honest events.
8. **Authored-vs-derived explanation confidence** — intellectually honest.
9. **`metadata.initial`-only bootstrap** — name-based seeding was already removed
   (MIGRATION Phase 1, done).
10. **Written contracts that match reality** for the consumer half of the system.

---

## 12. Architectural problems

Ordered by severity.

**P1 — Algorithm identity drives trace content.**
`story/profiles.py:2596` `resolve_profile()` substring-matches the algorithm name
(defaulting to the decorated function's `__name__`) against 27 hardcoded algorithm
families, then `PROFILES` dispatches to `transform_bubble`, `transform_dijkstra`,
`transform_heap`, etc., which rewrite, drop, reorder, and re-describe events.
`story="auto"` is the **default** in `@visualize`. Renaming `bubble_sort` to
`sort_it` changes the emitted trace. This is the core-principle violation.

*Measured* (`npm run bench:story`, input `[5,1,4,2,8,0,3]`):

| algorithm | events off → on | narration off → on | profile |
|---|---|---|---|
| bubble_sort | 35 → **42** | 0% → 100% | bubble |
| selection_sort | 30 → **33** | 0% → 100% | selection |
| insertion_sort | 62 → **70** | 61% → 100% | insertion |
| quick_sort | 74 → **68** | 35% → 100% | quick |
| heap_sort | 91 → **17** | 0% → 100% | heap |
| merge_sort | 62 → **53** | 11% → 100% | merge |

Two facts stand out. `heap_sort` **discards 74 of 91 events (81%)** — the player
is shown 17 of the 91 things that actually happened. `bubble_sort` **adds 7 events
that never occurred**. The layer edits the execution record in both directions, so
it violates invariant 6 ("Visualized execution == actual execution") outright, not
merely in spirit.

It also supplies 100% narration coverage against a 20% baseline. That is the debt
the replacement has to repay, and it is why control-flow events must land before
the layer is removed (§20 step 3 / the reframe below).

**P2 — The array producer invents semantics.** `TraceArray` heuristics (§3).

**P3 — No safety model whatsoever.** No timeout, no memory cap, no recursion guard,
no restricted builtins, no process isolation. `cli/src/run.ts` spawns the user's
file with the full interpreter. Nothing here can be exposed as a service.

**P4 — Trace IR is a visualization event log, not an execution IR.** Missing event
ids, parent links, frame ids, scopes, references, control flow, and errors (§4).
`data.frame` as a name string makes recursion unrepresentable.

**P5 — Full snapshot per event.** O(N × S) memory with no checkpoints. Measured:
100k events → 439 ms reduce, ~90 MB heap, 20.6 MB file (`benchmarks/BASELINE.md`).
Educational programs will exceed this trivially once control-flow events exist.

**P6 — Three dialects.** Trace + 17-type Learn + 13 snapshot adapters.
`MIGRATION.md` is at Phase 4 of 6.

**P7 — No language adapter abstraction.** The CLI hardcodes Python. Adding a
language means editing `runPython`.

**P8 — Inference inside the reducer.** array↔heap sync, `return`→`output`,
`variables.result`, `__compare`/`__callStack`, `j === -1` (§5).

**P9 — `@algoverse/scene` and `@algoverse/react` are built, versioned, published
and unused.** Abstraction without a consumer.

---

## 13. Technical debt

- Root clutter: `test_algo.py`, `test_debug.py`, `test_find_max*.py`,
  `verify_frames.{py,mjs}`, `find_max*.trace.json`, `REPORT.md` — ad-hoc scripts
  outside any test runner, plus `test-results/` and build artifacts in the tree.
- `sdk/java/out/*.class`, `sdk/cpp/examples/bubble.exe` were committed (now deleted
  in the working tree, per `git status`).
- Version skew: Python `__version__` `0.1.0` vs wheel `0.2.0`.
- Embed bundle duplicated into `sdk/python/algoverse/viewer/dist/` and guarded by a
  SHA drift check (`scripts/check-embed-drift.mjs`) — a workaround for vendoring.
- `packages/trace/conformance/check.mjs` contains a second mini-reducer.
- `src/engine/events/*` are pure re-export shims over `src/core/events/*`.
- E2E `continue-on-error: true`.
- `TraceSourceSpan` is typed but neither emitted nor validated.

---

## 14. Must be preserved

`packages/trace/src/{schema,events,serializer,reduce,player}.ts` semantics for
existing documents; the `metadata.initial`-only bootstrap; all 13 event types;
`StructureStage` routing; the 12 renderers; `frameToExecutionState`; the ~196 Learn
problems and their frozen vocabulary; the nine explicit Python structure plugins;
`Trace` manual API; `algoverse run`; all four conformance/schema harnesses; the
golden replay fixtures; `benchmarks/BASELINE.md` as the comparison point.

---

## 15. Should be refactored

| Target | Why | Direction |
|---|---|---|
| `story/profiles.py` (2,576 lines) | P1 | Invert: producers emit explicit semantic events; narration becomes a **consumer-side, event-type-driven** renderer. Keep the authored-description channel; delete the name-based dispatch. |
| `TraceArray` inference | P2 | Emit what happened (`index_read`, `index_write`). Let `swap`/`compare` be *explicit* SDK calls. Keep inference only behind an opt-in flag, clearly marked low-confidence. |
| `applyTraceEvent` leaks | P8 | Move array↔heap sync and `return`→`output` into an explicit producer declaration (`metadata.views`) rather than reducer assumption. |
| `visualize.py` (442 lines) | Overloaded | Split: bind → instrument → execute → collect → persist → serve. |
| `cli/src/run.ts` `runPython` | P7 | Extract a `LanguageAdapter` interface; Python becomes the first implementation. |
| `packages/react`, `packages/scene` | P9 | Either wire `@algoverse/scene` into the renderers or stop publishing it. Do not keep empty packages. |

---

## 16. What is missing

1. Execution safety: timeouts, memory caps, recursion limits, isolation.
2. Execution outcome model + partial-trace-on-error preservation.
3. Control-flow, scope, and object/reference events in the IR.
4. Stable event ids and a parent/child execution hierarchy.
5. Checkpoints + delta replay.
6. A `LanguageAdapter` interface.
7. A parser layer (no Tree-sitter or `ast`-based analysis anywhere).
8. `inspect` / `verify` / `play` CLI commands.
9. Source columns/spans actually produced and validated.
10. Structure *inference* from runtime shape (today structures come only from
    explicit plugin choice or `metadata.initial`).
11. A back-compat corpus and replay property tests.

---

## 17. Proposed target architecture

Keep the existing consumer stack. Rebuild the producer stack behind a stable
adapter boundary.

```
              user source
                   │
        ┌──────────▼──────────┐
        │  LanguageAdapter    │   parse · validate · instrument · execute
        │  (python first)     │   collectTrace · mapSource · encodeValue
        └──────────┬──────────┘
                   │  runs inside a POLICY (cpu/mem/wall/syscall)
        ┌──────────▼──────────┐
        │  TraceCollector     │   event ids, parent links, frames, scopes
        └──────────┬──────────┘
                   ▼
            TraceDocument v0.3        ← the only public contract
          (envelope + events + checkpoints + outcome)
                   │
        ┌──────────▼──────────┐
        │  @algoverse/trace   │   validate → reduce → Frame
        │  checkpoint-aware   │   seek(step) without materializing N frames
        └──────────┬──────────┘
                   ▼
          frameToExecutionState  (unchanged)
                   ▼
          StructureStage → renderers → diff → plan → GSAP   (unchanged)
```

The consumer half of this diagram **already exists and works**. The proposal is
almost entirely about the producer half and the IR.

---

## 18. Proposed Trace IR (v0.3, additive)

v0.2 documents must keep loading. All additions are optional fields plus new event
types that consumers may ignore.

**Envelope additions**

```jsonc
{
  "version": "0.3",
  "outcome": { "status": "success|syntax_error|runtime_error|timeout|memory_limit|cancelled",
               "error": { "kind", "message", "atEvent" } },
  "checkpoints": [ { "atEvent": 0,    "state": { … } },
                   { "atEvent": 2000, "state": { … } } ],
  "events": [ … ]
}
```

**Event envelope additions** (all optional, all ignorable)

| Field | Purpose |
|---|---|
| `id` | stable event identity |
| `parent` | execution hierarchy (`main → call → loop → iteration → compare`) |
| `frameId` | real frame identity — fixes recursion, unlike today's `data.frame` name |
| `scopeId` | scope identity |
| `source` | span, **validated** this time |

Retain `timestamp` as the emitter clock; introduce `step` as the ordinal index so
the two stop being conflated.

**New event families** (names are universal primitives, never algorithm concepts):

- control flow: `branch`, `loop_enter`, `loop_iteration`, `loop_exit`, `break`,
  `continue`
- scope: `scope_enter`, `scope_exit`
- data: `object_create`, `object_mutate`, `index_read`, `index_write`,
  `property_read`, `property_write`
- errors: `error` with the outcome kinds above

**Value/reference model** — the one genuinely new primitive:

```jsonc
{ "kind": "ref", "id": "obj:7" }        // aliasing becomes representable
{ "kind": "prim", "value": 42 }
```

with an object table in checkpoints. This is what unlocks linked lists, trees, and
graphs being *observed* rather than declared.

**Compatibility rule:** a v0.2 reader encountering v0.3 must be able to ignore
unknown event types and still produce a coherent frame sequence. That must be a
test, not a promise.

---

## 19. Proposed package boundaries

Minimal change. Do not create the seven packages the directive sketches.

| Package | Change |
|---|---|
| `@algoverse/trace` | Add checkpoints + v0.3 types. Stays dependency-free. |
| `@algoverse/core` | Unchanged. |
| `@algoverse/scene` | **Decide:** wire in or stop publishing. |
| `@algoverse/react` | **Delete or fill.** Empty published packages are a liability. |
| `@algoverse/player-embed` | Unchanged. |
| `@algoverse/cli` | Gains `inspect`/`verify`; gains adapter dispatch. |
| `sdk/python` | Split `algoverse.instrument` into `adapter/` (parse, instrument, execute, sandbox) and `emit/` (recorder, structures). Story layer demoted. |

No new npm packages in Phase 0–2.

---

## 20. Proposed migration plan

Sequenced so that nothing user-visible breaks and each step is independently
revertible.

| Step | Work | Risk |
|---|---|---|
| **0** | Freeze + measure. Golden-corpus every current trace; add a "no algorithm-name branching" CI grep as a permanent test. | none |
| **1** | Neutralize P1. Make `story="off"` the default; keep profiles opt-in and quarantined; prove the six sorts still visualize acceptably from raw events. | medium — narration quality drops; that is the point, it exposes the real gap |
| **2** | Close the gap honestly. Add explicit SDK semantic emit (`algoverse.emit("swap", …)`) and make `TraceArray` emit `index_read`/`index_write` by default, with inference opt-in. | medium |
| **3** | IR v0.3 additive: `id`, `parent`, `frameId`, `scopeId`, `outcome`, validated `source`. Reducer ignores unknown types. | low |
| **4** | Safety: timeout + memory + recursion caps + subprocess isolation in the adapter. Partial trace preserved on error. | low |
| **5** | Checkpoints + `seek()` that reconstructs rather than materializes. Benchmark against `BASELINE.md`. | medium |
| **6** | Control-flow + scope + reference events; structure inference from observed references. | high — do last |
| **7** | `LanguageAdapter` extraction; CLI dispatch; C++/Java conform. | medium |
| **8** | Resume `MIGRATION.md` Phases 4–6 (retire the Learn dialect). | ongoing |

---

## 21. Risks

- **Removing the story layer will visibly degrade narration.** The six-sort demos
  are the current showcase. Mitigation: treat narration quality as a *measurable
  regression* and close it with generic event-type narration plus explicit
  semantic emit — not by keeping name-based dispatch.
- **v0.3 fragmenting the ecosystem.** Mitigation: additive-only, plus a
  back-compat corpus test that every v0.1/v0.2 fixture still reduces identically.
- **Control-flow events exploding trace size.** A single 1000-iteration loop
  currently emits ~0 events and would emit ~4000. This is exactly why checkpoints
  (step 5) must land *before* control flow (step 6).
- **Learn migration stalling.** 196 problems is a long tail; it is already
  explicitly scoped as opportunistic in `MIGRATION.md`.
- **Scope creep.** The directive describes a multi-year system. Steps 0–2 are the
  only ones that address the stated core principle; everything after is capability.

---

## 22. Security considerations

Current posture: **none**. `sys.settrace` provides zero isolation; the tracer runs
in-process with the user's code and the user's code can call `sys.settrace(None)` to
disable it. The CLI spawns the interpreter with inherited environment and cwd.
`algoverse/viewer/service.py` binds `127.0.0.1` with a 2 MB body cap and 50k event
cap — the only limits in the entire system.

Minimum bar before any hosted execution:
subprocess isolation, `RLIMIT_CPU` / `RLIMIT_AS`, wall-clock kill, no network, no
subprocess spawn, read-only filesystem view, and an explicit statement that
`@visualize` in-process is a **trusted-code developer tool**, not a sandbox.

For the browser, Pyodide/WASM is the realistic path and is worth prototyping before
committing to server-side execution.

---

## 23. Performance considerations

From `benchmarks/BASELINE.md` (measured, committed):

| Events | Python gen+write | TS parse | TS reduce | Heap | File |
|---|---|---|---|---|---|
| 1,000 | 5.0 ms | 0.83 ms | 1.7 ms | — | 0.20 MB |
| 10,000 | 37.6 ms | 9.2 ms | 9.1 ms | — | 2.05 MB |
| 100,000 | 510 ms | 341 ms | 439 ms | ~90 MB | 20.6 MB |

Seek-only is 4.9 ms at 100k — excellent, because frames are precomputed. The cost is
paid in memory and in `reduce`.

The ceiling is ~20k–30k events for a comfortable browser experience. Since control
flow instrumentation multiplies event counts by roughly 10–50×, **checkpointing is a
prerequisite for the IR expansion, not an optimization to do afterwards.**
Targets should be set after re-benchmarking with control-flow events present, per
the directive's instruction not to invent targets.

---

## 23a. Phase B outcome — design revisions

Working through the v0.3 design produced three results that supersede parts of
§18 and §20 above. They are recorded here rather than edited in silently.

**The story layer compensates for missing control-flow instrumentation.** What
`transform_bubble` contributes over generic narration is *phase structure*
("pass 3, elements 5..7 locked"). Generic per-event narration cannot say that
because the trace contains no loops. Given `loop_enter` / `loop_iteration` /
`loop_exit`, the same narration becomes derivable for any program without knowing
the algorithm. Control flow is therefore the honest replacement for story phases,
and must land **before** the story layer is deleted — not last.

**Execution hierarchy does not need storing.** §18 proposed `id` + `parent` on
every event. If `call`/`return`, `scope_enter`/`scope_exit`, and
`loop_enter`/`loop_exit` are properly paired, the tree is fully derivable by
replay (maintain a stack of open nodes; attach each event to the top). The same
derivation yields `frameId` — the currently-open `call` node *is* the frame, which
disambiguates recursion without a field. Saves ~2 MB per 100k events, avoids
id-generation determinism problems, and makes truncated traces read correctly
(unclosed nodes are accurate, not corrupt). Checkpoints must carry the open-node
stack so hierarchy queries stay O(1) from the nearest checkpoint.

**Checkpoints are a reducer concern, not an IR concern.** §18 put `checkpoints` in
the envelope. Unnecessary: retaining every *k*-th frame inside `packages/trace` and
replaying forward from the nearest one drops memory from O(N·S) to O(N/k·S) with
no format change at all. It needs a lazy accessor beside `reduceTrace` (which stays
for compatibility) plus mechanical updates where `TraceWorkspace.tsx` indexes
`frames[]` directly. Producer-side checkpoints only matter for streaming.

Net effect: the v0.3 IR change reduces to **new event types, an `outcome` block,
validated `source` spans, and a version bump** — no new per-event envelope fields.

Decisions taken: object/heap model lands *after* control flow and checkpoints,
behind `detail: "references"`. Python moves to AST instrumentation keeping the
`>=3.9` floor (`sys.monitoring` needs 3.12+), with `sys.settrace` retained as the
low-detail fallback. Python uses stdlib `ast`; Tree-sitter is deferred until a
second language or incremental editor parsing needs it.

---

## 24. Phase 0 — implemented

Status: **done**. No runtime behavior changed; every item is a guard or a
measurement. Verified green: `test:architecture`, `test:trace` (54),
`test:scene` (7), `test:schemas` (20/20), `test:corpus` (19/19).

| # | Item | Landed as |
|---|---|---|
| 1 | Permanent architecture gate | `scripts/check-no-algorithm-branching.mjs` → `npm run test:architecture`, wired as a fail-fast CI step. Scans 11 consumer layers / 66 files for ~35 algorithm tokens and for comparing `algorithm`/`algorithmId` against a literal. Comments are stripped so prose forbidding the practice does not self-trip. Two reviewed exceptions carry reasons and removal paths. Verified non-vacuous against an injected violation. |
| 2 | Back-compat corpus | `scripts/check-trace-corpus.mjs` → `npm run test:corpus`. Pins full reduced frames for 19 committed fixtures so a regression shows as a readable `git diff`, not a hash change. Orphaned records fail rather than silently shrinking coverage. Verified by removing the array↔heap sync: reported `frames[2].structures.heap[0] was 4 now 1`. |
| 3 | Reducer inference pins | `packages/trace/src/pinned-inference.test.ts` — nine tests naming each leak (dual-vector sync, `return`→`output`, `variables.result`, `__compare`, `__callStack`, `j === -1`) with the explicit mechanism that should replace it. |
| 4 | Story baseline | `scripts/story_baseline.py` → `npm run bench:story`, results in `benchmarks/results/story-baseline.json`. Produced the §12 P1 table. |
| 5 | `event.source` validation | `assertSourceSpan` in `packages/trace/src/serializer.ts` + `packages/trace/src/source-span.test.ts` (8 tests) + `SourceSpan` `$def` in `schema/trace-v0.2.json`, keeping schema↔validator parity. Prerequisite for AST-based column mapping. |
| 6 | Hygiene | `test-results/`, `playwright-report/`, `blob-report/` gitignored. Python `__version__` corrected `0.1.0` → `0.2.0` to match the wheel. Untracked root scratch files left alone — they are local working files, not committed clutter. |
| 7 | CI | Architecture gate runs before the build (fails in seconds); corpus runs as a named step. |

Deliberately **not** done: making E2E blocking. The committed snapshots are
Windows-generated (`*-chromium-win32.png`) and CI is Linux, so Playwright has no
baseline and would always fail. `continue-on-error` is correct until Linux
baselines exist; the reason is now documented inline in `ci.yml` so it does not
read as an oversight.

Opportunity surfaced: `public/traces/qa/*` holds the richest traces in the repo
(heap 55 events, bfs 53, quick 51, merge 48) but is gitignored as generated output,
so it is excluded from the corpus. Promoting those to tracked fixtures would
deepen regression coverage considerably.

---

## 25. Original Phase 0 plan (superseded by §24)

Every item is additive, testable, and revertible.

1. **Permanent architecture test.** `scripts/check-no-algorithm-branching.mjs`:
   fail CI if `src/renderers/**`, `packages/trace/src/**`,
   `packages/player-embed/src/**` contain any of ~30 algorithm-name tokens outside
   comments and test fixtures. Wire into `npm test`. *This encodes the permanent
   question "can I add a new algorithm without touching the visualizer?" as a
   build-breaking check.*
2. **Back-compat corpus.** Snapshot `reduceTrace` output for every existing
   `.trace.json` into `packages/trace/conformance/corpus/`. Any future IR change
   that alters an existing trace's reduction fails loudly.
3. **Story audit harness.** Run all six sorts with `story="off"` and record the
   resulting event streams + narration coverage as a baseline. This quantifies
   exactly what the story layer is providing before it is removed — no guessing.
4. **Reducer leak inventory test.** Explicit tests pinning today's array↔heap sync,
   `return`→`output`, and `variables.result` behavior, marked as
   `// PINNED BEHAVIOR — scheduled for removal in v0.3`. Cannot be changed
   accidentally.
5. **Enforce `timestamp` monotonicity** in `assertEvent`, behind a warning first,
   then an error. Already documented in `TRACE_SPEC.md` §4; just unenforced.
6. **Validate `event.source` spans.** The type exists; make the validator check it
   so producers can start emitting columns.
7. **Repository hygiene.** Move `test_*.py` / `verify_frames.*` / `find_max*.json`
   from the root into `examples/scratch/` or delete; gitignore `test-results/`;
   reconcile `__version__`.
8. **Make E2E blocking** (remove `continue-on-error`) or explicitly document why it
   is advisory.

Phase 0 changes **no runtime behavior**. Its purpose is to make every subsequent
phase safe by making regressions impossible to miss.

---

## Answer to the permanent architecture test

> *"Can I add a completely new algorithm without touching the visualizer?"*

**Player / renderers / reducer: yes, today.** Verified by grep and by structure-presence routing.

**Python SDK: no.** Good narration requires a new entry in `resolve_profile()` and a
new `transform_*` in `PROFILES`. Unknown algorithms fall back to `"generic"` and
work, but visibly worse — which means the incentive gradient currently pushes
contributors toward adding algorithm-specific code.

Closing that second half is the substance of this proposal.
