# CodeRabbit disposition (PR #4 review 6351916353)

Source: https://github.com/reyansh7/AlgoVerse/pull/4#pullrequestreview-6351916353

Statuses: `pending` | `fixed` | `invalid` | `deferred` | `docs`
Revalidated against tree at overhaul start (`02e4f80`).

| ID | Finding | Severity | Disposition | Notes |
| --- | --- | --- | --- | --- |
| CR-01 | Use a tracked Java fixture for causal-line e2e | Nitpick | pending | Will check in `studio/fixtures/java-jump/Main.java` and point the spec at it |
| CR-02 | Provide the Java jump program for the handoff | Major | pending | Same fixture; update ENGINE_HANDOFF paths |
| CR-03 | Restore working directory between handoff checks | Major | pending | Fix ENGINE_HANDOFF PowerShell with Push/Pop-Location |
| CR-04 | Report when step cap cuts off raw events | Major | pending | engine.ts: track unplanned events past cap |
| CR-05 | Avoid rescanning recording per line/store | Major | pending | Indexes / bounded search in engine + attribution |
| CR-06 | Attach branch action to deciding predicate | Minor | pending | recognize.ts |
| CR-07 | Rebuild cached live prefix when grain changes | Minor | pending | session.ts cache key includes grain |
| CR-08 | Exclude hidden panels from stacked stage | Minor | pending | EngineStage.tsx filter `hidden` |
| CR-09 | Do not reuse assignment from expired interval | Minor | pending | attribution.ts |
| CR-10 | Exclude equality operators from assignment detection | Minor | pending | attribution.ts `assignsName` |
| CR-11 | Distinguish delayed debugger stores before accepting observed writer | Minor | pending | attribution.ts (JDI pre-state) |
| CR-12 | Start causal search at current event, not recording end | Minor | pending | attribution.ts + semantics nearby-store |
| CR-13 | Resolve read indexes before applying the store | Minor | pending | semantics.ts order |
| CR-14 | Check recorded store before showing min/max result | Minor | pending | semantics.ts / selection |
| CR-15 | Keep raw gap stop in sequence order | Minor | pending | semantics terminalSteps / engine |
| CR-16 | Compare structured progress values before dropping a step | Minor | pending | engine.ts substring dedup |
| CR-17 | Require recorded/resolved source slot for a transfer | Minor | pending | engine.ts transfer inference |
| CR-18 | Keep isolated vertices visible before first edge | Minor | pending | engine.ts adjacency |
| CR-19 | Keep cited evidence in the Raw events list | Minor | pending | App.tsx evidence window |
| CR-20 | Render narrated step in reduced-motion mode | Minor | pending | App.tsx floor vs narration |
| CR-21 | Cancel scheduled snapshot before calling it directly | Minor | pending | session.ts clearTimeout |
| CR-22 | Specify Node 22.12 minimum | Minor | docs | CONTRIBUTING.md |
| CR-23 | Qualify Windows timing claim | Minor | docs | README.md |
| CR-24 | Describe token lifetime accurately | Minor | docs | README.md |
| CR-25 | Do not promise every printed line is recorded | Minor | docs | README.md |
| CR-26 | Report step-cap cut-off (inline duplicate of CR-04) | Major | pending | Same as CR-04 |
| CR-27 | Rescan performance (inline duplicate of CR-05) | Major | pending | Same as CR-05 |
| CR-28 | Grain cache (inline duplicate of CR-07) | Minor | pending | Same as CR-07 |

Count: 25 unique actionable items; review UI listed 28 including duplicates of the six inline comments. All rows tracked above.

## Playwright CI failures (related, not numbered CR)

| Spec | Symptom | Disposition |
| --- | --- | --- |
| `debugger.spec.ts` boom.cpp | 2m timeout on throwing line | investigating |
| `footnote.spec.ts` tree_insert | title/edge overlap | investigating |
| `m5.spec.ts` map | no step matching Insert/Set/Create the map | investigating (likely narration wording) |
| `m6.spec.ts` visual | mobile screenshot mismatch | investigating (prefer code fix) |
