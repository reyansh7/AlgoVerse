# ADR-0003: Language-independent IR v1 with explicit provenance

**Status:** Accepted (approved 2026-11-29). Specified in `../ir-v1/`. Not implemented.

## Context

Existing trace formats v0.1-v0.3 (`packages/trace/schema/trace-v0.{1,2,3}.json`)
are single JSON documents with algorithm-centric events (`compare`, `swap`,
`write` on "the array"), a logical counter as timestamp, no thread id, no
object identity, no provenance, and no way to say "events are missing".
Version is compared as a string (`recorder.py:75, 128, 142`). The default
v0.3 trace is rejected by the bundled viewer (`viewer/service.py:99-100`,
`packages/player-embed/src/player.js:1138`).

## Decision

1. IR v1 is a **stream of JSON lines** (`.avtrace`, UTF-8 NDJSON): one session
   header line, then events. It is producer-language-neutral (Python first).
2. Every event has a gap-free `seq`, a monotonic `t` in ns, `th` (thread/task
   lane) and a provenance `p`: `observed`, `reconstructed`, `inferred`,
   `annotated`. Producers may emit only `observed`, `reconstructed` and
   `annotated`. `inferred` belongs to consumers (semantic engine) and is
   never stored as if observed.
3. Objects have stable session-scoped ids (`oid`) issued by a registry, with a
   generation counter so ids are never reused for a different object, even if
   the runtime reuses addresses (CPython `id()`).
4. State is reconstructable without re-running: `obj.new` snapshots +
   `obj.mut` deltas + periodic `checkpoint` events.
5. Missing data is explicit: `gap` events with reason and counts; truncation
   is detected by the absence of `session.end`.
6. Versioning is semver on the schema, compared numerically. Minor versions
   are additive; readers ignore unknown event kinds and fields unless listed
   in the header's `requires`.
7. The Studio ships an adapter that reads v0.1-v0.3 documents into the same
   replay model, marking everything from them as `reconstructed` or legacy.

## Consequences

- `@algoverse/trace` gains a v1 reader and keeps v0.x readers.
- Semantics and animation are computed from IR, so a C++/Java/JS producer
  only needs to emit IR v1 (ADR-0011).

## Alternatives

- Extend v0.3: its core model ("the array") is algorithm-shaped, and every
  v0.x consumer would need to understand identity and provenance anyway.
- Binary format (protobuf/msgpack): needs dependencies, harder to debug;
  can be added later as an encoding of the same model.
