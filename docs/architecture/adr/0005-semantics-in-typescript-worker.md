# ADR-0005: Semantic engine in TypeScript, in a Web Worker, operating on IR only

**Status:** Accepted (approved 2026-11-29). Not implemented.

## Context

Today semantics are produced in Python while tracing: paired reads become
`compare` events (`instrument/structures/array.py:193-219`), scalar compares
use a `-1` sentinel (`structures/base.py:32-46`), variables are filtered by a
name allowlist (`instrument/session.py:79-131, 492`), and a 2,576-line
name-matched story layer exists (`story/profiles.py`, opt-in). None of this is
labelled as inferred. The consumer side (`packages/trace`) already has a
reducer and `TraceReplay` with checkpoints.

## Decision

1. Producers record evidence only (ADR-0003). Recognition of structures and
   operations runs in TypeScript, as a pure function `IR -> semantic ops`,
   inside a Web Worker in the Studio.
2. Every semantic op carries `p: "inferred"`, a confidence in [0,1], and the
   `seq` ids of the evidence events. The UI marks inferred ops.
3. Forbidden: algorithm-name lookup, variable-name allowlists, fabricated
   operations. `scripts/check-no-algorithm-branching.mjs` stays as a CI gate
   and is extended to the new packages.
4. Fallback is always a truthful generic view (variables, call stack, object
   graph), never a blank stage.
5. Optional user hints (`algoverse.annotate`) arrive as `annotated` events and
   may raise confidence or choose a view, but are never required.

## Consequences

- One engine serves every language adapter.
- Old traces can be re-analysed as the engine improves.
- Semantic precision/recall becomes a measured metric (roadmap M4).

## Alternatives

- Python-side semantics: duplicates work per language and bakes guesses into stored traces.
- LLM-based recognition: non-deterministic, needs network or large models; rejected (ADR-0009).
