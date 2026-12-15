# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked` | `deferred`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean |
| No fabricated execution evidence | pass | none locals not narrated; transfer needs read evidence |
| Cross-language semantic parity | pass | dump-plans PARITY OK for maxscan/binsearch/fib/paths/bfs/bfs_map/freq/alias/strwindow/negative_scalar/heldout-twosum; crosslang-parity.test.ts |
| Unified planner (scene=presentation) | pass | One Engine path for multi/special/grain-on-structure; M2 array for single numeric; M2 graph for map+queue BFS (all langs); list-adj BFS → Engine `structures`; specialPanel matrix bypass without stealing LRU generic |
| Relationship lifetimes / string windows | pass | discoverWindows (slice/while/for); liveSpans; engine `role=range` + `data-testid=index-span`; Studio capture strwindow-py-mid.png |
| Raw/Detailed/Semantic step honesty | pass | grain.test omitted/cap/extent; coderabbit-regressions |
| Animation quality (no giant LIST / blank) | pass | contentViewBox structure guard; CAP_CELLS; empty map/set draw muted rect; browser probes non-blank for paths/fib/freq/bfs/alias/strwindow |
| Causal source attribution | pass | unit + Java fixture; Jump for-loop window (`l`/`r`) for index-span |
| Unfamiliar-program generalisation (150) | pass | CI ground-truth jobs |
| Held-out corpus | pass | `benchmarks/crosslang/heldout/` twosum py/cpp/java; dump-plans PARITY OK |
| Required CI checks green | partial | C++ exit parity + windows + m6 mobile baselines fixed this push; awaiting matrix |
| Packaging / clean install without Node | pass | CI wheel job (prior) |
| Perf before/after (broader) | pass | evidence/perf-after.json + Studio captures |
| C# | deferred | owner: out of scope |

## Decisions log

| When | Decision |
| --- | --- |
| start | Branch from `02e4f80`; draft PR → `codex/engine-studio` |
| mid | C# deferred; parity via IR binding not language branches |
| mid | Plan dump harness only as parity prover |
| mid | generic-squeeze must stay generic; remove findArray-missed Engine force |
| mid | Queue/stack panels must not bypass wantsStructureScene (LRU stays generic) |
| mid | BFS split is shape-based and language-independent: list-of-lists → `structures` in py/cpp/java; dict/map+queue → `graph` in all three (`bfs_map`) |
| mid | m6 mobile baselines refreshed for phone transport stack (≤520px), not content redraw |
| mid | ArrayDeque / deque declared types map to queue; scan keeps latest obj.mut replace snaps for findGraph |
| mid | C++ `unordered_map<K,vector<V>>` captured via node-base offset (Hash_node cast unreliable in DWARF) |
