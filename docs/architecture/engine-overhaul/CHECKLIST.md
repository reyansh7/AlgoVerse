# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean at baseline |
| No fabricated execution evidence | partial | rule holds in code; cross-lang proof pending |
| Specialised labels only when scene matches | partial | array-vs-graph fix landed; corpus pending |
| Raw grain keeps all recorded events | partial | by construction; browser not re-proved |
| Oversized structure placeholders | partial | viewBox floor; browser re-check pending |
| Causal source attribution | partial | unit tests; Java fixture e2e pending CI |
| Playback mode / reverse / seek equivalence | unverified | |
| Cross-language semantic parity | unverified | |
| Pointer / relationship correctness | unverified | |
| Animation quality in browser | unverified | |
| Unfamiliar-program generalisation (150) | unverified | |
| Required CI checks green | fail | Playwright failures on PR #4 |
| Packaging / clean install without Node | unverified | |
| Perf before/after recorded | unverified | baseline import gate pass only |

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch `cursor/engine-overhaul-a460` from `02e4f80`; draft PR → `codex/engine-studio` |
| start | Fixture path `studio/fixtures/java-jump/Main.java` for Jump Game II |
| start | Owner scratch / timing artifacts not committed |
