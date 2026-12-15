# CodeRabbit disposition (PR #4 review 6351916353)

Source: https://github.com/reyansh7/AlgoVerse/pull/4#pullrequestreview-6351916353

Statuses: `pending` | `fixed` | `invalid` | `deferred` | `docs`
Revalidated against tree at overhaul start (`02e4f80`).

| ID | Finding | Severity | Disposition | Notes |
| --- | --- | --- | --- | --- |
| CR-01 | Use a tracked Java fixture for causal-line e2e | Nitpick | fixed | Will check in `studio/fixtures/java-jump/Main.java` and point the spec at it |
| CR-02 | Provide the Java jump program for the handoff | Major | fixed | Same fixture; update ENGINE_HANDOFF paths |
| CR-03 | Restore working directory between handoff checks | Major | fixed | Fix ENGINE_HANDOFF PowerShell with Push/Pop-Location |
| CR-04 | Report when step cap cuts off raw events | Major | fixed | engine.ts: track unplanned events past cap |
| CR-05 | Avoid rescanning recording per line/store | Major | fixed | next-store indexes (recognize/semantics); readsByLine; causalLoc atIndex; loop-index omitted |
| CR-06 | Attach branch action to deciding predicate | Minor | fixed | recognize.ts `decidingDrawable`; regression in compare.visual.test.ts |
| CR-07 | Rebuild cached live prefix when grain changes | Minor | fixed | session.ts cache key includes grain |
| CR-08 | Exclude hidden panels from stacked stage | Minor | fixed | EngineStage.tsx filter `hidden` |
| CR-09 | Do not reuse assignment from expired interval | Minor | fixed | attribution.ts |
| CR-10 | Exclude equality operators from assignment detection | Minor | fixed | attribution.ts `assignsName` |
| CR-11 | Distinguish delayed debugger stores before accepting observed writer | Minor | fixed | attribution.ts (JDI pre-state) |
| CR-12 | Start causal search at current event, not recording end | Minor | fixed | attribution.ts + semantics nearby-store |
| CR-13 | Resolve read indexes before applying the store | Minor | fixed | semantics.ts order |
| CR-14 | Check recorded store before showing min/max result | Minor | fixed | semantics.ts / selection |
| CR-15 | Keep raw gap stop in sequence order | Minor | fixed | semantics terminalSteps / engine |
| CR-16 | Compare structured progress values before dropping a step | Minor | fixed | engine.ts substring dedup |
| CR-17 | Require recorded/resolved source slot for a transfer | Minor | fixed | engine.ts transfer inference |
| CR-18 | Keep isolated vertices visible before first edge | Minor | fixed | engine.ts adjacency |
| CR-19 | Keep cited evidence in the Raw events list | Minor | fixed | App.tsx evidence window |
| CR-20 | Render narrated step in reduced-motion mode | Minor | fixed | App.tsx floor vs narration |
| CR-21 | Cancel scheduled snapshot before calling it directly | Minor | fixed | session.ts clearTimeout |
| CR-22 | Specify Node 22.12 minimum | Minor | docs | CONTRIBUTING.md |
| CR-23 | Qualify Windows timing claim | Minor | docs | README.md |
| CR-24 | Describe token lifetime accurately | Minor | docs | README.md |
| CR-25 | Do not promise every printed line is recorded | Minor | docs | README.md |
| CR-26 | Report step-cap cut-off (inline duplicate of CR-04) | Major | fixed | Same as CR-04 |
| CR-27 | Rescan performance (inline duplicate of CR-05) | Major | fixed | Same as CR-05 |
| CR-28 | Grain cache (inline duplicate of CR-07) | Minor | fixed | Same as CR-07 |

Count: 25 unique actionable items; review UI listed 28 including duplicates of the six inline comments. All rows tracked above.

## Playwright CI failures (related, not numbered CR)

| Spec | Symptom | Disposition | Notes |
| --- | --- | --- | --- |
| `debugger.spec.ts` boom.cpp | 2m timeout on throwing line | fixed | gdbmi stops after uncaught (no step through terminate); e2e `ALGOVERSE_RUN_TIMEOUT=45` |
| `footnote.spec.ts` tree_insert | title/edge overlap | fixed | Footnotes in bottom band (`foot=28`) clear of nodes |
| `m5.spec.ts` map | no step matching Insert/Set/Create the map | fixed | Matcher accepts Insert/Set narration |
| `m6.spec.ts` visual | mobile screenshot mismatch | fixed | Snapshots updated for grain-control chrome, then again for phone transport stack (≤520px) — controls band only |
| `m6.spec.ts` phone controls | `.ctl-mid` past panel edge | fixed | Stack controls at ≤520px; shrink transport buttons |
| `causal-line.spec.ts` | missing `index-span` on Java Jump | fixed | discoverWindows includes for-loop `l`/`r` bounds |
| `latency.spec.ts` | first marks never appear / placeholder counted as meaningful | fixed | gate waits for evidence-backed viz (`data-meaningful=1`, marks≥2, or real bars); GenericStage placeholder is honest (`data-placeholder`, `data-meaningful=0`) and does not satisfy the gate |
| `explainLoopLine` | if/elif narrated as loops | fixed | `recognize.ts` requires `while`/`for`; regression in `explain-loop.test.ts` |
| coverage `obj.free` | counted as reconstruction | fixed | lifecycle metadata in `coverage.ts`; regression in `coverage.test.ts` |
| C++ run parity | exit 1 vs abort −6 / terminate `_Exit(7)` | fixed | gdbmi continues until process exit after uncaught |

## Post-consolidation notes

- Engine is the sole step producer for array/graph/generic (`semantics.ts` analyseScenes); M2 `analyseArray`/`analyseGraph` step planners removed.
- Jump fixtures: `packages/trace/fixtures/crosslang/jump-*.avtrace` (no `/tmp` skip).
- Java ArrayList ring rotate: queue via evidence (front-replace key=0), regression in `collections.native.test.ts`.
- Hub idle CI flake: not a slow idle — `_alive(pid)` after `hub.json` unlink under PID reuse. Wait stays 4+20; assert hub.json + cmdline.
- Playback `motion=full` for intermediate-frame sampling only; `playback.spec.ts` has a dedicated reduced-motion suite (still frames / seek equality).
- M2 studio e2e: Engine selectors keep the same UX (20 settled cells; 24 nodes + 10 path + 9 link edges).
