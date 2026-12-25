# Acceptance checklist

Statuses: `unverified` | `partial` | `pass` | `fail` | `blocked` | `deferred`

Re-assessed 2026-12-16 against the code, not against earlier reports; rows for invented values, iterations, parity, security, install and CI updated 2026-12-18.

| Gate | Status | Evidence / what is missing |
| --- | --- | --- |
| No algorithm-specific handlers | pass | `scripts/check-no-algorithm-branching.mjs` clean |
| No invented values or decisions | partial | Fixed and tested: wrapped negative index outside Python, stale totals, borrowed caller locals, offset-bound dimming (`loop-evidence.test.ts`, `review-findings.test.ts`). The `int t = f(3)` early `t = 0` did not reproduce on 2026-12-18. Known: C++ shows an uninitialised local as none (IR has no such state); an opaque `int*` member raises no gap |
| Every iteration recorded | pass | One-line counter loops and one-line range-for loops record each turn in Python, Java and C/C++ (the range-for variable is read at the jump back; `tests/test_one_line_loops.py`). A variable declared in a one-line loop body is not recorded and is a declared gap, so the recording is incomplete rather than wrong |
| Causal source attribution | partial | Python, Java, C/C++ report the statement that stored (`loc:statement`). Not covered: split statements rely on a text rule |
| Cross-language semantic parity | partial | 2026-12-21, current tracers and engine, `crosslang` mode, twelve sets. Defects found and fixed: Java `HashMap` snapshots (`freq`), C++ whole-vector replaces that hid every slot write (`paths`). Differences explained as legitimate: different data structures (`bfs`, `bfs_map`), a slice copy (`jump`), entry frame (`fib`), constructors (`alias`), source layout (`strwindow`). One limitation: statements sharing a source line are one C++ debugger stop (`negative_scalar`). See the parity section of `DEFECT_LEDGER.md`. The committed test checks maxscan only |
| One planner | pass | generic and structure scenes share `Engine.plan` |
| Relationships, iterators, ranges | partial | Loop position with repeated values, `lo/mid/hi`, range dimming and running totals are tested on the owner programs; general relationship lifetimes are not |
| Step honesty (caps, omissions) | pass | `grain.test.ts`, generic cap step (`review-findings.test.ts`) |
| Narration and visual-sync mutation testing | partial | Plan mutations per parity dimension exist (`semantic-parity.test.ts`); narration and drawn-scene mutations do not |
| Held-out / unseen programs | partial | 150-program ground truth checks output and trace shape, not semantics or narration |
| Studio: paused start, layout, phone | pass | `paused-start.spec.ts`, visual baselines, screenshots under `evidence/` |
| Animation quality | partial | Owner programs checked by eye. Still weak: large empty card around a one-row array, long Java lines wrap, `List.of()` shows as an opaque Java type |
| One canonical relationship model | partial | `interpretGraph` (graphModel.ts) is the one reading of rows, matrices and edge lists; drawing, narration and the API use it; edges have logical ids that the drawn marks carry (`graph-model.test.ts`). LC0685 C++, LC0743 Java and ADV12 are recognised (DEFECT_LEDGER D19). Open: an edge list does not say its direction, so LC0685 is drawn without arrowheads and reported as direction unknown |
| Visualization stays inside its panel | pass (substitutes) | `layout-bounds.test.ts` over every regression recording; screenshots in a real browser of 100-string, 108-item, 255-vertex recordings. Not checked: the original CF786B, LC0037 and LC0212 recordings |
| Workload tiers and budgets | pass (documented) | `WORKLOAD_TIERS.md`; C++ `ALGOVERSE_MAX_STEPS` tested (`test_cpp_step_budget.py`). Python and Java budgets are not configurable per run beyond `max_events`/`max_bytes`/`--timeout` and `ALGOVERSE_TRACE_BUDGET_S` |
| Reverse / seek determinism | pass | playback and m5 browser specs |
| Performance | partial | `packages/trace/scripts/bench-engine.mts`: scrub of a 20,000-step recording over a 10,000-element array 2,121 ms to 146 ms (every 40th step), worst seek 98 ms to 2.7 ms (2026-12-21). Trace capture, memory and frame time were not re-measured |
| Security review | partial | Independent subagent review of the diff from b9bd106: no Critical or High; open Low items are in the defect ledger |
| Clean install | pass | `scripts/verify_wheel.py` (offline install outside the checkout) on Windows and in CI; `twine check --strict` passes |
| Full CI matrix incl. Windows | pass | CI runs Ubuntu, Windows and macOS with Python 3.11 to 3.14; read the result on the candidate commit |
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

## Findings from the independent QA runs on `9b23414` and `d414009`

Each was re-created with a small program of our own. The QA runs' own programs and
traces are not on this machine, so none of these rows claims its files were replayed.
"Fixed" means a regression test on our re-creation passes; independent re-testing
of rows fixed after `d414009` has not happened.

