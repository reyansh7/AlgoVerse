# ADR-0018: Layer boundaries, and the checks that hold them

**Status:** Proposed

## Context

The product is four layers joined by one contract:

```
 tracers                      IR v1 (.avtrace, JSON lines)        engine                      Studio
 sdk/python/algoverse/   -->  docs/architecture/ir-v1/       -->  packages/trace/src/ir1  --> studio/src
 tracing/, adapters/          avtrace-v1.schema.json              (in a Web Worker)           (React, SVG)
```

ADR-0003, ADR-0005 and ADR-0017 define the layers. Nothing enforced two of their
edges, and the contract was written three times by hand or by generator:
the schema (from `gen_schema.py`), the engine's types, and a documented copy of
those types that calls itself normative. The copy had drifted (`FnRef.implicit`).

## Decision

1. The line schema is the producer contract. The engine's types and the documented
   copy state the same event kinds, the same fields with the same required/optional
   status, and the same closed values. `ir1/contract.test.ts` and
   `sdk/python/tests/test_ir_schema_current.py` fail on drift.
2. The engine imports nothing from Studio, a UI framework or Node.
3. Studio imports only these engine modules: `classify`, `fault`, `legacyV0`,
   `replay`, `scene`, `semantics`, `stream`, `types`, `engine/marks`,
   `engine/outline`. `ir1/boundary.test.ts` holds points 2 and 3.
4. A tracer reaches Studio only through IR. It never calls engine code. This holds
   because the two are in different languages and no tracer starts the engine; no
   test enforces it.
5. A rule that has to exist on both sides is pinned by shared cases. There is one:
   classifying a recording (`classify.ts`, and `standalone.py` for HTML export),
   held by `fixtures/classify-cases.json`. It had drifted on `NaN` and on
   non-ASCII digits.

## Consequences

- Widening the engine's surface is a visible one-line change to the test's list.
- Adding an event kind or a closed value means changing the generator and both
  type files; the tests name whichever was missed.
- Field names and optionality are read through the TypeScript compiler. The types
  of the fields (`string`, `number`, a nested record) are not compared.

## Alternatives

- **Generate the TypeScript types from the schema.** Removes the copies, but the
  types carry documentation and narrowings (`compare` is always `observed`) that a
  generator would lose, and it adds a build step and a dependency.
- **A barrel `ir1/index.ts` as the only entry point.** Churn in every Studio import
  for the same guarantee the test gives.
