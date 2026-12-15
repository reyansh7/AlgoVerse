# AlgoVerse engine overhaul — engineering audit

Branch: `cursor/engine-overhaul-a460` (from `codex/engine-studio` @ `02e4f80`).
Draft PR: https://github.com/reyansh7/AlgoVerse/pull/5 (base `codex/engine-studio`).
Do not merge to `main`. Do not publish to PyPI.

## Owner decisions (this pass)

1. **C#**: out of scope for first release; keep skipped in CI; note only.
2. **Cross-language parity**: required. Fix at IR/engine root, not per-language special cases.
3. Priority: unified engine → relationships/windows → step planning → animation → CR-05/27 → plan-dump harness if it proves parity.
4. Testing: cross-lang suite + held-out corpus + broader visual/perf; full CI green.
5. Do not merge PR #5; owner merges.

## Recovery

| Item | Outcome |
| --- | --- |
| Cursor checkpoint | `02e4f80` recovered |
| Claude Fable | Not pushed; direction = unified plan dumps / attribution / statement semantics |
| Owner local patch | Not committed (scratch / machine timings) |

## Architecture

```
source -> adapter (Py/Java/C++) -> IR v1
       -> recognise() -> analyseScenes() -> Studio
```

**Competing planners (demonstrated failure):** for Jump Game II, Python/Java hit
`findArray` → `analyseArray` (bars). C++ vector arrived opaque on `frame.enter`,
bound later via `var.set`, so `findArray` missed it → **generic** (cells + `end = None`).
Same algorithm, different surviving computations.

**Root fix (language-neutral):** `scan()` treats `var.set` ref bindings like entry-arg
refs; `findArray` scores bound numeric lists. Generic skips narrating `{t:none}`
uninit locals. All three Jump traces now share `scene=array` (bars). Evidence:
`evidence/jump-*-mid.png` (C++ bars + `end → 0`); `dump-plans.mts` PARITY OK.

Scene selection for a single numeric array chooses **presentation** (bars via
`analyseArray`); multi-structure / grains use the structure `Engine`.

## Workstream status

| Stream | Status | Notes |
| --- | --- | --- |
| Cross-lang parity | pass (Jump) | Shared binding + none skip; bars for py/cpp/java |
| A. Unified engine | partial | Documented failure; single-array path consolidated; multi-structure Engine remains for richer scenes |
| B. Relationships / windows | partial | `discoverWindows` + live spans (array + engine); lifetimes = both ends in bounds |
| C. Step planning grains | open | |
| D. Animation primitives | open | |
| E. CR-05/27 scans | partial | indexes earlier; remaining scans TBD |
| F. Plan dump harness | pass | `packages/trace/scripts/dump-plans.mts` |
| G. Held-out corpus / broader visual | open | |
| H. Perf (broader) | open | import gate only so far |
| I. CI | partial | awaiting full matrix after pushes |
| C# | deferred | out of scope; CI does not install SDK 10 |

## CodeRabbit

See `CODERABBIT.md` (all 28). CR-05/27 still partial.

## Limitations

- Step counts still differ across languages (OK per brief); sentences differ by source text.
- Windows/spans need more Studio coverage for string panels in the M2 path.
- Full M2↔Engine consolidation for every grain not claimed complete.
- Held-out corpus and unfamiliar multi-program visual suite still open.
- C# deferred by owner decision.

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch `cursor/engine-overhaul-a460`; draft PR → `codex/engine-studio` |
| mid | C# out of scope for this brief |
| mid | Parity via shared `argOids` binding + skip none Assign; not language `if` |
| mid | ArrayStage spans only evidence-backed windows, not all cursors min–max |
