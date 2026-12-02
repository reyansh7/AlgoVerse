# Algoverse Studio

The single viewer for Algoverse traces (ADR-0007): Vite + React + TypeScript,
SVG scenes, semantics in a Web Worker, deterministic timeline.

## Build time vs run time

| | Needs Node/npm/Vite? | What happens |
|---|---|---|
| **Build time** (contributors, release) | yes | `npm ci && npm run build` in `studio/`: typecheck, `vite build` to `studio/dist/`, UTF-8 + mojibake check (`scripts/check-dist.mjs`, fails the build), copy to `sdk/python/algoverse/_studio/`. |
| **Run time** (users) | **no** | `python your_program.py` with `@trace`: the stdlib hub serves the prebuilt files from `algoverse/_studio/`. Proven by `tests_gate/test_m2_runtime.py::test_runtime_needs_no_node_and_serves_only_the_prebuilt_studio` (runs with a PATH that contains only Python). |

`algoverse/_studio/` and `studio/dist/` are build output and are git-ignored
(ADR-0007); wheels include `_studio/**` via `package-data`. In a source
checkout without a build, the hub serves a one-paragraph page explaining how to
build; installed packages always carry the prebuilt Studio.

## Commands

```bash
npm ci                 # dev dependencies (studio/ has its own lockfile)
npm run build          # typecheck + build + check + copy into the Python package
npm test               # real traces from examples/m2 via Python, then node:test (packages/trace/src/ir1)
npm run e2e            # Playwright against the real pipeline (Python -> hub -> built Studio)
```

`npm test` and `npm run e2e` look for the repo's `.venv` (or `ALGOVERSE_PYTHON`).
E2E evidence (PNGs, WebM) goes to `test-results/evidence/` (or `EVIDENCE_DIR`).

## Layout

- `src/worker.ts`: IR stream, replay, semantics (off the UI thread).
- `src/source.ts`: hub SSE over `fetch` (token in a header, `Last-Event-ID` resume) or a dropped `.avtrace`.
- `src/playback.ts`: the only clock; the stage is a pure function of the position `p`.
- `src/ArrayStage.tsx`, `src/GraphStage.tsx`, `src/GenericStage.tsx`: scenes.
- IR consumer, semantics and motion live in `packages/trace/src/ir1/` (shared with tests).

Keyboard: Space play/pause, ←/→ step, Home/End, `i` inspector, `t` theme, `?` help.
Reduced motion (OS setting or `?motion=reduce`) replaces movement with cross-fades.
