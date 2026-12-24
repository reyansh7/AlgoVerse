# Resolution ledger: the 55 findings against candidate `1166509`

Findings come from the independent QA report on PR #6. Its own ledger is unchanged.

"fixed" means fixed here with the named evidence. **No row has been verified independently yet.**

| Severity | fixed | partly | in progress | open |
|---|---:|---:|---:|---:|
| P1 | 6 | 6 | 4 | 0 |
| P2 | 2 | 1 | 0 | 23 |
| P3 | 1 | 2 | 0 | 10 |

| ID | Severity | Finding | Status | Commit or owner | Evidence and what is unchecked |
|---|---|---|---|---|---|
| L-01 | P1 | C++ GDB tracing times out on normal CP programs: 81/640 CP72 C++ cases hit the 60 s traced timeout with no … | in progress | 882ffa5 | Vectors read by address. 81 timed-out cases on Linux: complete 14 to 23, cut off by the budget 55 to 34; all exit with native output. 34 are still cut off (worst needs 1.5M line stops). docs/reports/L01_CPP_CENSUS.md. Not independently verified. |
| L-02 | P1 | Java tracing times out on 8 CP72 large cases (CF20C, CF242E, CF580D x2, CF979D, LC0023, LC0847, CF431C … | partly | e106bd1 | CF20C now exits 0 with native output and a timeout gap (was killed at 60 s with none); E19 now reports StackOverflowError like the native run. Only 2,040 events in 45 s; test_java_recording_budget.py |
| L-03 | P1 | Python tracer stops recording when --timeout expires but reports the recording as complete (outcome 'return', … | in progress | Python runtime specialist |  |
| L-04 | P1 | C++ records and narrates garbage values of out-of-scope variables as facts, and the values change between … | in progress | C++ tracer specialist |  |
| L-05 | P1 | Graph recognition depends on the input: LC1192, LC0847, LC0210, LC0743 are graphs on 01_sample but not on … | fixed | 7e03e4c | structure-kinds.test.ts; specialist: LC1192/0847/0210/0743, CF510C/461B are graphs on every input recorded (not every language on every input) |
| L-06 | P1 | C++ weighted graph built from std::tuple edges with structured bindings (auto [v, w, et] : adj[u]) is not … | fixed | 7e03e4c + C++ tracer commit | structure-kinds.test.ts, test_cpp_structured_tuples.py |
| L-07 | P1 | Python tracing changes program behaviour: a user script importing a pure-Python stdlib module shadowed by a … | in progress | Python runtime specialist |  |
| L-08 | P1 | Large tree silently omits live nodes: 25-node tree + 3 orphans recognized as 28 nodes, but only 15 circles … | fixed | 4a5e3c9 | engine/tree-omission.test.ts (failed before the fix); exported page checked by eye |
| L-09 | P1 | Single-line (minified) BFS collapses semantics while claiming completeness: Java 87 steps + [array, queue] -> … | partly | Java: this session; C++ open | Java: test_java_minified.py (failed before the fix); 30 events became 126 on the same program. C++ one-line programs not addressed |
| L-10 | P1 | False structure classification on non-graph data: FG4 dept-sales dict drawn as Tree; FG7 built-only buckets … | partly | 7e03e4c | FG4, FG7, LC0049 draw as maps/arrays. FN2 still a graph: a parent table filled and never followed is the same code as a pinned case |
| L-11 | P1 | CF474F Java segment-tree view is illegible: 3 panel headers overlap ('Tree in a list · tg', 'References · … | partly | 7e03e4c | reference-lists.test.ts; CF474F Java tmn/tcnt are plain lists now |
| L-12 | P1 | CF786B Python segment-tree graph: 'Graph · adj' header collides with the 'slot 0 has no edge…' note, … | partly | 4a5e3c9 | engine/graph-labels.test.ts; unlinked vertices still overlap in the exported page |
| L-13 | P1 | Shared recordings unsafe: crafted ~68 KB recording (1,000 events, 1,990-char lines with repeated 16-deep … | fixed | 7e03e4c | analysis-bounds.test.ts |
| L-14 | P1 | Quadratic analysis cost: dict/object/set replay is O(N^2) (10k dict inserts 10.1 s; 1k->8k: 178->5,579 ms) … | fixed | 7e03e4c | analysis-bounds.test.ts |
| L-15 | P1 | Analysis worker has no timeout/kill watchdog; worker.onerror and the 800 ms standalone-HTML boot timer fall … | partly | 67c161b | served page fixed (analyst.test.ts); exported standalone page waits for the standalone.py worker change |
| L-16 | P1 | Root 'npm run build:packages' fails ('No workspaces found: --workspace=@algoverse/player-embed'); committed … | fixed | bdfed43 + mode commit | npm run build:packages exits 0 and writes every dist file publishConfig names (run here on Windows; CI not run yet); stale tracked dist and embed scripts removed with the user's approval |
| L-17 | P2 | DSU-represented graphs never drawn as graphs (LC0684, CF1278D, all languages); LC1584 implicit graph never … | open |  |  |
| L-18 | P2 | Segment-tree / Fenwick recognition inconsistent: CF380C only Java primary is an index tree (Python/C++ flat … | open |  |  |
| L-19 | P2 | CF979D C++ trie not recognized (only call stack); Python and Java show a tree | open |  |  |
| L-20 | P2 | LC0146 C++ 01_sample shows the doubly linked LRU list as a Tree (03_typical shows linked list). Note: the … | open |  |  |
| L-21 | P2 | LC0543 binary tree on 03_typical (2-node chain) shown as a linked list in all 3 languages | open |  |  |
| L-22 | P2 | Stack/queue confusion: LC0020 Java ArrayDeque-as-stack drawn as Queue; LC0739 Java monotonic stack drawn as … | open |  |  |
| L-23 | P2 | C++ writes made inside a recursive callee attributed to the caller's call line: 137 steps across CF52C, … | open |  |  |
| L-24 | P2 | Narration names no container: 'Set slot 8 to (1, 1, 1)' — 11,385 steps in 133 traces (Java 8,001, C++ 1,862, … | open |  |  |
| L-25 | P2 | Panel duplication / explosion: 69/480 CP72 traces repeat panels with the same caption (CF380C Java a x10, b … | open |  |  |
| L-26 | P2 | CLI prints 'algoverse: Execution completed.' after C++ crashes (SIGFPE/SIGABRT/SIGSEGV: E08, E11, E14, E24) … | open |  |  |
| L-27 | P2 | Multi-file C++ programs fail to link under tracing (A24: undefined reference, single-file g++ only) while … | open |  |  |
| L-28 | P2 | C++ unordered_map 'need' unreadable (LC0076 C++, gaps=3); CONC-cpp-child leaks 15 glibc _IO_FILE internal … | open |  |  |
| L-29 | P2 | Panel title collides with viewport count note ('LIST · RECORDStems, 5 in view…') on both by_team false-graph … | fixed | 4a5e3c9 | engine/header-fit.test.ts; the reported probes have not been re-run |
| L-30 | P2 | LC0994 Java collapsed sliver-pill row overflows horizontally; 10 pills merge/overwrite each other | open |  |  |
| L-31 | P2 | LC0684 Python pointer triangles '▲ a'/'▲ x' overlap the digit 0 in REFERENCES · PARENT; no legend for circles … | partly | 7244688 | forest-gap.test.ts: list no longer under the pointer. A pointer under a node with a child still covers it (engine.ts) |
| L-32 | P2 | LC0141 C++ end state shows straight arrow 1 -> 2 with no cycle back-edge next to 'Standard output · true' … | open |  |  |
| L-33 | P2 | Live unchanged array (lazy = [0]*24) omitted from visualization even when read by print(sum(lazy)) | open |  |  |
| L-34 | P2 | Uncaught TypeError crashes on schema-invalid IR events missing snap/v (replay.ts:149, semantics.ts:237, … | fixed | 7e03e4c | validate.test.ts; 339 recordings on disk still load |
| L-35 | P2 | Hub: _evict() only at startup (unbounded sessions up to 512 MB each), unlocked byte-cap check, bool accepted … | open |  |  |
| L-36 | P2 | Legacy algoverse-viewer still shipped: /load needs no token, non-constant-time token compare, ACAO for … | open |  |  |
| L-37 | P2 | Silent truncation and caps in source-based recognition (analysisLines 2,000 chars, MAX_QUESTIONS=64 shared) … | open |  |  |
| L-38 | P2 | Field-name/syntactic heuristics (BACK_LINK, END) bypass check-no-algorithm-branching.mjs | open |  |  |
| L-39 | P2 | God modules: gdbmi.py 5,056 LOC, profiles.py 2,707, engine.ts 2,580, monitoring.py 2,352, JavaTrace.java … | open | scheduled after the correctness fixes |  |
| L-40 | P2 | CF706B py_alt 04_boundary Python tracing bottleneck: 121.0 s traced vs 0.0155 s native on idle machine (~605 … | open |  |  |
| L-41 | P2 | Java stress tracing 15-29% slower than 208e02e at identical coverage (CF380C +15.2%, CF438D +17.8%, CF474F … | open |  |  |
| L-42 | P2 | CF786B Java large records 13% fewer events (10,450 vs 12,030) within the same 120 s Java tracing budget | open |  |  |
| L-43 | P3 | False heap: CF1278F C++ 03_typical labels DP array nxt as Heap | open |  |  |
| L-44 | P3 | LC0049 Java semantic step points at synthetic lambda line 212 (source has 35 lines) | fixed | 00d079a | test_java_frame_lines.py (lambda reported at line 46 of a 35-line file before) |
| L-45 | P3 | JVM System.exit(42)/Runtime.halt(7) recorded as outcome=return, complete=True, gaps=0 (exit codes preserved); … | open |  | Probed: System.exit and halt are recorded as return with the right exit code, as C++ records exit(3). Outcome left unchanged; calltree panel not examined |
| L-46 | P3 | Low contrast on dark matrix/DP cells, truncated stdout (LC0037), raw 511 bitmasks without hint | partly | 934a1ae | contrast.test.ts computes every stage colour pair in both themes; LC0037 truncated stdout and raw bitmasks not addressed |
| L-47 | P3 | Awkward terminal narration ('so the loop continues' at final step of LC0146; 'i changes from 0 to 1' at end … | open |  |  |
| L-48 | P3 | Empty white stage during stdin/setup steps (Java/Python); LC0037 Python Overview first part blank; motion is … | partly | dbc3624 | call-stack-only steps now say why; the other blank steps are not re-checked |
| L-49 | P3 | Uncached analysisLines(text) in terminalSteps() | open |  |  |
| L-50 | P3 | Standalone HTML export regex depends on exact Vite minifier output | open |  |  |
| L-51 | P3 | Legacy v0 trace paths and legacy viewer not retired | open |  |  |
| L-52 | P3 | algoverse inspect exits 0 on corrupted/invalid/unsupported traces (6 fixtures) | open |  |  |
| L-53 | P3 | Shared-machine limitations (UID check Linux-only, token in stderr URL fragment, unauthenticated experimental … | open |  |  |
| L-54 | P3 | Large traces paged at 20,000 semantic steps (LC0037 py omits 254,910 from first page); analysis up to 11.5 s … | open |  |  |
| L-55 | P3 | Traced slowdown vs native 344-378x Java stress, 29,800-91,500x C++ stress; unchanged in magnitude from … | open |  |  |
