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
uninit locals. Do **not** force the structure engine merely because recognition
labelled a working list “array” (that stole `generic-squeeze` → structures).

All three Jump / maxscan / binsearch traces share `scene=structures` with an
array panel (Engine sole producer). Evidence: `evidence/jump-*-mid.png`,
`evidence/maxscan-*-mid.png`, `evidence/binsearch-*-mid.png`;
`dump-plans.mts` PARITY OK (ops/causal/rels/checkpoints).

Single numeric arrays use Engine steps + `arrayPresentationMeta` (legend only).
Graphs use Engine + `graphPresentationMeta`. Generic uses
`plan({ presentation: "generic" })` via thin `Engine.genericSteps` /
`analyseGeneric` adapters (shared state reconstruction, grain, indexed
`causalLoc` — not a second event loop). Generic keeps narration-bearing
compare/selection ops with marks cleared; it does not blank all recognition.

## Workstream status

| Stream | Status | Notes |
| --- | --- | --- |
| Cross-lang parity | pass (harness) | Regression harness (not proof): ordered decision sequences + operand values; endpoint bags; plan-level mutations. Limits: causal shape set unordered; non-decision density; rel timeline order |
| A. Unified engine | pass | Structure + generic share `Engine.plan`; generic keeps compare/selection narration; M2 planners deleted |
| B. Relationships / windows | pass | slice/while/for windows; `role=range`; Jump `l`/`r`; Studio strwindow evidence |
| C. Step planning grains | pass | Cap omitted includes current+tail (loop index); grain tests; recursive `npm test` |
| D. Animation primitives | pass | CAP_CELLS; contentViewBox; empty map/set muted rect; browser non-blank probes |
| E. CR-05/27 scans | pass | `atIndex` into causalLoc; next-store indexes in recognize/semantics; readsByLine |
| F. Plan dump harness | pass | `semanticParity.ts` + `dump-plans.mts`; content fingerprints; mutations vs acceptance contract |
| G. Held-out / broader visual | pass | `benchmarks/crosslang` + `heldout/`; Studio mid captures |
| H. Perf (broader) | pass | `evidence/perf-after.json`; Studio gzip ~162 KiB |
| I. CI | partial | Hub macOS cmdline via ps; Jump cursor+spans; BFS playback sampling; live FIRST_PAINT so latency gate sees real marks without raising timeout. Matrix pending this SHA |
| C# | deferred | out of scope; CI does not install SDK 10 |

## CodeRabbit

See `CODERABBIT.md` (all 28). CR-05/27 fixed; explainLoopLine while/for-only; coverage obj.free.

## Limitations

- Semantic parity is a **regression harness**, not a proof: it catches wrong operands, reorders, missing repeated decision ops, wrong endpoints, and wrong checkpoint contents under `crosslang`, but causal milestones remain an unordered shape set, and adapters may still differ in non-decision op / mark density and relationship timeline order.
- Generic presentation draws no structure panels/marks; it still narrates recognised compares/selections (and var.set Keep/Update). Structure-only ops (swap/visit/…) stay structure-scene.
- Step counts still differ across languages (OK per brief); sentences differ by source text.
- Windows/spans need more Studio coverage for string panels.
- Animation: empty secondary panels still reserve space (intentional seek stability).
- C# deferred by owner decision.

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch `cursor/engine-overhaul-a460`; draft PR → `codex/engine-studio` |
| mid | C# out of scope for this brief |
| mid | Parity via shared `argOids` binding + skip none Assign; not language `if` |
| mid | ArrayStage spans only evidence-backed windows, not all cursors min–max |
| mid | Do not force Engine when recognition has array but findArray correctly rejects non-numeric lists |
| mid | Recursive `find src -name '*.test.ts'` so nested engine tests run in CI |
| mid | BFS presentation is data-shape, not language: list-adj → `structures`; map+queue → `graph` (py/java/cpp) |
| mid | `unordered_map` of vectors: pair lvalues via `_Hash_node_base` size (DWARF Hash_node cast fails) |
| mid | Java ArrayDeque declared type → queue; scan applies mut replace snaps for findGraph |
