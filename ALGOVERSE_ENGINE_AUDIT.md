# AlgoVerse engine and Studio audit

Branch `codex/engine-studio`, started at the published commit `164b807`. `main` and the `v0.2.0b1` tag are untouched. The transfer note is `ENGINE_HANDOFF.md`.

## Inherited state

Codex had no commits. The working tree held an uncommitted semantic pass (Java attribution, decisions, scope, matrix cells, playback notes, layout) plus this audit, `benchmarks/engine/capture.py`, and `packages/trace/src/ir1/engine/motion.test.ts`. A Codex desktop process was still open, but the source files had not been written for about twenty minutes when this pass began. Work continued in this same branch. `test_algo.py` is a user scratch file and was not touched. Regenerated screenshots and benchmark result files were not committed.

Codex's own note: the first Java attribution fix could assign a mutation to the wrong call. The current `JavaTrace.java` records an `x.attribution` object (`unknown`, or `interval` with the suspension it was observed between). It does not claim a single causing statement when the debugger cannot see one.

## Tracker

| Workstream | Status | Evidence |
| --- | --- | --- |
| A. Tracer and attribution | PARTIAL | Java records observation versus an uncertain interval. Python and C++ attribution were not re-audited. Four new Java attribution tests passed (8 s). |
| B. Canonical protocol | PARTIAL | Existing IR. Attribution rides in the event `x` object. No schema change. Old recordings still play: the default grain is the previous semantic timeline. |
| C. Execution-step coverage | PARTIAL | Semantic mode now keeps indexes, loop bounds, the returned scalar, and loop entry/exit, including a Java `while` that has no branch event. Pointers still do not move, and a string window is not drawn as a span. |
| D. Semantic intelligence | PARTIAL | Decisions, short-circuit, nested index, plus min/max assignments reconstructed from replayed numbers. A result is stated only when a later store agrees, or when no store was recorded because the value did not change. |
| E. Explanations | PARTIAL | A maximum that does not change is a Keep step with both operands. A Python loop condition uses the recorded jump polarity. A character read names the character. Map writes can still say "Set a value". |
| F. Variables and pointers | PARTIAL | An int that the cursor rules already accept is drawn as a pointer when it is assigned. No movement animation yet, and a pointer is attached only when there is a single list or a string. |
| G. Animation and structures | PARTIAL | Codex's motion tests. A heap is still drawn as a list until the first heap call, including when the panel is only a chip. |
| H. Studio | PARTIAL | Semantic / Detailed / Raw control. The scrubber keeps the event you were on. A failed fetch is "hub not running"; HTTP 404 is "recording gone". One Java playback was checked in the rebuilt Studio: the unchanged maximum is `Keep` on the `Math.max` line. Reverse, seek, and mode switching were not checked. |
| I. Performance | NOT STARTED | |
| J. Testing, packaging and CI | PARTIAL | Trace package 359/359 after the grouping change. Hub security tests 17/17. Studio production build succeeded and was copied into the ignored `_studio` directory. Full Python suite, benchmarks, wheel, and remote CI were not run for this checkpoint. |

## Root cause confirmed for the step-count complaint

The engine's semantic plan keeps a step when a recognised operation touches a drawn structure, and also when an index, a loop bound, or the returned scalar changes, and when a loop starts or ends. Other source events stay in the recording and are classified `filtered`. Raw grain gives each recorded event its own stop, plus the Finished sentinel, which is why a 48-event recording has 49 raw positions. That extra position is not an event.

## Measured coverage (this machine, 2026-12-15)

Dropped is 0 in every grain. The Python rows are recordings of independent implementations. The Java row is `Main.java` in the repo root, the Jump Game II program from the original report. The 49th and 76th raw positions are the Finished sentinel.

| Program | Result | Events | Semantic | Detailed | Raw |
| --- | --- | --- | --- | --- | --- |
| Python jump `[2,3,1,1,4]` | 2 | 48 | 20 | 44 | 49 |
| Python window `ADOBECODEBANC` / `ABC` | BANC | 326 | 146 | 323 | 327 |
| Python farmland | `[[0,0,0,0],[1,1,2,2]]` | 117 | 45 | 108 | 118 |
| Java jump `[2,3,1,1,4]` | 2 | 75 | 26 | 65 | 76 |

Python jump's semantic timeline now includes the initial bounds, both range moves (`left`/`right`), both jump-count updates, the scan index, the candidate that stays 4, and `right < len(nums) - 1 is false, so the loop ends`. Java's timeline includes `l`, `r`, `jump`, `farthest stays 4` at index 2, and `r < n - 1 is false, so the loop ends`. No jump path is invented.

A map overwrite now says which key changed and what it changed from, when the recording shows a single entry difference. The string window is still not drawn as a span, and pointers do not move.

## Landed on this branch, not a completed gate

The Java jump recording now plays as an array scene. At the unchanged maximum, Studio highlights `farthest = Math.max(...)` on line 13, the operation title is `Keep`, and the sentence is `farthest stays 4. i + nums[i] = 2 + 1 = 3, farthest is 4; max keeps 4.` The browser check is `studio/e2e/causal-line.spec.ts` against the rebuilt `studio/dist` (screenshot `studio/test-results/java-jump-keep.png`). `l = r + 1` is highlighted when `l` becomes 3.

`Inspect edge`, `Visit node`, `Discover node`, and `Build path` are used only when the scene is a graph. An array read says `Read`, an assignment says `Assign` or `Update`. Repeated stores of the same variable are not merged into one sentence, so six increments of one counter stay six steps.

`studio/scripts/check-dist.mjs` converts the dist URL with `fileURLToPath`, so a space in the path is not left as `%20`. The hub no longer sets `DETACHED_PROCESS` together with `CREATE_NO_WINDOW`. Traced programs and debugger children are unchanged. `tests_gate/test_security_hub.py`: 17 passed.

A small engine scene is no longer scaled until a short title fills the stage. The index span still runs from the leftmost cursor to the rightmost, so `farthest` stretches it past the scan range. The source pane still wraps a long line. These are open.

## Next

1. Draw a scan range from the loop bounds, separate from other cursors. Draw a string window and a matrix coordinate the same way.
2. Browser-check Semantic, Detailed, and Raw at the same event, including reverse and seek.
3. Trace Java farmland and minimum window, then equivalent Python, Java, and C++ programs on this same commit.
4. Do not mark a product gate verified. Do not merge or publish.
