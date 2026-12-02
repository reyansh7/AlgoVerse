# ADR-0011: C++, Java and JavaScript SDKs preserved but deferred

**Status:** Accepted (approved 2026-11-29). Amended by ADR-0017 (2026-12-02): IR v1 is stable enough to begin adapters under the conformance suite; legacy v0 C++/Java SDKs in the main checkout are not IR v1 support and are not in this worktree.

## Context

`sdk/cpp` and `sdk/java` exist and emit v0.x-style traces checked by the
cross-language conformance scripts (`scripts/check-crosslang.mjs`). No JS
producer exists.

## Decision

- Keep `sdk/cpp` and `sdk/java` buildable and their existing CI checks
  running; no new features.
- Retarget them to IR v1 only after IR v1 is stable (M8), using the
  language-independent conformance corpus.
- A JavaScript/TypeScript producer is an M8 candidate.

## Consequences

- IR v1 must not contain Python-only concepts in required fields
  (Python specifics live in optional, namespaced fields).
