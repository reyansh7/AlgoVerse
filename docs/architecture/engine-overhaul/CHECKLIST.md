# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked` | `deferred`

| Gate | Status | Evidence |
| --- | --- | --- |
| No algorithm-specific handlers | pass | architecture gate clean |
| No fabricated execution evidence | pass | none locals not narrated; transfer needs read evidence |
| Cross-language semantic parity | pass (harness) | Regression harness — not a proof. `diffSemantic(..., "crosslang")`: ordered decision sequences with multiplicity + operand values (`#…`), oid-normalized relationship endpoints (slot kept; density subset OK), identifier-normalized causal core, content checkpoints. Plan-level mutations (`mutateAnalysis`) before fingerprint extract. Remaining limits: causal is a shape *set* (not ordered); non-decision op density / relationship timeline order may still differ across adapters |
| Unified planner (scene=presentation) | pass | Generic is `plan({ presentation: "generic" })` — shared state apply, push, grain, indexed `causalLoc`. Generic keeps narration-bearing compare/selection ops (marks cleared; no panels). `Engine.genericSteps` / `analyseGeneric` are thin adapters only |
| Relationship lifetimes / string windows | pass | discoverWindows (slice/while/for); liveSpans; engine `role=range` + `data-testid=index-span`; Studio capture strwindow-py-mid.png |
| Raw/Detailed/Semantic step honesty | pass | grain.test omitted/cap/extent; coderabbit-regressions |
| Animation quality (no giant LIST / blank) | pass | contentViewBox structure guard; CAP_CELLS; empty map/set draw muted rect; browser probes non-blank for paths/fib/freq/bfs/alias/strwindow |
| Causal source attribution | pass | unit + Java fixture; Jump for-loop window (`l`/`r`) for index-span |
| Unfamiliar-program generalisation (150) | pass | CI ground-truth jobs |
| Held-out corpus | pass | `benchmarks/crosslang/heldout/` twosum py/cpp/java; dump-plans PARITY OK |
| Required CI checks green | partial | Hub idle: macOS `ps` cmdline + hub.json identity (4+20 kept). Jump: `data-cursor` + multi window spans. BFS: cx/cy sampling + Visit/Discover. Latency: live first-paint prefix (not a raised timeout). Full matrix pending this SHA |
| Browser proof (unfamiliar py/java/cpp) | pass | Re-verified on this SHA: `browser-proof` mid/seek/reverse (reduced) for map_reach + ring_rotate py/cpp/java; local `playback.spec` full-motion bubble/BFS + reduced-motion; NOTES.json non-blank |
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
| mid | Latency gate measures time to evidence-backed viz (`data-meaningful=1` / real marks), not placeholder chips; GenericStage keeps an honest loading chip with `data-placeholder` + `data-meaningful=0` |
| mid | m6 mobile baselines refreshed for phone transport stack (≤520px), not content redraw |
| mid | ArrayDeque / deque declared types map to queue; scan keeps latest obj.mut replace snaps for findGraph |
| mid | C++ `unordered_map<K,vector<V>>` captured via node-base offset (Hash_node cast unreliable in DWARF) |
| mid | Hub idle gate: measured exit ~4.27s with idle=4; CI flake was `_alive(pid)` after hub.json unlink (PID reuse). Keep 4+20; assert hub.json+cmdline (`/proc` Linux, `ps` macOS) |
| mid | Generic presentation shares `Engine.plan` (no independent event loop); grain + indexed causalLoc; `genericSteps` is a thin mapper |
| mid | Parity is a semantic regression harness: ordered decision milestones + values; plan mutations before extract; not a proof of cross-lang equivalence |
| mid | Generic retains recognised compare/selection narration (empty hl); does not blank all `rec.ops` |
| mid | C++ uncaught drain respects `ALGOVERSE_RUN_TIMEOUT` with short per-continue timeout (GDB 17 hang root cause) |
| mid | Playback `motion=full` only for intermediate-frame sampling; reduced-motion playback has its own e2e (still frames, ≤2 distinct samples, seek equality) |
| mid | M2 e2e asserts rewritten to Engine selectors without dropping UX: 20 cells+settled; 24 circles + 10 path-role + 9 link edges; Done/Finished narration |
