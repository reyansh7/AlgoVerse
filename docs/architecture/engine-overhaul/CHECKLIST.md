# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked` | `deferred`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean |
| No fabricated execution evidence | pass | none locals not narrated; transfer needs read evidence |
| Cross-language semantic parity | pass | dump-plans compares scene + op kinds + causal lines + relationships + checkpoints; `--broken` must FAIL; crosslang-parity.test.ts (Jump fixtures under `packages/trace/fixtures/crosslang`, fail loud if missing) |
| Unified planner (scene=presentation) | pass | Engine is the sole step producer for array, graph, and generic; `arrayPresentationMeta` / `graphPresentationMeta` / `analyseGeneric` are presentation adapters only; scene=`structures` (+ array/graph panels) or `generic` |
| Relationship lifetimes / string windows | pass | discoverWindows (slice/while/for); liveSpans; engine `role=range` + `data-testid=index-span`; Studio capture strwindow-py-mid.png |
| Raw/Detailed/Semantic step honesty | pass | grain.test omitted/cap/extent; coderabbit-regressions |
| Animation quality (no giant LIST / blank) | pass | contentViewBox structure guard; CAP_CELLS; empty map/set draw muted rect; browser probes non-blank for paths/fib/freq/bfs/alias/strwindow |
| Causal source attribution | pass | unit + Java fixture; Jump for-loop window (`l`/`r`) for index-span |
| Unfamiliar-program generalisation (150) | pass | CI ground-truth jobs |
| Held-out corpus | pass | `benchmarks/crosslang/heldout/` twosum py/cpp/java; dump-plans PARITY OK |
| Required CI checks green | pass | Dijkstra drain + GenericStage + Engine consolidation + ArrayList FIFO→queue; re-check matrix on this SHA |
| Browser proof (unfamiliar py/java/cpp) | pass | `evidence/browser-proof/` mid/seek/reverse + `map_reach-py-seek-reverse.webm`; Java RingRotate FIFO→queue (recognize front-replace key=0 + plainEnds) |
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
| mid | Both BFS shapes consolidate into Engine (`structures` + graph panel); neighbour numeric rows must not steal M2 array via findArray |
| mid | Engine sole producer for array/graph/generic; deleted M2 `analyseArray`/`analyseGraph` step planners; presentation meta adapters only |
| mid | dump-plans semantic parity beyond scene; Jump fixtures committed (no `/tmp` skip) |
| mid | Java ArrayList front-replace+append rotates as queue (not heap) — evidence key=0, not name heuristics |
| mid | Cross-lang fixtures committed under `packages/trace/fixtures/crosslang`; parity test fails loud if missing |
| mid | JavaTrace drains stdout/stderr pumps fully (no 2s join cut-off) so oracle I/O cannot drop `#s`/`#r` under CI load |
| mid | GenericStage always exposes `data-testid` + a drawable chip so scalar_heavy latency never sees a blank first frame |
| mid | m6 mobile baselines refreshed for phone transport stack (≤520px), not content redraw |
| mid | ArrayDeque / deque declared types map to queue; scan keeps latest obj.mut replace snaps for findGraph |
| mid | C++ `unordered_map<K,vector<V>>` captured via node-base offset (Hash_node cast unreliable in DWARF) |
