# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked` | `deferred`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean |
| No fabricated execution evidence | pass | none locals not narrated; transfer needs read evidence |
| Cross-language semantic parity | pass | Jump py/cpp/java → `array` bars; dump-plans PARITY OK; crosslang-parity.test.ts |
| Unified planner (scene=presentation) | partial | Single-array path shared; Engine for multi-structure/grains |
| Relationship lifetimes / string windows | partial | discoverWindows + liveSpans; engine win marks |
| Raw/Detailed/Semantic step honesty | unverified | |
| Animation quality (no giant LIST / blank) | unverified | Jump bars look populated |
| Causal source attribution | pass | unit + Java fixture |
| Unfamiliar-program generalisation (150) | pass | CI ground-truth (prior push) |
| Held-out corpus | unverified | |
| Required CI checks green | partial | re-run after this push |
| Packaging / clean install without Node | pass | CI wheel job |
| Perf before/after (broader) | partial | import only; tracing/analysis/memory TBD |
| C# | deferred | owner: out of scope |

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch from `02e4f80`; draft PR → `codex/engine-studio` |
| mid | C# deferred; parity via IR binding not language branches |
| mid | Plan dump harness only as parity prover |
