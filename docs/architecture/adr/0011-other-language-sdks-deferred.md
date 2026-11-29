# ADR-0011: C++, Java and JavaScript SDKs preserved but deferred

**Status:** Accepted (approved 2026-11-29).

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
