# AlgoVerse engine and Studio audit

Branch `codex/engine-studio`, started at the published commit `164b807`. `main` and the `v0.2.0b1` tag are untouched. Codex left this work uncommitted; nothing of it is on the remote yet.

## Inherited state

Codex had no commits. The working tree held an uncommitted semantic pass (Java attribution, decisions, scope, matrix cells, playback notes, layout) plus this audit, `benchmarks/engine/capture.py`, and `packages/trace/src/ir1/engine/motion.test.ts`. A Codex desktop process was still open, but the source files had not been written for about twenty minutes when this pass began. Work continued in this same branch. `test_algo.py` is a user scratch file and was not touched. Regenerated screenshots and benchmark result files were not committed.

Codex's own note: the first Java attribution fix could assign a mutation to the wrong call. The current `JavaTrace.java` records an `x.attribution` object (`unknown`, or `interval` with the suspension it was observed between). It does not claim a single causing statement when the debugger cannot see one.

## Tracker

| Workstream | Status | Evidence |
| --- | --- | --- |
| A. Tracer and attribution | PARTIAL | Java records observation versus an uncertain interval. Python and C++ attribution were not re-audited. Four new Java attribution tests passed (8 s). |
| B. Canonical protocol | PARTIAL | Existing IR. Attribution rides in the event `x` object. No schema change. Old recordings still play: the default grain is the previous semantic timeline. |
| C. Execution-step coverage | PARTIAL | `account()` classifies every event. Measured on three Python recordings (below). Dropped is 0 in every grain. Semantic mode still leaves scalar control flow off the scrubber; Detailed and Raw put it back. |
| D. Semantic intelligence | PARTIAL | Decisions, short-circuit, nested index, plus min/max assignments reconstructed from replayed numbers. A result is stated only when a later store agrees, or when no store was recorded because the value did not change. |
| E. Explanations | PARTIAL | A maximum that does not change is a Keep step with both operands. A Python loop condition uses the recorded jump polarity. A character read names the character. Map writes can still say "Set a value". |
| F. Variables and pointers | PARTIAL | An int that the cursor rules already accept is drawn as a pointer when it is assigned. No movement animation yet, and a pointer is attached only when there is a single list or a string. |
| G. Animation and structures | PARTIAL | Codex's motion tests. A heap is still drawn as a list until the first heap call, including when the panel is only a chip. |
| H. Studio | PARTIAL | Semantic / Detailed / Raw control. The scrubber keeps the event you were on. A failed fetch is "hub not running"; HTTP 404 is "recording gone". Not yet checked in a browser. |
| I. Performance | NOT STARTED | |
| J. Testing, packaging and CI | PARTIAL | Trace package 351/351. Architecture gate clean (105 files, 2 allowlisted exceptions). Studio typecheck clean. Hub-status unit test passed. Full Python suite, Playwright, wheel and remote CI not run for this pass. |

## Root cause confirmed for the step-count complaint

The engine's semantic plan keeps a step when a recognised operation touches a drawn structure, plus a few special cases (creation, calls, some pointer bindings). A `var.set` or a `line` that does not do that is still in the recording and is classified `filtered`. So 329 events and 18 steps can both be true: the events were not dropped, they were left off the scrubber. Raw grain gives each recorded event its own stop. That is a mode, not a larger default.

## Measured coverage (Python, this machine, 2026-12-15)

These are new recordings, not the Java sessions from the demonstrations. Dropped is 0 everywhere: every event is an anchor, grouped into a step, metadata, reconstruction, or filtered from the semantic scrubber.

| Program | Result | Events | Semantic | Detailed | Raw | Semantic filtered |
| --- | --- | --- | --- | --- | --- | --- |
| Jump `[2,3,1,1,4]` | 2 | 48 | 5 | 44 | 49 | 38 |
| Window `ADOBECODEBANC` / `ABC` | BANC | 326 | 50 | 323 | 327 | 273 |
| Farmland `[[1,0,0],[0,1,1],[0,1,1]]` | `[[0,0,0,0],[1,1,2,2]]` | 117 | 21 | 108 | 118 | 86 |

Jump index 2 is a semantic step: `farthest stays 4. i + nums[i] = 2 + 1 = 3, farthest is 4; max keeps 4.` The loop exit is a Detailed step: `right < len(nums) - 1 is false, so the loop ends.` No jump path is invented.

Window Detailed steps show `missing` moving 3 → 0 and `best` moving `""` → `ADOBEC` → `EBANC` → `BANC`. Semantic character reads name `A` through `B`. They do not yet draw the window span.

Farmland semantic steps read cells, compare the neighbours that cause a skip, and insert both groups.

## Next

1. Browser-check Detailed and Semantic on these three recordings, including grain switching at the same event.
2. Explain a map write with its key and old value, and draw a string window from the indexes already read.
3. Keep scalar loop bounds on the semantic timeline only when they change the range a pointer is showing.
