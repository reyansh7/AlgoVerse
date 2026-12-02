# ADR-0007: Studio stack and bundling into the wheel

**Status:** Accepted (approved 2026-11-29). Not implemented.

## Context

Two frontends exist and neither is the product: the Next.js `/trace` page
(`src/app/trace`, `src/components/trace/TraceWorkspace.tsx`) needs a Node
server, and the 1,141-line vanilla embed player
(`packages/player-embed/src/player.js`) ships in the wheel
(`sdk/python/pyproject.toml` package-data `viewer/dist/**/*`) but accepts
only v0.1/v0.2 (`player.js:1138`) and has mojibake baked into its build
output (ADR-0004).

## Decision

1. One Studio: React + TypeScript single-page app built with Vite into static
   files. No server-side rendering. Zustand for UI state is allowed (already a
   repo dependency). D3 modules may be used for scales/shapes, layout engines
   (ELK/Dagre) only after a license and size review.
2. Rendering: SVG for normal scenes (accessible, crisp text); Canvas 2D for
   dense scenes above a mark-count threshold measured in M5/M6. WebGL is not
   in scope.
3. The built Studio is copied into the Python package (e.g.
   `algoverse/_studio/`) at wheel build time by CI. Users need no Node, npm or
   separate server. Built assets are not committed to git.
4. Semantics and replay run in Web Workers (ADR-0005).
5. Build must enforce UTF-8 input and fail on non-ASCII mojibake patterns in
   the output (regression from today's bundle).
6. Next.js stays as the public website and docs (ADR-0010); its `/trace` page
   is superseded by the Studio.

## Consequences

- One viewer to maintain. `packages/player-embed` is retired after the Studio
  can load v0.x traces.
- Initial bundle budget is a tracked metric (target in roadmap).

## Alternatives

- Next.js static export: heavier runtime and routing model than needed.
- Vanilla JS (today): does not scale to the renderer set and accessibility needs.
- Electron: rejected (ADR-0009).

Library licenses were **not** verified in M1; verification from each
project's primary source is a precondition for adding any new dependency.
