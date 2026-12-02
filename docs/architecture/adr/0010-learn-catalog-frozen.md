# ADR-0010: Learn catalog retained but frozen; Next.js is the website

**Status:** Accepted (approved 2026-11-29).

## Context

The Next.js app (`src/app/{learn,explore,compare,playground,trace}`) and 14
files in `src/core/execution/adapters/` (13 algorithm adapters such as
`bubble-sort.ts`, `dijkstra.ts`, plus `graph-utils.ts`) are a catalogue of
predefined algorithm visualisations.

## Decision

- Keep the Learn catalog and the 13 legacy adapters in the repository, frozen:
  no new algorithms, no new adapter features; fixes only for build or
  security breakage.
- Next.js remains the public website and documentation host. It is not
  shipped in the wheel and is not the SDK viewer.
- The catalogue may later move to a separate content project; that is a
  future decision.

## Consequences

- No engineering time on the catalogue during M2-M7.
- `check-no-algorithm-branching.mjs` keeps its current allowlist for frozen files.
