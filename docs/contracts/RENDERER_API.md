# Contract: Renderer API

**Status:** Authoritative contract · elevates `docs/FRAMES.md` (kept as pointer).
**Evidence:** `src/renderers/StructureStage.tsx`, `src/renderers/*`, replay goldens, e2e specs.

Renderers consume **frames**, never events, algorithms, or languages. They
paint absolute state produced by the canonical reducer.

---

## 1. Input

```ts
state: ExecutionState | null   // derived from a Trace Frame via frameToExecutionState
previous?: ExecutionState      // optional; for diff-based animation only
```

Compatible frame fields: `step`, `line`, `algorithm` (metadata), `variables`,
`structures`, `highlights`, `focus?`, `links`, `operation`, `description`,
`callStack`.

## 2. Hard rules

1. **No algorithm logic.** Never branch on `state.algorithm`, algorithm ids,
   language, or SDK names. Allowed routing discriminant: **structure
   presence** (which keys exist in `structures`) plus producer-provided
   `metadata.presentation` intent.
2. **No language checks.**
3. Prefer `highlights` over hard-coded variable-name conventions.
4. Diff animation may use only `previous` + `current` frames.
5. Structures come from frames explicitly — never inferred from variable names.

## 3. Routing (`StructureStage`)

Routes by structure presence with optional presentation intent:

- Composite layouts when multiple structures exist (e.g. heap+array+output).
- Focus chrome when `focus` is present.
- Renderers implemented today: array, graph, tree, heap, linked-list, stack,
  queue, hashmap, trie, DP-table, output region.
- Adding a renderer = implement component + register by structure key here +
  document any conventions in this file.

## 4. Animation contract

- Animation is a transition between states; it is never a source of truth and
  never mutates semantic state.
- Pipeline per step: `diffStates(prev, curr)` → `planAnimation(diff)` → short
  GSAP tweens sized inside the current step budget (72% of the step interval;
  easing/phase weights from `@algoverse/core` orchestrator presets).
- Generic event semantics only (compare-pulse, write-transition, swap
  identity-preserving movement, focus emphasis…). No per-algorithm animations.
- Stable entity identity: swaps animate as movement of the same bar/node, not
  destroy+recreate.

## 5. Correctness invariant (hard)

> Final visual state == trace-derived state at the target frame.

Must hold under: play, pause, resume, restart, step forward/backward, scrub,
speed changes, interrupted animation, seek jumps (>1 frame snaps instantly),
and `prefers-reduced-motion` (snap via `gsap.set`, no tweens).

Pinned by: replay goldens (deterministic reduce→state→diff→plan),
`store/playerStore.test.ts`, Playwright visual specs.

## 6. Playback clocks

Two clock stacks currently exist (Trace mode vs Learn mode) and are frozen
until the playback-unification phase. New work must use the Trace-mode stack
(`playerStore` + `@algoverse/trace` TracePlayer). Do not extend the legacy
Learn clock.

## 7. Testing expectations for new renderers

- Semantic test over fixture traces (reduce → assert structure/highlights).
- Visual screenshot at a fixed step (secondary evidence).
- Reduced-motion path verified.
