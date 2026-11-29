# AlgoVerse Master Specification

**Status:** Authoritative · v0.2 era
**Principle:** AlgoVerse does not visualize algorithms. It visualizes execution.

This document is the top-level architectural and product authority for the
AlgoVerse repository. It organizes the detailed contracts under
[`docs/contracts/`](./contracts/) and defers to them where they are more
specific. Where prose elsewhere in the repo conflicts with these documents,
these win.

---

## 1. Product definition

AlgoVerse is a developer-facing execution visualization SDK. Users write
ordinary valid programs in Python, C++, or Java, mark them with a
language-appropriate `@visualize` comment directive, and run:

```
algoverse run main.py      # or main.cpp / Main.java
```

The engine executes the real program, traces it, validates and reduces the
trace, and opens a local visualization of **the execution that actually
occurred** — animation, variables, timeline, code highlighting, explanations.

Users never touch traces, schemas, reducers, layout, or renderers.

## 2. Canonical pipeline

```
USER SOURCE (+ @visualize directive)
    → language adapter / instrumentation
    → TraceDocument            ← SINGLE PUBLIC INTERCHANGE FORMAT
    → canonical validation     (@algoverse/trace: parseTrace + JSON Schemas)
    → canonical reduceTrace    (one semantic reducer, no duplicates)
    → Frame[]                  (absolute state per event)
    → visualization state      (algorithm-agnostic ExecutionState)
    → layout                   (@algoverse/scene primitives)
    → animation planner        (diff → plan, generic event semantics)
    → renderer                 (StructureStage routing by structure presence)
    → player                   (/trace web player · embedded vanilla player)
    → localhost / embed / SDK distribution
```

The Trace is the single source of truth. Every downstream artifact is derived,
replaceable, and must remain faithful to it.

## 3. Non-negotiable invariants

| # | Invariant |
|---|-----------|
| 1 | The renderer/player never branches on algorithm ids, language, or SDK names (`BubbleSortRenderer` is forbidden; `GraphRenderer` is allowed). |
| 2 | `assign` binds variables only — it never seeds or mutates structures. |
| 3 | Structures seed only from `metadata.initial` plus explicit structure events. |
| 4 | One canonical semantic reducer. All players consume equivalent semantics from `@algoverse/trace`. No private reducer copies. |
| 5 | Animation never mutates semantic state: final visual state == trace state at the target event, under play/pause/seek/interrupt/reduced motion. |
| 6 | Visualized execution == actual execution. Never invent a transition because it is common for an algorithm. |
| 7 | Structure detection uses explicit semantics first, runtime observation second; naming conventions are never load-bearing. |
| 8 | When structure cannot be confidently identified, fall back down the ladder (explicit → observed → generic object/relationship → generic variable/value → source+trace) instead of fabricating one. |
| 9 | Documentation matches implementation. No advertised capability without a working code path behind it. |

## 4. Contracts index

| Contract | Scope |
|----------|-------|
| [`contracts/TRACE_SPEC.md`](./contracts/TRACE_SPEC.md) | TraceDocument envelope, event vocabulary & semantics, metadata/bootstrap, entity identity, source mapping, versioning, validation, reduction, frames, compatibility rules |
| [`contracts/RENDERER_API.md`](./contracts/RENDERER_API.md) | Frame consumption rules, structure-presence routing, animation budget & correctness invariant |
| [`contracts/PLUGIN_API.md`](./contracts/PLUGIN_API.md) | Extension seams that exist today (core registries, Python structure plugins), and the reserved shape of future plugins |
| [`contracts/CLI_SPEC.md`](./contracts/CLI_SPEC.md) | `algoverse run` behavior, directive policy, toolchain discovery, serving strategy, portability rules |

Future slots (authored with their implementation phases): `SDK_API.md`,
`ANIMATION_SPEC.md`, `LANGUAGE_ADAPTER_SPEC.md`. Do not create them until the
behavior they describe exists.

## 5. Repository map

| Path | Responsibility |
|------|----------------|
| `packages/trace` | Trace IR: schema, validate, reduce, headless player, recorder — zero React |
| `packages/core` | Shared types, themes, diff/orchestration math, scheduler |
| `packages/scene` | Serializable SceneGraph + timeline spec, layout primitives |
| `packages/react` | Reserved for reusable React renderers after rendering stabilizes |
| `packages/player-embed` | Standalone vanilla player bundled into the Python wheel |
| `sdk/python` | Strongest producer: manual `Trace`, `@visualize`, structure plugins, story layer, embedded viewer service |
| `sdk/cpp`, `sdk/java` | Educational emitters — same Trace JSON, subset coverage (expanding in the language-parity phase) |
| `cli` | `algoverse run <file>` — universal entry point |
| `src/` | Next.js website: `/trace` player, Learn catalog (legacy dialect, frozen), Playground (legacy adapters, do-not-extend) |

## 6. Versioning policy

- Package versions (npm workspaces, Python wheel) move together as a lockstep
  release line; currently `0.2.0`.
- The Trace IR wire format has its own version field (`"0.1"`, `"0.2"`),
  independent of package versions. See TRACE_SPEC §Versioning for
  compatibility rules. Never silently break old traces.

## 7. Testing doctrine

- Semantic assertions are primary; screenshots secondary.
- Executable schema validation guards schema ↔ validator divergence
  (`npm run test:schemas`).
- Cross-language conformance compares reduced semantics, not byte-identical
  events (`npm run test:crosslang`).
- Replay goldens pin reducer + state-mapping determinism.
- Performance gates derive from measured baselines (`benchmarks/BASELINE.md`),
  not guesses.

## 8. Explicit non-goals

- No JavaScript/TypeScript tracing.
- No algorithm-specific renderers, animations, or story logic hidden in players.
- No hardcoded supported-algorithm catalog; the list of algorithms in marketing
  material is illustrative, not architectural.
- No claims of arbitrary-language tracing beyond what each adapter honestly
  observes; current support boundaries live in the language docs.

---

*Related: [TRACE_IR.md](./TRACE_IR.md) (predecessor doc, still accurate) ·
[TRACE.md](./TRACE.md) (emitter tutorial) · [MIGRATION.md](./MIGRATION.md)
(migration plan) · [ROADMAP.md](./ROADMAP.md) (release roadmap)*
