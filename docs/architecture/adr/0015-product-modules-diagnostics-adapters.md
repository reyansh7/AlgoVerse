# ADR-0015: One product, internal modules; universal diagnostics; language adapter contract

**Status:** Accepted (M2, 2026-11-29). Extends ADR-0003, ADR-0011, ADR-0013.

## Context

The ecosystem has accumulated names (Trace, Semantics, Motion, Diagnostics,
Studio, Core, Adapters, CLI). Treating them as separate apps or services would
multiply processes, versions and security surfaces for a local developer tool.
M2 also needs a failure story (exceptions, limits, unavailable browser) that a
future JS/C++/Java adapter can reuse without redesign.

## Decision

1. **One product, one Python package, one Studio, one local hub process.** The
   names are *internal modules* with contracts, not services:

   | Module | Responsibility | Lives in (M2) | Contract |
   |---|---|---|---|
   | **Trace** | observe a running program; emit IR v1 events | `algoverse/tracing/` (`api.py`, `monitoring.py`), `algoverse/ir/` | C1 IR v1, C2 backend interface |
   | **Adapters** | language/runtime-specific producers of IR v1 | Python: `algoverse/tracing/monitoring.py`; others deferred (ADR-0011) | adapter contract below |
   | **Diagnostics** | universal `diag` records + terminal reporting | `diag` kind in IR v1; `api._report_failure` | `diag` schema (IR README) |
   | **Core** (hub) | local hub: ingest, store, SSE, serve Studio | `algoverse/runtime/hub.py`, `hub_client.py` | C3 (`docs/architecture/hub-api.md`) |
   | **Semantics** | IR -> evidence-backed steps (worker) | `packages/trace/src/ir1/semantics.ts` | C4 replay, C5 steps |
   | **Motion** | steps -> scenes -> pure interpolation | `packages/trace/src/ir1/scene.ts` | C6 |
   | **Studio** | the single viewer | `studio/` (built into `algoverse/_studio`) | static assets, C3 |
   | **CLI** | `algoverse` command (M7) | not yet | C8 |

   "Core (Rust)" remains deferred (ADR-0012): M2 measurements on the M1 laptop
   locate the overhead in per-line Python callbacks and O(n) identity diffs,
   which a native helper could address later; nothing in M2 requires Rust.

2. **Universal diagnostics.** Every module reports problems as an IR v1 `diag`
   event `{level, code, message, component?, hint?, loc?, fr?, exc?, data?}`
   (schema in `ir-v1/avtrace-v1.schema.json`). Codes are stable snake_case.
   Terminal output is a *rendering* of diagnostics, never a different channel.
   Rules: diagnostics never alter user output streams except stderr lines
   prefixed `algoverse:`; a user exception is never swallowed, wrapped or
   re-typed; recording limits emit `gap` + `diag` and never stop the program.

3. **Language adapter contract** (what a JS/C++/Java adapter must provide):
   - emit IR v1 NDJSON with `producer.lang`, `producer.adapter`, `capabilities`;
   - use only producer provenances (`observed`, `reconstructed`, `annotated`),
     never `inferred`;
   - encode values with the IR `Value` union (exact builtins only; everything
     else `opaque`), containers via `obj.new` + `obj.mut`;
   - report exceptions as `exc.raise`/`exc.handled`/`exc.reraise` with an
     `ExcRef` (`type`, `module`, `args` when safe to read without user code);
   - report limits and failures as `gap` + `diag` (component `adapter`);
   - deliver to the hub through C3 (`POST /v1/sessions/{id}/events`) or a file.
   Semantics, Motion and Studio consume only IR v1, so a new adapter needs no
   change there.

## Consequences

- No new processes or services; the hub stays the only background process.
- New languages plug in at C1/C3; the diagnostics shape is shared.
- Module boundaries are enforced by contracts and directories, not packaging.

## Alternatives

- Separate apps per module (rejected: process sprawl, security surface).
- Per-language diagnostics formats (rejected: Studio would need N renderers).
