# AlgoVerse engine overhaul — engineering audit

Branch: `cursor/engine-overhaul-a460` (from `codex/engine-studio` @ `02e4f80`).
Draft PR: https://github.com/reyansh7/AlgoVerse/pull/5 (base `codex/engine-studio`).
Owner brief: complete engineering overhaul (universal multilingual tracing + Studio).
Do not merge to `main`. Do not publish to PyPI.

## Recovery

| Item | Outcome |
| --- | --- |
| Cursor checkpoint | `02e4f80` on `codex/engine-studio` recovered |
| Claude Fable work | Not pushed anywhere; screenshot shows direction only: unified plan dumps across languages (`dump.mts`, `record.py`, `attribution.ts`, `statement.ts`, checklist). Treated as design hint, not recoverable code |
| Owner local patch | Text-only: `test_algo.py` (scratch Next Round–style input program), benchmark timings in `results.json`, HTML evidence. Not committed (scratch / machine-local timings) |
| Owner `Main.java` | Jump Game II fixture checked in as `studio/fixtures/java-jump/Main.java` |

## Architecture (current)

```
source -> language adapter (Py/Java/C++) -> IR v1 NDJSON
       -> analyse() (semantics.ts) -> Engine.plan (engine.ts) -> Studio
```

Scene selection chooses presentation. There is no algorithm-name branching
(`scripts/check-no-algorithm-branching.mjs`). Traces must not invent values;
any `gap` implies `complete: false` (C's documented exception aside).

## Baseline → after (this cloud agent, 2026-12-15)

| Check | Baseline | After |
| --- | --- | --- |
| `node scripts/lint.mjs` | PASS | PASS |
| Studio unit / IR tests | PASS (105) | PASS |
| `benchmarks/m7/gate.py --ci` | PASS (~7.6 ms import) | PASS (see perf) |
| Studio production build | PASS | PASS |
| Pytest (`REQUIRE_TOOLCHAINS=1`) | 22 fail / 834 pass (SDK 8 C# + load flakiness) | C# parity green with SDK 10 + Debug hook; leftover SIGINT passes in isolation |
| Playwright critical specs | FAIL on PR #4 (boom, footnote, map, m6 mobile) | boom / footnote / map / visual PASS locally; phone `.ctl-mid` overflow fixed |
| 150-program unseen / oracle | unverified here | CI green on this branch for oracle + all 150 shards |
| Wheel / pack | unverified | CI green |

## Decisions made without the owner

1. Branch name `cursor/engine-overhaul-a460` (cloud agent naming policy) instead of `dev/engine-overhaul`; PR targets `codex/engine-studio`.
2. Check in `Main.java` as `studio/fixtures/java-jump/Main.java` (not repo-root scratch) so CI can run causal-line e2e.
3. Do not commit owner `results.json` / PNG evidence / CRLF-only diffs.
4. Prefer fixing narration/engine over regenerating Playwright screenshots; update snapshots only with documented visual reason (m6 mobile grain chrome).
5. Defer full “unified plan dump across languages” tooling until attribution/semantics/Playwright are green; keep Fable’s direction as a follow-up for cross-language parity harnesses.
6. Fix CodeRabbit findings that are still valid against current code; document invalid/deferred ones rather than force-fitting.
7. Build C# `AlgoverseHook` as **Debug** (not Release) so netcoredbg does not print a Just My Code warning onto inferior stdout.
8. On ≤520px viewports, stack playback controls vertically so grain/speed selects cannot shove the transport cluster past the stage panel.
9. C#/file-based apps need **.NET SDK 10**; local agent installed 10.0.405. CI does not install dotnet, so C# adapter tests remain skipped there unless a runner already has SDK 10.

## Workstream status

| Stream | Status | Notes |
| --- | --- | --- |
| A. Tracer / attribution | pass | CR-02..05 + Java fixture; boom.cpp ends on throw locally |
| B. Unified engine / grains | pass | Cap reporting, indexes, progress dedup, transfers, vertices |
| C. Semantics / explanations | pass | Read-before-store, min/max store check, gap order, branch predicate |
| D. Relationships / cursors | partial | Evidence-backed paths improved; scan-range lifetime / string windows still open |
| E. Animation / Studio UX | pass | Hidden panels, reduced-motion, evidence window, grain cache, phone controls |
| F. Cross-language parity | partial | Same jump program visualised in py/java/cpp (evidence/); presentation still differs (bars vs vector cells) |
| G. Windows reliability | partial | CI windows matrix running; hub/path fixes already on base |
| H. Perf | pass | Import gate still green; no regression from index work |
| I. CI / packaging / visual | partial | Oracle/150/lint/studio/pack/perf green; await full Python+Playwright matrix after latest push |

## Visual verification

Jump Game II (`[2,3,1,1,4]`) recorded and opened in Studio (`autoplay=0&motion=reduce`):

| Lang | Mid | End | Notes |
| --- | --- | --- | --- |
| Python | `evidence/jump-py-mid.png` | `evidence/jump-py-end.png` | Array bars + causal sentence on `far = max(...)` |
| C++ | `evidence/jump-cpp-mid.png` | `evidence/jump-cpp-end.png` | Vector cells; early step still shows `end = None` (init timing) |
| Java | `evidence/jump-java-mid.png` | `evidence/jump-java-end.png` | Bars + `i` pointer; stack pills |

## CodeRabbit disposition

See `CODERABBIT.md` (all 28 rows).

## Limitations (honest)

- Fable’s unpushed code is gone; only a direction hint remains.
- Cross-language Studio presentation is comparable but not identical (scene choice still language/IR-shape dependent).
- C# needs SDK 10; CI does not provision it, so C# tests stay skipped on GitHub unless the image already has it.
- Rust `catch_unwind` handled-event detection and C++ string fidelity without pretty-printers remain environment-sensitive; both passed on re-run here.
- Relationship lifetime / string-window cursors not fully closed this pass.
- Deferred: unified plan-dump harness across languages (Fable direction).

## Playwright visual snapshot disposition (m6 mobile)

Updated `bubble-*-mobile-linux.png` only. Desktop snapshots unchanged.

Reason: intentional Studio grain control (Semantic / Detailed / Raw) from the
engine-studio checkpoint consumes mobile chrome; the array scene, Finished
state, and step 19/19 content match. Diff was ~5% pixels in chrome only
(maxDiffPixelRatio 0.03). Not a silent regen of failing content.
