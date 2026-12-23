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

1. The line schema is the producer contract. The engine's types state the same
   records, fields, required/optional status, field types and closed values, at
   every depth, and the documented copy of the types is identical to them.
   `ir1/contract.test.ts` and `sdk/python/tests/test_ir_schema_current.py` fail on
   drift.
2. The engine, and everything it imports, stays inside `packages/trace/src`: no
   package and no Node built-in.
3. Studio imports only these engine modules: `classify`, `fault`, `legacyV0`,
   `replay`, `scene`, `semantics`, `stream`, `types`, `engine/marks`,
   `engine/outline`. `ir1/boundary.test.ts` holds points 2 and 3.
4. A tracer reaches Studio only through IR. It never calls engine code. This holds
   because the two are in different languages and no tracer starts the engine; no
   test enforces it.
5. A rule that has to exist on both sides is pinned by shared cases. Classifying a
   recording (`classify.ts`, and `standalone.py` for HTML export) is pinned, by
   `fixtures/classify-cases.json`; it had drifted on `NaN` and on non-ASCII
   digits. These are still written twice and are not pinned across the two:
   - which recordings are readable (`ir1/stream.ts`; `standalone.py`
     `_inspect_ir1`, with its required-field table);
   - the shape of the `x-io` output record (`ir/output.py`; `studio/src/session.ts`
     and `engine/engine.ts`), which no schema or type describes;
   - the worker rewrite for HTML export (`studio/src/exportHtml.ts`;
     `standalone.py`).

## Consequences

- Opening another engine module to Studio is a visible change to the test's list.
  A new export from a module already listed is not.
- Adding an event kind or a closed value means changing the generator and both
  type files; the tests name whichever was missed.
- Ranges, patterns and string formats in the schema are not expressed in the types
  and are not compared.
- `import.meta.glob` and `new URL(path, import.meta.url)` name modules in ways the
  boundary test does not read.
- Studio also opens legacy v0 documents (`legacyV0.ts`), a second input these
  checks do not cover.

## Alternatives

- **Generate the TypeScript types from the schema.** Removes the copies, but the
  types carry documentation and narrowings (`compare` is always `observed`) that a
  generator would lose, and it adds a build step and a dependency.
- **Delete the documented copy of the types** and point the spec at `types.ts`.
  Removes a file and its equality test. Not done: ADR-0016 and the spec name it.
- **A barrel `ir1/index.ts` as the only entry point.** Churn in every Studio import
  for the same guarantee the test gives.