| Finding | Status on this branch |
|---|---|
| Edge list drawn with invented nodes and edges; adjacency matrix likewise | fixed |
| Input pair list drawn instead of the adjacency built from it; edge direction | fixed |
| Weighted entry re-targeted when a weight equals a node id | fixed |
| Deque end narrated wrongly; Java removals folded into one | fixed for Python and Java. C++ did not reproduce; regression test added |
| Deque used as a stack drawn as a queue | fixed |
| Doubly linked list (LRU) drawn as a tree, with evicted nodes | fixed |
| Trie disconnected; child links not narrated; nodes named after their type | fixed |
| Analysis API says complete for a truncated recording | fixed |
| Graph metadata differs from the drawn graph | fixed: one reading of the graph |
| Nodes marked visited without the program marking them | fixed |
| Java "Read slot = None" before a store; unfinished void return | fixed |
| Matrix string cells shown as a quote mark and ellipsis | fixed |
| Java truncation emits returns that were never observed | fixed |
| Java analysis out of memory | fixed: independent measure 430-496 MB (was over 4 GB) |
| C++ member published as a global; one board drawn twice | fixed |
| C++ freed or removed objects lending their id to new ones | fixed for `new`/`malloc`, containers and frames. A dangling pointer, or a vector buffer reused by another allocator, can still share an id |
| C++ loops written on one line recorded once | fixed, up to a disclosed per-line turn cap |
| No graph panel for Java LC743 | not reproduced: our Dijkstra program draws one |
| Steps beyond the 20,000 cap cannot be browsed | fixed: the planner returns a page of steps starting anywhere, or the last steps, from the same pass, with scenes identical to an uncapped plan (tested). Studio: Next/Previous/Home/End cross pages; checked in a browser on a 60,003-step recording. Limits: a page costs a pass over the recording (about 9 s for End on 120,000 events, in the main thread of a standalone file) |
| Run to a breakpoint across pages | built: `c` and `Shift+C` plan the pages beyond the one in memory until a hit, and return to the start when there is none. Checked in a browser on a 60,004-step recording: forward 4.3 s over three pages, backward 2.9 s. Unit-tested; the return-when-none path is covered only by unit tests |
| D17 key arrays and maps collapsed to chips beside a graph | partly fixed: stage ranking counts what the algorithm writes, and two bands share the row under a canvas (four when none). A re-creation (my own, not GrokBot's) of a bridge-finding program now draws `disc` and `low` beside the graph; N-Queens draws all three sets. Per-vertex maps and a third written array still become chips. Not confirmed on GrokBot's programs |
| D18 Java char board collapsed | open: not reproduced; a written 9x9 matrix cannot be told from three boolean tables by write count |
| Parent/reference lists (union-find `parent`) drawn as a list, not a forest | built, generic: a list of positions in itself is drawn as the forest its entries make (with the list under it) when the recording shows a variable repeatedly set to the entry at its own previous value (at least 2 hops and 60 % of its steps) and an entry that names itself. N-Queens `board` and a rank list stay lists (tested). Seen in a browser on a union-find program. Limits: at most 64 nodes; Python-shaped evidence is tested, a C++ and a Java program of the same shape are not yet |
| Final state unreadable once the frames exit ("No active frame") | fixed: the inspector reads back to the last frame exit |
| Java debugger round trips | every local was read with its own request; they now go in one (`getValues`). A 3,000-iteration loop went from 33 s to 20-26 s, the recording identical. Library calls cost nothing extra (JDK classes are excluded from stepping). The rest is one debugger stop per statement, about 2.5 ms each |
| 258 s Java run | cause found with a re-creation of a segment-tree program (not GrokBot's): each stop read a 2-D static array a row at a time, and the run took 604 s traced against 0.2 s untraced. Now at most 128 arrays are read per stop (a gap says so) and tracing ends with a gap after 120 s (`ALGOVERSE_TRACE_BUDGET_S`), the program finishing untraced. The rest is the debugger's own stepping, about 6 ms a stop |
| C++ tracing time | measured against the commit before the C++ work, 5 interleaved runs each: quick_sort 5.35 to 6.31 s, dijkstra 6.54 to 6.94 s, merge_sort 7.77 to 8.64 s (+6 to 18 %). Cause: the Python side costs nothing; the time is the debugger answering lone queries (about 15 ms each on Windows, against almost nothing when queued with a resume). 22 stack-depth queries were sent alone after resumes that did not queue them. They now ride with the resume: 22 became 2, and quick_sort went from 5.4 s to 4.7 s with the recording identical apart from timestamps. Other programs not re-timed |
| Large playback passes 4 of 5 key checks | not re-measured |
| `vector<set>`, `vector<map>` in C++ | not recorded; disclosed with a gap |
| C++ `unordered_map` unreadable; range-for reference unreadable | not reproduced: both are recorded. A structured binding `auto& [k, v]` hid `v` (fixed) |
| Segment-tree layout, clipped infinity, panel explosion on large programs | open in part: per-record panels removed |
| Internal object ids in narration | not reproduced |
