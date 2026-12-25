# ADR-0013: Keep / refactor / replace / remove for current subsystems

**Status:** Accepted (approved 2026-11-29). Nothing has been removed in M1.

Source: audit table L, re-checked against this worktree (`architecture/v1@45be64c`).
"Remove" means remove from the default/product path at the milestone named,
after a replacement exists; nothing is deleted in M1.

| Component (this worktree) | Verdict | Milestone | Evidence checked in M1 |
|---|---|---|---|
| `packages/trace` (types, schema, validator, reducer, `TraceReplay`) | Keep, refactor into IR v1 reader + v0.x adapter + replay | M2-M5 | Schemas v0.1-v0.3 present; `reduce.ts:696-717` clones a frame per event |
| Conformance corpus, schema checks, `scripts/check-no-algorithm-branching.mjs` | Keep | all | Script present; wired in `ci.yml:22-23` |
| `src/components/trace/renderers/*` | Refactor knowledge into Studio renderers on the scene model | M5 | Not re-audited in M1 |
| `packages/core`, `packages/scene` | Refactor ideas into the animation compiler | M5 | Present |
| `recorder.Trace` manual API, `emit()` | Keep; `emit` becomes `annotate` (prov `annotated`) | M2-M3 | `emit.py:35-69` |
| `InstrumentationSession` (settrace) | Replace with backend interface (ADR-0001) | M2-M3 | `session.py:165-175` deepcopy; `session.py:494-498` **writes copies back into `f_locals`** (new M1 finding); `session.py:79-131` name allowlist; `session.py:439-448` handled exceptions as errors |
| `instrument/rewrite.py` | Refactor into optional lens (real globals/closures) | M3 | `rewrite.py:572-581` runs against `dict(fn.__globals__)`; `rewrite.py:445-447` refuses closures; `rewrite.py:469-470` refuses async; emitter `try/except` swallows tracer timeouts (`rewrite.py:145-154`, M1 finding) |
| `TraceArray`/`TracedValue` and read-based heuristics | Remove from default path | M2 | `array.py:70` copy; `array.py:193-219` paired-read compare; `base.py:32-46` sentinel; `heapq.heapify` rejects `TraceArray` (gate) |
| `story/profiles.py` (2,576 lines), `_SEMANTIC_LOCALS` | Remove | M3 | Opt-in today (`visualize.py:193-202`, default `"off"`) |
| `viewer/service.py`, `instrument/launch.py` | Replace with secure hub (ADR-0004) | M2 | 9 failing security contract tests |
| `packages/player-embed` and `viewer/dist` | Replace with Studio bundle | M2 (first slice) - M6 | Rejects v0.3 (`player.js:1138`); mojibake baked into `viewer/dist/player.js` (identical hash to `packages/player-embed/dist/player.js`) |
| `packages/react` | Remove | M6 | Only a type re-export (`packages/react/src/index.ts`) |
| Node `cli/` | Replace with Python CLI; keep dev-only inspect/verify if useful | M6-M7 | Not re-audited in M1 |
| Next.js app | Keep as website/docs; `/trace` superseded | M6 | ADR-0010 |
| Learn catalog + 13 legacy adapters | Freeze | now | ADR-0010 |
| `sdk/cpp`, `sdk/java` | Defer | M8 | ADR-0011 |
| GSAP, Lenis | Out of the Studio stage path; website may keep | M5 | `package.json` lists `gsap`, `@gsap/react`, `lenis` |
| CI | Refactor: add Python 3.11-3.15 x OS matrix and gate suites | M2-M3 | CI runs Python 3.12 only; Python tests via `unittest discover` (`scripts/run-python-tests.mjs`) |
| Root scratch files (`test_algo.py`, `test_debug.py`, `test_find_max*.py`, `verify_frames.*`), `REPORT.md`, `docs/ARCHITECTURE_AUDIT.md` | User decision | - | Present at repo root; preserved |

**Differences from the audit found in M1:**

1. `session.py:494-498` rebinding user locals to deep copies is an additional
   transparency bug; it makes the `InstrumentationSession` path fail in-place
   sort, identity and aliasing tests even without `TraceArray`.
2. The hanging timeout test is order/timing dependent, not a deterministic
   hang: it passes alone and hung after `test_control_flow.py` or
   `test_corpus.py`; the swallowed-timeout mechanism reproduced in 12/30
   standalone runs.
3. Mojibake comes from the build output, not (only) the duplicate header.

## Amendment (2026-12-24)

The maintainer retained the legacy visualizer (ADR-0014). `TraceArray`,
`story/profiles.py` and `InstrumentationSession` are therefore kept as its
implementation; they stay off the `algoverse.trace` path. The write-back of
copies into `f_locals` noted in difference 1 no longer happens
(`test_legacy_public_api.py`).
