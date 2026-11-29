# ADR-0009: No mandatory AI, cloud or heavy infrastructure; zero mandatory runtime deps

**Status:** Accepted (approved 2026-11-29).

## Decision

- Tracing, interpretation and rendering work fully offline with no AI/LLM
  service, no network, no account. Optional AI features, if ever added, are
  separate, opt-in packages and never change the trace.
- No Redis, PostgreSQL, Kubernetes, Electron or cloud dependency in the core.
- The Python package keeps **zero mandatory third-party runtime
  dependencies** (today: `dependencies = []`, `sdk/python/pyproject.toml`).
  The hub uses the standard library (`http.server`/`asyncio`). Test-only and
  build-only dependencies (pytest, Hypothesis, Node toolchain) are allowed.

## Consequences

- SSE over the stdlib HTTP server (ADR-0004); no WebSocket library.
- Studio assets are prebuilt and shipped in the wheel (ADR-0007).

## Alternatives

- LLM-assisted recognition: rejected for determinism, privacy and offline use.
