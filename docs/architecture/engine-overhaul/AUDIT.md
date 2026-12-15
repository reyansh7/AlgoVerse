# AlgoVerse engine overhaul — engineering audit

Branch: `cursor/engine-overhaul-a460` (from `codex/engine-studio` @ `02e4f80`).
Base PR context: https://github.com/reyansh7/AlgoVerse/pull/4
Owner brief: complete engineering overhaul (universal multilingual tracing + Studio).
Do not merge to `main`. Do not publish to PyPI.

## Recovery

| Item | Outcome |
| --- | --- |
| Cursor checkpoint | `02e4f80` on `codex/engine-studio` recovered |
| Claude Fable work | Not pushed anywhere; screenshot shows direction only: unified plan dumps across languages (`dump.mts`, `record.py`, `attribution.ts`, `statement.ts`, checklist). Treated as design hint, not recoverable code |
| Owner local patch | Text-only: `test_algo.py` (scratch Next Round–style input program), benchmark timings in `results.json`, HTML evidence. Not committed (scratch / machine-local timings) |
| Owner `Main.java` | Jump Game II fixture; will be checked in under `studio/fixtures/` so causal-line e2e is reproducible |

## Architecture (current)

```
source -> language adapter (Py/Java/C++) -> IR v1 NDJSON
       -> analyse() (semantics.ts) -> Engine.plan (engine.ts) -> Studio
```

Scene selection chooses presentation. There is no algorithm-name branching
(`scripts/check-no-algorithm-branching.mjs`). Traces must not invent values;
any `gap` implies `complete: false` (C's documented exception aside).

## Baseline (this cloud agent, 2026-12-15)

| Check | Result |
| --- | --- |
| `node scripts/lint.mjs` (ruff + architecture + studio tsc) | PASS |
| `studio` typecheck + `npm test` (105 IR tests) | PASS |
| `benchmarks/m7/gate.py --ci` | PASS (import overhead ~7.6 ms) |
| `studio` production build | PASS → `_studio` |
| `pytest tests tests_gate` with `ALGOVERSE_REQUIRE_TOOLCHAINS=1` | RUNNING at audit start; early failures observed (see checklist) |
| Playwright e2e (CI on PR #4) | FAIL: boom.cpp timeout, tree footnote overlap, m5 map assertion, m6 mobile screenshots |
| 150-program unseen / oracle / wheel | Not yet re-run on this branch |

## Decisions made without the owner

1. Branch name `cursor/engine-overhaul-a460` (cloud agent naming policy) instead of `dev/engine-overhaul`; PR targets `codex/engine-studio`.
2. Check in `Main.java` as `studio/fixtures/java-jump/Main.java` (not repo-root scratch) so CI can run causal-line e2e.
3. Do not commit owner `results.json` / PNG evidence / CRLF-only diffs.
4. Prefer fixing narration/engine over regenerating Playwright screenshots; update snapshots only with documented visual reason.
5. Defer full “unified plan dump across languages” tooling until attribution/semantics/Playwright are green; keep Fable’s direction as a follow-up for cross-language parity harnesses.
6. Fix CodeRabbit findings that are still valid against current code; document invalid/deferred ones rather than force-fitting.

## Workstream status

| Stream | Status | Notes |
| --- | --- | --- |
| A. Tracer / attribution | IN PROGRESS | CodeRabbit CR-02..05 + Java fixture |
| B. Unified engine / grains | IN PROGRESS | Cap reporting, indexes, progress dedup, transfers, vertices |
| C. Semantics / explanations | IN PROGRESS | Read-before-store, min/max store check, gap order, branch predicate |
| D. Relationships / cursors | OPEN | Scan range vs farthest; string windows; pointer motion |
| E. Animation / Studio UX | IN PROGRESS | Hidden panels, reduced-motion step, evidence window, grain cache |
| F. Cross-language parity | OPEN | Equivalent jump/window/farmland on one commit |
| G. Windows reliability | OPEN | Code review + CI windows matrix; hub flags already partially fixed |
| H. Perf | OPEN | Before/after after index work |
| I. CI / packaging / visual | IN PROGRESS | Playwright failures first |

## CodeRabbit disposition

See `CODERABBIT.md` for the full table (all findings from review 6351916353).

## Limitations (honest)

- Fable’s unpushed code is gone; only a direction hint remains.
- Full product gates (browser parity across languages, relationship lifetimes, animation vocabulary) are not claimed verified until screenshots and CI say so.
- This environment uses OpenJDK 21 (CI uses 25); C#/dotnet installed locally for the toolchain gate.

## Playwright visual snapshot disposition (m6 mobile)

Updated `bubble-*-mobile-linux.png` only. Desktop snapshots unchanged.

Reason: intentional Studio grain control (Semantic / Detailed / Raw) from the
engine-studio checkpoint consumes mobile chrome; the array scene, Finished
state, and step 19/19 content match. Diff was ~5% pixels in chrome chrome only
(maxDiffPixelRatio 0.03). Not a silent regen of failing content.
