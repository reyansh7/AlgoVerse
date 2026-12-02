# AlgoVerse roadmap

## Product lock (Teaching Platform 10/10)

- Languages: **Python, C++, Java** only (no JavaScript/TypeScript tracers).
- Trace IR is the single source of truth for visualization.
- Player / renderers / orchestrator are algorithm-agnostic.

See [`docs/TRACE_IR.md`](./TRACE_IR.md) and the authoritative contracts under
[`docs/contracts/`](./contracts/) ([MASTER_SPEC](./MASTER_SPEC.md)).

## v0.1 — shipped

- `@algoverse/trace` schema + reduce + player (array)
- Python SDK + examples
- CLI `algoverse run`
- Web Trace Player (`/trace`) + StructureStage / ArrayRenderer
- Sprint 2–3: `@visualize`, InstrumentationSession, TraceArray

## v0.2 — Trace IR multi-structure (current)

- Trace IR v0.2: multi-structure bootstrap + `node` / `edge` / `link` / `focus` / `struct`
- v0.1 array documents remain loadable
- Orchestrator multi-phase plans
- Renderer primitives + full structure coverage
- Python structure plugins beyond TraceArray
- C++ / Java educational emitters → same Trace
- Unified playback, camera, pedagogy

## Deferred

- GIF / MP4 export
- VSCode extension
- Additional languages (only after Py/C++/Java are solid)
- Universal arbitrary-code visualization (out of scope)

Do not add JavaScript tracing. Do not hardcode algorithms into the Trace Player.
