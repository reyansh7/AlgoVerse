# CI and local lint (architecture/v1)

The workflows under `.github/workflows/` are written for this tree: Python
SDK, Studio, and `packages/trace`. They replace the pre-architecture
workflows that assumed a root Next.js app, `packages/core`, `player-embed`,
and a Node CLI. Those paths are no longer part of the product (ADR-0007,
M6 retirement).

The workflows have not been executed on GitHub yet: `architecture/v1` is
local-only and is not pushed. Run the same commands locally before a
future push.

## Local lint

```
node scripts/lint.mjs
```

This runs:

1. `ruff check` — pyflakes + syntax (`E9`, `F`) on the Python SDK and
   repo scripts. Config: `ruff.toml`. Style/upgrade rules are not in the
   gate. Install with `pip install ruff` or `pip install -e "./sdk/python[dev]"`.
2. `node scripts/check-no-algorithm-branching.mjs` — the permanent
   architecture gate (required semantic-engine files + no name branching).
3. `cd studio && npm run lint` (`tsc --noEmit`) when `studio/node_modules`
   is present.

## Local test commands (same as CI)

```
# Python (from sdk/python, after: pip install -e ".[dev]")
python -m pytest tests tests_gate -q --tb=short

# Studio + packages/trace IR tests
cd studio
npm ci
npm run typecheck
npm test

# E2E (needs a Studio build so the hub can serve algoverse/_studio)
npm run build
npx playwright install chromium
npx playwright test
```

On the laptop, Playwright uses installed Chrome via `PW_CHANNEL=chrome`.
CI uses the downloaded Chromium (no `PW_CHANNEL`).

## Workflows

| Workflow | Jobs |
|---|---|
| `ci.yml` | `lint`; `python` matrix (3.11–3.14 × Ubuntu/Windows/macOS); `studio` (typecheck + unit tests); `e2e` (build Studio, Playwright Chromium); `pack` (Studio + wheel/sdist + clean offline venv); `perf-gate` (`benchmarks/m7/gate.py --ci`) |
| `trace-conformance.yml` | `packages/trace` unit tests via the Studio toolchain |
| `publish.yml` | Manual Trusted Publishing. Dry-run by default; uploads only if the dispatcher types `publish`. **Do not run the confirmed job without explicit approval.** |

C++/Java example jobs from the pre-architecture workflow are **not**
re-introduced here. They emitted legacy v0 JSON and are not IR v1
adapter conformance (M8).

CPython 3.15 is on the roadmap matrix but is not in the workflow until
the suite has been run on it locally.
