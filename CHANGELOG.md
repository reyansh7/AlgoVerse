# Changelog

All notable changes to AlgoVerse are documented here.

## 0.1.0

### Added
- `@algoverse/core` — execution state, animation plans, typed errors, stats, plugins, themes
- `@algoverse/scene` — SceneGraph + TimelineSpec + layout math (3D-ready renderer seam)
- `@algoverse/react` — React adapter package
- `@algoverse/player-embed` — vanilla DOM player bundle for the Python SDK
- Golden replay snapshots for Trace fixtures
- Unfiltered CI web job (typecheck, lint, test, next build)
- Route error boundaries, GSAP tween cleanup, hardened trace intake

### Security
- Embedded player no longer interpolates untrusted trace strings into `innerHTML`
- `POST /api/load-trace` enforces body size, event count, and event-shape caps
- `/trace?src=` is same-origin `/traces` + `/samples` only; `?data=` is size-capped
