# Architecture decision records

Format: one decision per file, numbered, never renumbered. Each record has
**Status**, **Context**, **Decision**, **Consequences**, **Alternatives**.
A superseded ADR stays in place with `Status: Superseded by ADR-NNNN`.

"Approved" means approved by Reyansh in the architecture-approval message of
2026-11-29. "Existing" describes code in this worktree at
`architecture/v1@45be64c`; "proposed" describes work that is **not implemented**.
File:line citations refer to that commit.

| # | Decision | Status |
|---|---|---|
| [0001](0001-observation-first-tracing.md) | Observation-first tracing: `sys.monitoring`, `settrace` fallback, optional AST lens | Accepted |
| [0002](0002-program-transparency-release-gate.md) | Program transparency is the top release gate; tracer fails open | Accepted |
| [0003](0003-ir-v1-and-provenance.md) | Language-independent IR v1 with explicit provenance | Accepted |
| [0004](0004-local-hub-sse-security.md) | Local hub, SSE transport and its security model | Accepted |
| [0005](0005-semantics-in-typescript-worker.md) | Semantic engine in TypeScript, in a Web Worker, on IR only | Accepted |
| [0006](0006-animation-compiler-timeline.md) | Deterministic, seekable animation compiler and timeline | Accepted |
| [0007](0007-studio-stack-and-wheel-bundling.md) | Studio: React + TypeScript + Vite, SVG + Canvas 2D, bundled in the wheel | Accepted |
| [0008](0008-python-version-support.md) | Supported Python versions: 3.11+ | Accepted |
| [0009](0009-no-mandatory-ai-or-infra.md) | No mandatory AI, cloud or heavy infrastructure; zero mandatory runtime deps | Accepted |
| [0010](0010-learn-catalog-frozen.md) | Learn catalog retained but frozen; Next.js is website/docs only | Accepted |
| [0011](0011-other-language-sdks-deferred.md) | C++, Java and JavaScript SDKs preserved but deferred | Accepted; amended by 0017 |
| [0012](0012-rust-deferred-until-profiling.md) | Rust/PyO3 deferred until profiling justifies it | Accepted |
| [0013](0013-subsystem-disposition.md) | Keep / refactor / replace / remove for current subsystems | Accepted |
| [0014](0014-public-api-trace.md) | Public API is `algoverse.trace`; `visualize` is a deprecated alias for one release | Accepted |
| [0015](0015-product-modules-diagnostics-adapters.md) | One product with internal modules (Trace, Semantics, Motion, Diagnostics, Studio, Core, Adapters, CLI); universal `diag`; language adapter contract | Accepted (M2) |
| [0016](0016-semantic-op-c5.md) | C5 `SemanticOp` v1 frozen (additive only); evidence-only recognition engine; corpus-measured | Accepted (M4) |
| [0017](0017-language-adapter-contract.md) | Language adapter contract and IR v1 conformance suite (M8) | Accepted (contract; adapters incremental) |
| [0018](0018-layer-boundaries-and-contract-checks.md) | Layer boundaries, and the checks that hold them | Proposed |
| [0019](0019-record-from-inside-the-program.md) | Record C++ and Java from inside the program instead of through a debugger | Proposed |
