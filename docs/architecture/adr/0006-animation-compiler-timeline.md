# ADR-0006: Deterministic, seekable animation compiler and timeline

**Status:** Accepted (approved 2026-11-29). Not implemented.

## Context

Today `packages/trace/src/reduce.ts:696-717` clones a full frame per event
(`cloneFrame` at line 717) and `TracePlayer.frames` materialises all of them
on first access (`packages/trace/src/player.ts:43`); the embedded player
animates with ad hoc CSS timers (`packages/player-embed/src/player.js`), and
the Next.js renderers use GSAP timelines. None of these can seek exactly or
play backwards from an arbitrary point, and long traces exhaust memory
(audit R28).

## Decision

1. Pipeline: semantic ops -> **scene state per step** (pure function,
   checkpointed every K steps) -> **transitions** between adjacent scene
   states built from a fixed primitive set: create/remove, move/swap,
   highlight/compare, read/write, link/unlink, visit, push/pop,
   enqueue/dequeue, insert/delete, expand/collapse, allocate/release,
   frame enter/exit, cell update, pointer change.
2. Scene nodes have stable ids derived from IR object ids (`oid`) and paths,
   so layouts are stable across steps and reruns.
3. A transition is a pure interpolation `f(stateA, stateB, t)`, t in [0,1].
   Reverse playback is the same function with t from 1 to 0. Seeking computes
   the target state from the nearest checkpoint and animates at most one
   transition. The result after any sequence of seeks equals the result of
   linear playback (tested).
4. Grouping: many low-level events map to one meaningful step (e.g. a swap)
   while the step keeps references to its evidence `seq` ids.
5. Layout: deterministic (same input -> same coordinates); no random seeds,
   no wall-clock dependence. `prefers-reduced-motion` -> cross-fade only.
6. No animation library owns time. Motion libraries may be used only for UI
   chrome, never for the stage timeline.

## Consequences

- GSAP/Lenis leave the Studio stage path (website may keep them; license and
  usage are reviewed separately before any reuse in the Studio).
- Forward/reverse/seek equivalence becomes a tested property (roadmap M5).

## Alternatives

- Library timelines (GSAP): good easing, but time lives inside the library,
  which complicates exact seek/reverse on long traces.
- Record-and-replay video: not interactive, not inspectable.
