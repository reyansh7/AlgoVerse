# ADR-0014: Public API is `algoverse.trace`; `visualize` deprecated for one release

**Status:** Accepted (approved 2026-11-29). Specified in `../api.md`. Not implemented.

## Context

`from algoverse import trace` raises `ImportError` today; the public API is
`visualize` (`sdk/python/algoverse/__init__.py:3-27`). `visualize` requires a
list/tuple argument (`visualize.py:68-109`), prints to stdout
(`visualize.py:296, 337`), and opens the viewer only after a successful return
(`visualize.py:372-379`).

## Decision

- `algoverse.trace` works as a decorator (`@trace`, `@trace(...)`) and as a
  context manager (`with trace(...) as recording:`). Companion functions:
  `algoverse.run`, `algoverse.open`, `algoverse.annotate`; `Recording.save`.
- The browser opens asynchronously near the start of execution; failure to
  open never affects the program.
- `visualize` stays importable for exactly one minor release after `trace`
  ships, emitting `DeprecationWarning`, then is removed.
- The SDK writes diagnostics to stderr / `logging`, never to the program's stdout.

## Consequences

- Migration guide in `../api.md`.
- `algoverse.Trace` (manual recorder) moves to `algoverse.manual.Trace`; the old
  name remains as an alias for the deprecation window.
