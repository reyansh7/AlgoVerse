# CodeRabbit dispositions

The 28 findings come from the PR #4 review. Each was checked against the code on 2026-12-16 (at `76f2325`),
not taken from earlier reports. Also found outside the 28 and fixed: the step grain did not reach generic scenes.
Line numbers are those of the checked commit.

# CodeRabbit dispositions, verified against the working tree

Source: PR #4 review 6351916353 (PR #5 has 0 review comments). Tree: HEAD 76f2325 plus uncommitted edits by someone else (engine.ts, recognize.ts and others changed while this ran; line numbers may drift).
Paths: `ir1/` = packages/trace/src/ir1/. "X" ids are findings missing from the numbered table in CODERABBIT.md.

The 28 = 4 major inline + 2 minor inline + 1 nitpick + 1 outside-diff + 20 "additional". CODERABBIT.md's "CR-26..28 are duplicates, 25 unique" is wrong: CR-01..25 plus X1, X2, X3 make 28 distinct.

| ID | Claim | Verdict | Evidence | Smallest fix (still valid only) |
|---|---|---|---|---|
| CR-01 | Java e2e needs a tracked fixture | fixed | studio/fixtures/java-jump/Main.java (tracked); studio/e2e/causal-line.spec.ts:37 | |
| CR-02 | Handoff lacks the Java jump program | fixed (stale prose) | ENGINE_HANDOFF.md:144-145; lines 45 and 57 still describe a root Main.java | |
| CR-03 | Handoff commands do not restore cwd | fixed | ENGINE_HANDOFF.md:133-143 | |
| CR-04 (=CR-26) | Step cap cuts raw events without saying so | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |
| CR-05 (=CR-27) | Rescans per line and store (visits must not quadruple when the loop doubles) | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |
| CR-06 | Branch action attached to the wrong predicate | fixed | ir1/recognize.ts:685-710; compare.visual.test.ts:99 | |
| CR-07 (=CR-28) | Cached live prefix ignores grain | fixed (see note 2) | studio/src/session.ts snapshot(): cache guard compares analysedGrain | |
| CR-08 | Hidden panels take stacked slots | fixed | studio/src/EngineStage.tsx:97-115 | |
| CR-09 | Assignment reused from an expired interval | fixed | ir1/attribution.ts:64-66 | |
| CR-10 | `==` detected as assignment | fixed | ir1/attribution.ts:21 | |
| CR-11 | Delayed debugger store takes the wrong writer | fixed for current Python/Java/C/C++ producers (static check) | attribution.ts:43; JavaTrace.java beginSample sets the store location to the frame\'s last line (commit e3f21c9, with test_adapter_java.py changes); gdbmi.py:2913-2914 does the same for C/C++. Recordings without `loc:statement` still say `x = 2` for a first store (probed). Native tests not run |
| CR-12 | Causal search starts at recording end | fixed | attribution.ts:54, 87; callers pass the index | |
| CR-13 | Read indexes resolved after the store | fixed | recognize.ts:646. Probe of the finding\'s case (`nums=[2,9,8]`, `i = max(nums[i], i)`): store step says "nums[i] is 2, i is 0", no read of index 2 or value 8; cursor shows the new index |
| CR-14 | Min/max result shown without a confirming store or completion | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |
| CR-15 | Gap stop appended out of order | fixed | ir1/semantics.ts:419-433 | |
| CR-16 | Progress de-dup drops real changes | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |
| CR-17 | Transfer inferred without a source read | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |
| CR-18 | Isolated vertices vanish before first edge | fixed | ir1/engine/layout.ts:481-483 | |
| CR-19 | Cited evidence missing from Raw events | fixed | studio/src/App.tsx:473-477 | |
| CR-20 | Reduced motion renders the wrong step | fixed | App.tsx:316-319, 618; EngineStage `still(sb)` with to = si | |
| CR-21 | Pending snapshot timer not cancelled | fixed | studio/src/session.ts, start of snapshot() | |
| CR-22 | Node 22.12 minimum | fixed | CONTRIBUTING.md:18 | |
| CR-23 | Windows timing claim | fixed | README.md:221-223 | |
| CR-24 | Token lifetime | fixed | README.md:343-344 | |
| CR-25 | "Every printed line" promise | fixed | README.md:310-312 | |
| X1 | explainLoopLine narrates `if` as a loop | fixed | recognize.ts:1081 | |
| X2 | Ignored obj.free counted as reconstruction | fixed (counted as metadata, not "unsupported" as suggested) | ir1/engine/coverage.ts:22-23 | |
| X3 | Multi-line `if (` comparisons recorded one line early | fixed (was still valid) | `packages/trace/src/ir1/review-findings.test.ts` | |

Counts (28): 22 found fixed, 6 found still valid and fixed with regression tests, 0 rejected.

Notes (not counted):
1. Outside the 28: semantics.ts:622 calls `analyseGeneric(stream)` without `opts.grain`, so Detailed/Raw does nothing on generic scenes.
2. PR 5 head equals local HEAD (76f2325). The uncommitted diffs in engine.ts, recognize.ts, App.tsx and EngineStage.tsx do not contain the cited fix code, so the "fixed" rows are in the PR. Probes ran on the working tree.

Checks run: `npm test` in packages/trace, 424 pass, 0 fail (working tree). Probes: scratchpad probe.mts, probe2.mts, probe3.mts. Not run: Python, native adapters, Playwright.
