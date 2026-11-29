# M2 dependency licences (verified from primary sources)

Checked on 2026-11-29 (IST) by reading each project's LICENSE file in its
official repository. Runtime Python dependencies added by M2: **none** (the hub,
tracer and writer are stdlib-only; ADR-0009).

| Package | Where used | New in M2? | SPDX | Primary source checked |
|---|---|---|---|---|
| vite 7.3.8 | `studio/` build only | yes | MIT | https://raw.githubusercontent.com/vitejs/vite/main/LICENSE |
| @vitejs/plugin-react 5.2.0 | `studio/` build only | yes | MIT | https://raw.githubusercontent.com/vitejs/vite-plugin-react/main/LICENSE |
| jsonschema (Python) | `tests_gate` schema validation (dev/test only) | yes (dev) | MIT | https://raw.githubusercontent.com/python-jsonschema/jsonschema/main/COPYING |
| react / react-dom 19.2.4 | Studio bundle | already in repo | MIT | https://raw.githubusercontent.com/facebook/react/main/LICENSE |
| tsx | TS test runner (dev) | already in repo | MIT | https://raw.githubusercontent.com/privatenumber/tsx/master/LICENSE |
| @playwright/test 1.65 | E2E (dev) | already in repo (version bumped in `studio/` only) | Apache-2.0 | https://raw.githubusercontent.com/microsoft/playwright/main/LICENSE |
| typescript 5 | typecheck (dev) | already in repo | Apache-2.0 | (existing repo dependency; not re-verified in M2) |

Transitive build-time packages (esbuild, rollup, babel via the React plugin)
are not shipped: only the built static files in `algoverse/_studio/` are.
