# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean |
| No fabricated execution evidence | pass | attribution/transfer honesty fixes + unit coverage |
| Specialised labels only when scene matches | pass | array-vs-graph; map Insert/Set matcher |
| Raw grain keeps all recorded events | pass | by construction + cap reporting |
| Oversized structure placeholders | partial | viewBox floor; browser re-check via jump evidence |
| Causal source attribution | pass | unit tests + Java fixture e2e |
| Playback mode / reverse / seek equivalence | partial | m5 seek specs green locally |
| Cross-language semantic parity | partial | jump py/cpp/java evidence; presentation still differs |
| Pointer / relationship correctness | partial | blocked transfers without read evidence; lifetimes open |
| Animation quality in browser | pass | evidence/ screenshots; stage populated |
| Unfamiliar-program generalisation (150) | pass | CI ground-truth aggregate green on this branch |
| Required CI checks green | partial | lint/studio/oracle/150/pack/perf green; Python+Playwright awaited after latest push |
| Packaging / clean install without Node | pass | CI wheel job green |
| Perf before/after recorded | pass | import overhead median 5.07 ms after (gate PASS; baseline was ~7.6 ms on earlier audit) |

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch `cursor/engine-overhaul-a460` from `02e4f80`; draft PR → `codex/engine-studio` |
| start | Fixture path `studio/fixtures/java-jump/Main.java` for Jump Game II |
| start | Owner scratch / timing artifacts not committed |
| mid | m6 mobile snapshots updated for grain chrome only |
| mid | C# stderr hook built Debug to preserve stdout parity |
| mid | Phone controls stacked ≤520px instead of weakening the overflow test |
| mid | Visual evidence stored under `docs/architecture/engine-overhaul/evidence/` |
