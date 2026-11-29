# ADR-0016: C5 SemanticOp v1 frozen; evidence-only recognition engine

**Status:** Accepted (M4, 2026-11-29). Implements ADR-0005. Extends ADR-0003.

## Context

ADR-0005 put semantics in a TypeScript pure function `IR -> semantic ops` and
required `p: "inferred"`, confidence and evidence on every op. The roadmap (M4)
freezes the C5 contract once a measured engine exists. M4 adds that engine:
`packages/trace/src/ir1/recognize.ts`, scored against a labelled corpus of
real third-party programs (`corpus/`, see `corpus/README.md`).

## Decision

1. **C5 is `SemanticOp` in `docs/architecture/ir-v1/ir-v1.ts`** (mirrored in
   `packages/trace/src/ir1/types.ts`). v1 keeps every M2 field unchanged and
   adds only optional fields: `basis`, `seq`, `fr`, `fid`, `line`,
   `structure`, `why`. `op` stays `string`; the v1 vocabulary is the
   `SemanticOpKind` union (`swap compare read write push pop enqueue dequeue
   insert delete link unlink visit relax cell_update`), with `x-` names for
   extensions. Structures use `SemanticStructureKind` (`array string matrix
   map set linked_list stack queue tree heap graph call_tree`). Future changes
   are additive only. A compile-time check in `recognize.ts` fails the build if
   the engine's kind lists drift from the frozen unions.
2. **Provenance:** a semantic op is never `observed`. `p` is `inferred`
   (engine) or `annotated` (user hint). `basis` is the weakest provenance of
   the evidence (`reconstructed` if any supporting event, or any replayed
   operand, is reconstructed). `basis` may be weaker than the evidence but
   never stronger. Compare and read ops are `reconstructed`: their operand
   values are replayed from state, not observed at the comparison.
3. **Evidence only:** rules look at event shapes, value changes, replayed
   state, frame structure and the executed source line's syntax (a relation in
   an `if`/`elif`/`while` condition whose replayed value agrees with the
   observed branch direction). They never look at function, file, class or
   variable names. `scripts/check-no-algorithm-branching.mjs` enforces this
   on `recognize.ts` and `semantics.ts`.
4. **Fallback:** when no rule fires, the engine returns no ops and the Studio
   shows the generic view (variables, frames, object graph, line steps). It
   never invents an op to fill a stage.
5. **Measurement:** precision/recall is scored per op and structure type at
   program level (`corpus/evaluate.ts`). Dev and held-out splits are reported
   separately. Labels are never edited to match engine output (disputes are
   listed in `corpus/LABELING.md`).

## Consequences

- The animation compiler (M5) consumes `SemanticOp` + `structure` labels and
  may only animate what an op's evidence supports.
- Older traces can be re-recognised as rules improve; the stored trace never
  changes.
- Known v1 limits (recorded in `corpus/REPORT.md`): opaque dict subclasses,
  holder-attribute stacks/queues, temp-variable heaps, compares under
  `or`/`not`/comprehensions, list-of-lists adjacency graphs.

## Alternatives

- Python-side recognition: rejected by ADR-0005.
- Name heuristics (`stack`, `heap`, `visited`): forbidden; brittle and not evidence.
