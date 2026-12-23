# Stage 2 defect ledger

Source: GrokBot Stage 2 report on `cb5bfd0cde7fb5d1a321d1833ec41b98e70a7bfa` (not stored in the repository).
Updated as work lands. "Independent" means GrokBot has re-run it on an immutable candidate SHA; nothing below is independently verified yet.
Status words: **open**, **fixed (local)** (fix and regression test in the branch, CI and GrokBot pending), **verified** (independent).

| ID | Sev | Layer | Reproducer | Root cause | Status at HEAD | Fix | Regression tests | Remaining |
|---|---|---|---|---|---|---|---|---|
| N-C2 | Critical | Tracer (C++/gdb) | `map<char,int*> m; m[ch] = new int(ch)` traced: `3 a NULL NULL`; LC212 small, LC208 small, LC460 small segfault | `note_blocks` evaluated a saved allocation target in the debuggee after the line ran; `operator[]` ran in the program | fixed (local) | 7d91ce6 `may-call-functions off`; later: setting is read back and tracing is refused if it is not `off`; targets evaluated only when read-only | `tests/test_cpp_observational_integrity.py` (10 programs: exact stdout, stderr, exit status vs untraced build); `test_cpp_source_expressions.py` | Original LC208/212/460 not run here (GrokBot workspace). Indexed allocations lose lifetime tracking (honest gap); recover through storage-based tracking. Audit done (see below): every evaluation reaches the debugger through one `evaluate()`; no inferior calls (`may-call-functions off`, read back) and no stores (`stores_into_program` guard) |
| CI-1 | Major | Studio e2e | `paging-breakpoints.spec.ts:67` "Step 1" vs "Step 2" on bd00c20 and 7d91ce6 | The test sampled the counter while Studio still animated to step 4 (three ArrowRight presses); GrokBot measured the same lag | fixed (local) | test waits for "Step 4" before sampling; the 25 s no-movement assertion is unchanged | same spec | re-run CI |
| N-C1 | Critical | Semantic narration | LC37 cpp normal, timeout | the budget sentence claimed the program kept running whatever the end | fixed (local) | `programFate()` in semantics.ts: kept running only after a return, stopped after a timeout, no claim otherwise; terminal step says the program was stopped | ir1.test.ts limits tests | not re-run on the LC37 C++ program |
| N3 | Major | Trace metadata / API | Java LC37 normal | program outcome and recording outcome are one field | fixed (local) | Analysis gains `program{outcome,exitCode}` and `recording{complete,termination,executionContinued}`; `complete`/`outcome` kept; Studio status line names the cause | ir1.test.ts | session.end itself is unchanged (additive contract) |
| N-J1 | Critical | Semantic engine | Java LC37: boolean table writes narrated "Visit a node" | one row that only ever set true made the whole grid a visited-grid | fixed (local) | a grid whose rows are ever cleared is never read as visiting | `structure-evidence.test.ts` reset-flag-grid (fails before) | a table that is only ever set stays a visited-grid on weak evidence; needs read-before-write evidence; Java run not re-recorded |
| N-V1 | Critical | Semantic engine | ADV52, CF580C, LC743/LC1192 cpp | `graphRoles()` numbered any grown list of node keys, including lists filled while the graph was built | fixed (local) | a list is an order only if its first growth follows the last change to the adjacency | `structure-evidence.test.ts` construction-then-walk (fails before) | Python fixture only; C++/Java traces not re-recorded; checker timing probe to re-run by GrokBot |
| N-G1 | Major | Layout | LC210, LC684 | any reciprocal pair was drawn as one undirected line | fixed (local) for LC210-type | undirected only when every link is answered; otherwise both arrows drawn side by side; API lists every arrow | directed-two-cycle (fails before) | Edge-list graphs (LC684) still show listed order as arrows: there is no direction evidence in an edge list; to be decided |
| N-G2 | Major | Semantic engine | ADV14, CF580C | unused index 0 row becomes node | fixed (local) | slot 0 with no edge in or out, while every other vertex has one, is padding | one-indexed-adjacency (fails before) | an isolated vertex 0 in a graph where everything else is connected would be dropped; dict-keyed graphs unaffected |
| D4 | Major | Engine/API | CF786B | API and drawing de-duplicated links differently; self-loops counted by the API only | fixed (local), unverified on CF786B | one rule for both (arrow key when directed, pair key when not); self-loops not claimed | directed-two-cycle API check | CF786B not re-run; self-loops are not drawn |
| N-C3, D14, D20, D21 | Major | C++ value reader | shared_ptr, typedef structs, heap pairs, unordered_map | coverage | open | | | |
| D12 (java), RC7 | Major | Scene composition | LC212/CF380C java: 50-60 panels; C++ word search: ~100 per-call `dr`/`dc` arrays crushed the answer list | one panel per object, never retired when the call returned | partly fixed (local) | objects held only by locals of a repeatedly called function are retired once nothing live reaches them; Studio pins group same-named panels (`List · dr ×9`) | `structure-evidence.test.ts` cpp-trie-search (fails before: 22 panels, 6 after) | Java LC212/CF380C not re-recorded; D12 narration parity (link sentences) open; C++ trie shows letters on edges with blank nodes; browser-checked on my own C++ word-search re-creation, not on LC212 |
| D18 | Major | Scene composition | Java sudoku: char board a 26 px chip beside three boolean tables | boolean tables outscored the board on size | fixed (local) on my own 4x4 Java re-creation | two-valued flag tables rank below structures with richer values (x0.4); narrow bool cells read T/F | `structure-evidence.test.ts` java-board-and-flag-tables (fails before) | GrokBot's 9x9 LC37 not run; browser-checked on my re-creation (labelled as such) |
| D19 | Major | Recognition | LC685 cpp / LC743 java graph never drawn | | open | | | |
| D8 | Major | C++ identity | LC212 cpp | blocked by N-C2 | unverified | N-C2 fixed; my own C++ word search (trie with map children, board DFS) now records complete with correct output and draws board, trie, call stack and answer list | cpp-trie-search fixture | original LC212 not run |
| D13 (cpp), D12 (cpp) | Major | C++ | blocked by N-C2 | | unverified | | | |
| D23 | Major | Performance | 9/10 large C++ timeouts; Java speedups from the 120 s budget | | open | | | |
| N-P1 | Minor | Performance | LC239 cpp 1.6x slower per line | | open | | | |
| N-U1, N-U2, RC8 | Minor | Studio / narration | | | open | | | |

## Independent review (code-reviewer, HEAD 4dcd24b) and dispositions

| Finding | Disposition |
|---|---|
| The GDB gate refuses GDB older than the first release with `may-call-functions` (MinGW 7.6.1 on PATH) | kept (fail safe); message now names the GDB and says to use GDB 8+; a debugger that gives no answer gets its own message. The toolchain GDB 18.1 is the one used |
| Order-label gating used the last adjacency mutation of the whole stream | fixed: growth up to the current step only; removals do not count |
| Flag-table demotion could demote a 0/1 input grid or an all-constant array | fixed: only tables with exactly two values that the algorithm writes |
| Grouped pin kept only the last panel and lost state as ids changed | fixed: group keyed by label, toggles all of its ids |
| `clears` too broad (any append disqualified a visited grid) | fixed: only a write of `false` clears |
| Padding slot 0 decided per state (can flicker as edges are removed) | open nit |
| `reachableFrom` allocates per new seq; closures/generators ignored by `perCall` | open nit |
| Refused size expressions drop allocation identity without a gap | fixed: a one-time `unsupported`/`objects` gap, so the recording is not complete (test: `test_an_allocation_that_cannot_be_followed_is_a_gap...`) |

## Observation-boundary audit (HEAD after b9bd106)

| Path | Finding | Disposition |
|---|---|---|
| C++ `-data-evaluate-expression` (one `evaluate()` helper, plus `$_siginfo` read) | calls could run user code; stores (`i++`, `x = 1`, `$v = 1`) would run in the debugger | calls: `may-call-functions off`, read back, refuse to trace otherwise. Stores: `stores_into_program()` refuses them inside `evaluate()` itself (also `<<=`, `>>=`); builder expressions with casts, templates and `->` are tested as reads |
| Source-derived text (allocation targets, sizes, released names, returns) | evaluated again at later stops | gated by `reads_only` / identifier-only patterns; unreadable targets now a gap |
| Pretty printers | would run Python in GDB | `auto-load off`; the tracer reads storage fields (`_M_impl`, ...) itself |
| Java (JDI) | possible `invokeMethod` / `toString` on the debuggee | none in the repo (`grep invokeMethod`); values are read from mirrors; existing `toString` test in `test_adapter_java.py` |
| Python (monitoring/settrace) | user `__repr__`/`__len__`/`__eq__` | documented and tested as never run (`failure.py`, `tests_gate/test_transparency.py`) |

## Packaging and value-capture probes (HEAD d862fb1, my own programs, not GrokBot's)

| Check | Result |
|---|---|
| `scripts/verify_wheel.py` (build wheel + sdist, clean venv outside the checkout, Node stripped from PATH, doctor, run, inspect, export, open) | VERIFY OK, `0.2.0b1` |
| `twine check --strict` | both files PASSED |
| sha256 `algoverse-0.2.0b1-py3-none-any.whl` | `80388a7af0aab5d2ff64324c4895cd3414e18809c606dcea07ae5c618a3a3514` (local build, working tree at d862fb1 plus this ledger) |
| sha256 `algoverse-0.2.0b1.tar.gz` | `a345c362db947668608536da42ea40c32bc2a303fe1327b5ce2d34589dba24df` |
| Publish workflow, target `dry-run` (uploads nothing) | dispatched on the branch (run 50138015206); result to be read |
| C++ `unordered_map<string,int>` counts, `shared_ptr<Node>` list, `typedef struct {..} Pair`, `pair<int,int>`: one program | traced complete, no gaps, stdout `2236` matches, links recorded. D20 / N-C3 are therefore **not reproduced** with these shapes; the Stage 2 originals still need to be run to close or keep them |

## Stage 2 follow-up (HEAD 88a49d5, my own programs; none run by GrokBot)

| ID | Result |
|---|---|
| N-C2 / indexed allocation | `p->next[c] = new T` over `std::map` / `std::unordered_map`: the entry is read from the container's own storage (`stored_in_map`, no `operator[]`), so the block is tracked and no gap is needed (the unseen `trie` program, which my first gap change had turned incomplete, passes again). Where only running code could say (user `operator[]`, a call in the target, a side-effecting size) the one-time `unsupported`/`objects` gap remains. Tests: `test_a_block_stored_in_a_standard_map_is_found_from_the_maps_own_storage`, `test_an_allocation_that_cannot_be_followed_is_a_gap...` |
| D14 | `std::tuple` elements (heaps and vectors of tuples) were raw GDB base-class text; now decoded from the `_Head_base<i,...>` layout, only when the declared arity matches and every element is a plain scalar (a test caught a 3-tuple read as a pair before the arity check). Tests: `tests/test_cpp_tuple_capture.py`. Tuples with struct elements stay as printed |
| D21 | `for (auto& kv : map<char,int*>)` was "not recorded": a pointer to a plain value made the whole pair unreadable. It is now a typed opaque value (`int *`), no target or address invented. Test in `test_cpp_tuple_capture.py` |
| D19 | An edge list (`vector<vector<int>>`) was not a graph in C++ because the parent array's writes arrive as whole-vector `replace`, not element `set`. The recognizer's "written node-indexed container" rule accepts both. Fixture `cpp-parent-edges`, test in `structure-evidence.test.ts` (graph absent before the change, 5 nodes / 5 edges after). The Stage 2 LC685 and LC743 programs are not run |
| D23 / throughput | Measured, not improved. One C++ stop is already one GDB round trip (follow-up queries pipelined); a 20,000-stop loop took 318 s (about 16 ms a stop), about 85 % of it waiting on GDB's own stepping, about 10-15 % Python parsing. `bare_type` (8.4 M calls) is now memoized: a small Python-side gain, not a throughput claim. A real gain needs a different mechanism (breakpoint-driven stepping or selective instrumentation), not started |
| N-G1 | decision recorded, not changed: an edge list's first-to-second order is the program's own record and an existing test asserts it; whether to draw edge lists without arrowheads is still open |

## Stage 2 follow-up 2 (HEAD 4e34435, my own programs and a UX audit by a subagent; none run by GrokBot)

| ID | Result |
|---|---|
| N-C2 regression (CI, Windows 3.12/3.13) | `test_a_counted_release_loop_keeps_the_last_values` failed on CI: my allocation gap treated any unreadable index as an `operator[]` hazard, and CI's debugger reads the target after the loop line, when `i` is out of scope. `stored_in_container` (replaces `stored_in_map`) now: a C array or pointer is never a hazard; an index that is out of scope is unreadable, not a hazard; `std::map`/`unordered_map` are read from their own storage; `std::vector<T*>` is read from `_M_impl._M_start`; any other class indexed by `operator[]` is the one case that raises the gap. Tests: `test_cpp_observational_integrity.py` (19 pass with `test_cpp_released_in_loop.py`), including a new vector case. CI on d2c2de7 was green on every job. |
| Narration (UX audit) | "Set slot 2 to 1" now names the list ("Set parent[2] to 1"), also for a C++ whole-list `replace` that changed exactly one slot; a Read of a collection field no longer prints `{…}` / `[…]` as its value. Tests in `structure-evidence.test.ts`. |
| Number display (UX audit) | An exact integer is never rounded to an exponent (`Integer.MAX_VALUE` showed `2.15e9`): its digits if they fit, else `INT_MAX` / `INT_MIN`. A cell whose label is shortened carries the exact value as a hover tooltip (`Mark.tip`). |
| Pointer markers (UX audit) | `int v = e[0], nd = d + e[1]` was read as one assignment, so `v`'s indexing made `d` (a distance) an index and drew `▲ d` under an unrelated list. The assignment's right-hand side now stops at a following declarator. Test on `java-adjacency-records`. |
| Variables tab (UX audit) | Instances showed as `[]`; now `Type {field: value, ...}`. |
| Tree, graph (UX audit) | Trie nodes whose only text is empty are drawn blank, not `""`; tree edge letters sit beside their links; pointer labels sit beside round nodes instead of over their child links; graph nodes are inset from the lane border; two-way arrows are spaced for both heads; links are drawn at 3:1 contrast. Checked in real Chromium screenshots (desktop). |
| Not changed, with reason | A third "changing list" band under the canvas (two layout tests deliberately keep read-only arrays compact: reverted). Mobile stage height (a taller stage pushed the play button out of the viewport and failed the m6 mobile check: reverted; mobile is deprioritised). Inspector drawer re-layout (needs the engine to be given the stage's real aspect ratio: open). `prefers-color-scheme` already honoured unless a stored or booted theme overrides it (audit finding not a defect). |
| Performance | `reachableFrom` no longer allocates per object (unmeasured). C++ throughput unchanged (see D23 above). |

## Independent code and security review (diff from b9bd106; reviewers are subagents of this session, not GrokBot)

| Finding | Severity | Disposition |
|---|---|---|
| Java: a thread started before the main breakpoint (static initializer) sends no ThreadStart event, so read skipping stayed on and missed its writes | Important | fixed: threads already running outside the JVM's own groups switch skipping off; the test fails without the fix (full reads recorded 11 values of the changing static, skipping 3) |
| C++: `push_back(new T)`, `return new T`, `f(new T)` register no block and raised no gap; after a release their addresses can be reused and freed memory read as live, with `complete: true` | Important | fixed: an allocation not stored as `name = new T` is remembered and becomes a gap at the first release (a program that never releases memory cannot reuse an address) |
| C++: `new T[0]` / `malloc(0)` raised a false gap; a vector store's index was read after the loop had moved it | Important / nit | fixed |
| Tooltips spelled booleans the Python way in Java and C++; cursor cut dropped names after a keyword argument; a holder name could come from a far outer frame; failed Java snapshot treated as heap-clean | nit | fixed |
| Recorded visit order uses whole-recording growth counts (`order += layer` can lose its numbering); every seen object is re-stamped after a gated Java stop; `int*` members are opaque with no gap | nit | open, recorded |
| Security: any `v*` tag on any commit could publish | Medium | workflow now refuses a tag not on `main`. Owner must also confirm the `pypi` environment has required reviewers and a tag ruleset |
| Security: newline in a `--stdin` file name reached GDB; `$_shell(...)`-style calls not refused; unbounded gzip; `javac` read a file name as an option; unbounded class-file method length | Low | fixed |
| Security: legacy viewer `POST /api/load-trace` needs no token; hub has no connection timeout; SSE framing trusts producer lines; build actions are tag-pinned, not SHA-pinned | Low | open, recorded |
| Parity: the Java launcher altered arguments with quotes or tabs and dropped empty ones; C++ delivered non-ASCII arguments as different bytes under the debugger | Important | fixed: Java passes them in an `@argfile`, C++ in the system code page (`tests/test_argument_parity.py`). GDB on Windows still refuses, with a message, an argument containing a double quote |
| C++: a variable declared in the body of a one-line loop showed a value before it was assigned and lost its last one, with `complete: true` | Important | fixed: not recorded, and the recording declares a gap (`tests/test_one_line_loops.py`) |
| C++: a one-line range-for (`for (int x : r) cout << x;`) records no value of `x` (shown as none) with `complete: true` | Important | fixed 2026-12-21: the variable is readable at the jump back (the stop before the jump is decided), including after the last body, and not before the first. Every stop on such a line is a turn; the first shows nothing. `tests/test_one_line_loops.py::test_cpp_records_every_value_of_the_variable_of_a_one_line_range_for`; C++ unseen benchmark 44 of 44 |
| C++: `return new T`, `f(new T)`, `push_back(new T)` leave a recording incomplete once any memory is released (common in tree inserts) | limitation | by design: the block address cannot be followed |
| Java: with a second thread, its calls were recorded on the main lane, so `main` showed as unwinding and being entered again, with `complete: true` (older than this branch's performance work; found by a failing dry-run job) | Critical | fixed: only the main thread is recorded and another thread is a declared `lanes` gap (`tests/test_java_read_skipping.py`). Recording other threads is not implemented |
| C++: a program with a thread printed nothing and exited 0 under the tracer (the worker ended while selected and the program was never resumed); the worker was also shown as called by `main` | Critical | fixed: a live thread is selected before running to the end; another thread stops the recording with a `lanes` gap; a program that starts threads always declares it (`tests/test_cpp_observational_integrity.py`). Recording threads is not implemented |
| Engine: a whole-dict `obj.mut replace` (what JDI records for a `HashMap`) read as one undifferentiated write, so Java's frequency count disagreed with Python and C++ | Important | fixed 2026-12-21: a snapshot that differs from the replayed dict by one entry is an insert, a write or a delete on that key (`dict-replace.test.ts`). `freq` Python and Java now agree on every dimension |
| Engine: a graph's self-loops were not drawn and parallel edges collapsed to one unmarked line, though `adjacency` had both | Important | fixed 2026-12-21: a self-loop is three segments on its vertex with the head; parallel edges are one line labelled `×n`. Adjacency (direction, vertex domains, isolated vertices, self-loops, parallel edges, matrix and edge-list forms) and the drawn marks are pinned in `graph-adjacency.test.ts` |
| Studio/engine: a seek cost the length of the list times the marks and the identity operations: 56% of a scrub in `itemIds` (called inside `marks.find` callbacks) and the rest copying the id list per operation | Important | fixed 2026-12-21: ids computed once per panel; identity operations apply in place on the copied checkpoint. 20,000-step scan over 10,000 elements: scrub of every 40th step 2,121 ms to 146 ms, worst seek 98 ms to 2.7 ms, 400 sequential steps 5,037 ms to 110 ms. Guard: `engine/seek-cost.timing.ts` (fails on the old code) |
| Graph limit: a list-backed graph whose vertex 0 is isolated while every other vertex has an edge is drawn without vertex 0 (slot 0 is treated as the padding of a table filled from 1) | limitation | open, recorded. The data cannot tell the two apart; the rule needs `n > 2`, no edge touching 0 and an edge on every other slot |

| Python: a program that starts a child process (`subprocess`, `os.system`, ...) that writes to the shared terminal had that output missing from the recording's Output tab, with `complete: true` | Important | fixed 2026-12-21: an audit hook notes the child and the recording carries a `gap` (`unsupported`, `events`) and is incomplete. Terminal output and exit status were already identical to the untraced run in Python, Java and C++ (probe: a child printing and exiting 3). Java and C++ children are not flagged: their output reaches the recording through the terminal stream (probe), but a child that bypasses it is unchecked |

| C++: a one-line range-for whose variable is a reference or pointer (`for (auto& e : rows) ...`), two loops on one line, or a body with `break`/`return` | Important | partly open. By-value variables on a line with one loop are recorded (see above). Two loops, or a body that can leave early, now declare a gap (`unsupported`, `values`) instead of silently losing a turn. A reference or pointer variable keeps the earlier stepping, which does not record it and does not declare it: reading it at the jump back bound it to a copy of the element and broke identity (`test_native_value_capture`) |

## Cross-language parity, the twelve sets (2026-12-21, after the corrective stage)

Recorded again with the current tracers (Python, Java, C++) and compared in `crosslang` mode, then each difference was traced to the events that cause it.

| Set | Finding | Class |
|---|---|---|
| freq | Java recorded the `HashMap` as whole-dict replaces, so no per-key operation: fixed earlier. C++ `counts[x] = counts[x] + 1` is a read and a write of one key on one line, Python's `counts.get(x, 0)` + store is a read then an insert | Java was a **defect, fixed**; the C++ difference is legitimate (different expression shape) |
| paths | C++ published every vector write as a whole-list `replace`, so the engine saw no write at all (31 steps against 40) | **defect, fixed**: a whole-list `replace` of the same length that differs in exactly one slot is that slot being written (`recognize.ts`); regression test in `structure-evidence.test.ts`, mutation-checked |
| bfs, bfs_map | The programs differ: Python marks visited in a `set` and uses a list or `deque`; Java uses `boolean[]` or a `Map<Integer, Boolean>`; C++ a `std::queue` or an `unordered_map`. A set add and a flag write are different operations | legitimate (different data structures) |
| jump | Python loops over `enumerate(a[:-1])`, a slice copy, so no cursor moves on `a`; Java and C++ index `a[i]` | legitimate (different program) |
| fib | Same 34 steps in each. Java's `main` has an empty `String[] args` list; Python's first call is `<module>`. The causal line list differs only in the entry line (`def fib(n):` against `public static void main(...)`) because the first frame belongs to a different entry construct | legitimate |
| alias | Python and Java record each constructor as a frame with its own field writes; C++ has no constructor frame and records the writes in `build`. Java also reports the JVM's field defaults (`v = 0`, `next = null`) as writes before the constructor assigns them | legitimate (the languages construct objects differently); the Java default writes are real state, not invented, but are not program statements |
| negative_scalar | Python and Java record `y = 4` and `z = 8`; C++ records them as `none` and then the return. The C++ source puts all three statements on one line, and the C++ tracer stops once per line, so it never sees the intermediate values. Nothing is invented: the value is unset when read | **limitation**, not fixed: statement-level capture inside one source line needs per-instruction stepping |
| strwindow | The narration is identical, 18 steps each: `left changes from 0 to 1`, `right changes from 6 to 5`, the same compares. What differs is source line numbers (the C++ program has `left++; right--;` on one line), `True` against `true`, and the order of the two initial writes (Python reports `right` before `left` for a tuple assignment) | legitimate (different source layout and language) |
| binsearch, maxscan, heldout-twosum | agree in every dimension | |

The committed fixtures under `packages/trace/fixtures/crosslang` were recorded on 2026-12-15 and 16 and are unchanged.

## Corrective stage after GrokBot's retest of 208e02e (2026-12-21), checked against the original bundle

GrokBot's bundle (`AlgoVerse-QA-rc-208e02e-bundle.tar.gz`, sha256 `565719da...3d1c`) was extracted and its programs were traced with the current tracers; the oracles were compared with the engine's analysis by `gcompare` (a script outside the repository). An earlier version of this section said the bundle was not on this machine and marked rows "fixed on substitute"; that is superseded. Dispositions: **fixed** (reproduced on the original, fix, regression test), **not a defect** (the oracle or my earlier reading was wrong), **limitation** (stated, not fixed).

| Finding | Original reproduced? | Root cause | Fix | Regression test | Limitation |
|---|---|---|---|---|---|
| N-C4 one-line range-for (five probes and controls) | yes, all five probes `complete: true` with wrong or missing values | a one-line `for (auto& x : v) body;` has one line stop; the tracer bound the loop variable once or not at all | the variable is recorded on every turn; aliasing a reference to the element it names; no gap is needed | `tests/test_cpp_one_line_reference_loops.py` (7); the original assertion in `test_native_value_capture.py::test_pointer_arrays_struct_arrays_and_reused_loop_names` is **restored**, no gap expected | |
| G3 ADV07, ADV46 (typedef, `shared_ptr` elements) | yes | the container reader read the typedef name, not the type; smart pointers printed as `_M_ptr` | typedefs resolved through the debugger; a smart pointer is a reference to its pointee | `tests/test_cpp_aliases_and_smart_pointers.py` (obsolete expect-a-gap test replaced) | |
| G3 ADV16, ADV54, LC1192 (maps, owned containers, string parameters, releases) | yes (small, normal, boundary all complete) | owned containers held by value and string parameters were not published; a released owner was kept | published with identity; a release ends the object | `tests/test_cpp_owned_containers_and_releases.py` (4) | LC1192 cpp `large` takes over 13 minutes of debugger time; not part of the graded inputs |
| G1, G4 CF786B logical edges | yes | the drawing and the API disagreed about direction and about which ids exist; mid-run ids came from a different graph than the final one | one model, `interpretGraph`; ids come from the final run, so every scene and the API use the same ids | `graph-model.test.ts` (drawn logical ids equal the reported ids, loops and multiplicity) | A graph at a size where only the neighbourhood of the active vertex is drawn says so ("N of M vertices") |
| CF786B 19 logical / 21 multiplicity, ADV14 normal 3/8 | checked against the program's own adjacency | | matches, small and normal | | The earlier note that called the oracle wrong (the "D4, G4 oracle dispute") is **withdrawn**: GrokBot compared logical edges with logical edges |
| N-G1, N-G2, N-G3 | yes | ghost vertex 0; self-loops with arrowheads in undirected graphs; edge lists drawn with arrows | direction and vertex set from `interpretGraph`; an isolated vertex 0 with no edge in a one-indexed list is omitted, and the note says so | `graph-model.test.ts`, `structure-evidence.test.ts` (contract rewritten, not weakened) | A real isolated vertex 0 is indistinguishable from an unused slot |
| D19 LC685 C++, LC743 Java, ADV12 | yes: none recognised a graph | C++ republished an unchanged vector after every line, which counted as a write; Java's `(neighbour, weight)` slot pairs and ADV12's two vertices with no edges had no rule | an unchanged republish is not a write; two-slot arrays of pairs are edges; no-edge graphs with vertices recognised | `structure-evidence.test.ts`; fixtures under `fixtures/regress` | |
| G7 visitation | yes (CF580C, ADV52 painted unrelated 0/1 arrays as visited) | any 0/1 array written after construction counted as visited | a vertex is visited only on causal traversal evidence: the array is written in a frame that takes that vertex from a work list or argument, or the work list pops it | `structure-evidence.test.ts` adds positive cases and adversarial negatives (unrelated flags; interleaved construction and traversal); `visitation-causal` fixtures | |
| G5 program against recording | yes | `outcome` conflated the program's end with the recording's | `analysis.program` and `analysis.recording` are separate | `ir1.test.ts` | |
| Empty panels (LC0037 and similar) | yes | 27 empty sets took full panels while the board was cramped | a panel whose structures are all empty and never filled before this step ranks lower and is retired to a chip | `idle-panels.test.ts` (2; fails without the rule) | |
| Cell labels over `+k` markers; wide lists | yes | windows were not bounded by what fits | bounded layouts, windows follow the active item, labels clamped in their panel | `layout-bounds.test.ts` (50 checks) | |
| C++ vector writes invisible (cross-language `paths`) | yes | a vector is published whole; the engine saw no per-slot write | a same-length whole-list replace differing in one slot is that slot's write | `structure-evidence.test.ts` (mutation-checked) | |
| Seek cost | yes | see below | list windowing computed width over every cell and probed every index for the focus; the drawn-note pass copied the mark list per panel | profiles below | |

### Seek-cost investigation (threshold 500 ms unchanged)

`seek-cost.timing.ts` times 300 seeks over a 6,000-element scan. CPU profile of the warm path, 208e02e against this branch before the fix: median 187 ms against 227 ms; the extra self-time was in `layout.ts` (list windows: 3,049 against 1,834 ms over the profile). After the fix the warm median is 159 ms against 170 ms and total profile time 7,190 against 8,432 ms. The cold single pass (first 300 seeks, as the test runs it) measured 205 to 238 ms on 208e02e and 256 to 288 ms before the second change; a sampled allocation profile of that pass showed 268.7 MB against 243.1 MB, with the difference in `draw` (18 MB against 0.3 MB) from a per-panel `marks.filter` copy. That was replaced by one pass without copies. The 500 ms gate failed in the full suite only under parallel load (it measured 570, 594, 645 and 673 ms while the other test files ran beside it, and 140 to 160 ms alone). The threshold is unchanged. The test is now `seek-cost.timing.ts`, run by `npm test` as its own step after the rest of the suite (`test:suite` then `test:timing`), so a wall-clock gate no longer competes with sibling test processes; nothing it measures or asserts changed. A drawn 6,000-element array is 2,000 bars per scene (`CAP_BARS`); at about 0.5 ms a scene that is allocation-bound, and the number of bars was not reduced.

### Deliberate test and contract changes in this stage

- Edge lists are no longer drawn with arrowheads (the data gives no direction); the API reports `directionKnown: false`.
- `tests/test_cpp_aliases_and_smart_pointers.py`: a test that asserted an incomplete trace for typedef elements was replaced, because the elements are now captured.
- `structure-evidence.test.ts`, "only a flag the program raised marks a graph node visited": the program in the test now supplies the traversal evidence it did not have; the assertion is the same.
- `test_native_value_capture.py::test_pointer_arrays_struct_arrays_and_reused_loop_names`: the original assertions are restored (no gap).
- `scripts/check-no-algorithm-branching.mjs` is unchanged and exits 0; recursion is keyed by `fid:line:qualname`.

### Browser playback of the original recordings (`studio/e2e/recorded-playback.spec.ts`)

Ten recordings from the bundle (Python, Java, C++) are played forward 24 steps, back to the start and by seeking, in the built Studio, with reduced motion and with full motion. The spec reports blank stages, overlapping labels, marks outside the stage, forward/back mismatches and the size of the drawing on the page.

| Finding (first run, 2026-12-22) | Root cause | Fix | Test |
|---|---|---|---|
| LC0037: seven different stage heights (442 to 547 px) while stepping | the stage is the flexible row between rows whose height depended on the step: the call-stack row appeared with the first frame and wrapped to two lines, and a two-line sentence or a second row of operand chips grew the narration | the call-stack row and the panel-chip row inside the stage (`zoom-tools`, which wrapped as panels appeared; the cause of the last 31 px steps) are one line of fixed height that scrolls sideways; the narration has a fixed height and scrolls inside. A long recording's page buttons, which arrive after its first page, sit in the timeline row, which has one fixed height | `recorded-playback.spec.ts` reports `sizes`; one size per recording is expected |
| CF786B: 10 label overlaps in the graph panel (`gw:` edge weights) | every weight sat at the midpoint of its edge, offset 12 px, whatever else was there | each weight takes the first free spot along its edge (either side, five positions, four distances), never over a vertex (a vertex counts eight times a label); a self-loop label tries positions above and beside it; beyond 160 marks the first spot is used (no scan) | `layout-bounds.test.ts` "edge-weight labels ..." on `fixtures/regress/weighted-graph.avtrace` (22 edges, loops, parallel links): 0 overlaps over every step; 267 with the old placement. Labels are placed after all edges are known, the longest first (one busy vertex left `×2 (17, 16)` with no free spot when short labels went first: 304 overlapping pairs over the 262 steps of CF786B, 0 with the order changed; 0 in the browser). A denser graph than these can still overlap |
| Full motion: forward and reverse disagree on a mark's role (`focus`/`idle`, `write`/`visited`) | the spec, not the Studio. A mark that keeps its place while its role changes looks settled before the animation has ended (`interpolate` flips the role at t = 0.5, positions unchanged). The spec took the hash after the position stopped moving | `settled()` waits for `data-p` to equal `data-step` | the spec |
| LC0037 reverse differs from forward (reduced motion) | the same stage resize: marks are compared in the drawing's units, but the height changed | see the stage-height row | the spec |

### Independent reviews of PR #6 (subagents of this session, read-only)

Code review (changes required, 12 findings) and security review (no critical or high; 1 medium, 7 low, 2 suspected). Dispositions:

| Finding | Disposition |
|---|---|
| `App.tsx` TS error (`step` possibly undefined) | fixed (`step?.fr`) |
| `weighted-graph.avtrace` fixture untracked; test claimed vertices but checked labels only | fixed: the fixture is added and the test checks labels over vertices |
| Weight-label placement cost grows with edges | fixed: beyond 160 marks the first spot is used without a scan |
| `layoutRow`/`layoutString` anchored on any non-idle role | fixed: `isActiveRole`, as the other layouts |
| The row note said "around the active one" for cells past the first 64 | fixed: the note says only the first 64 are windowed |
| `_UNRENDERED` module state could leak a gap into the next trace | fixed: cleared at the start of `trace_native` |
| `weak_ptr` followed to freed memory | fixed: only `shared_ptr` and `unique_ptr` are followed |
| The identical-replace and one-slot-replace rules applied to every adapter | fixed: C and C++ recordings only; a Python test shows a Python replace stays an operation |
| `algoverse call` and the legacy viewer started `python` with the working directory on `sys.path` | fixed: `-P` |
| Legacy viewer: negative `Content-Length` bypassed the body cap | fixed: 400 |
| A recording could set a list index of billions | fixed: an index beyond `max(len, 1,000,000)` is ignored |
| Graph larger than the panel recomputes positions from the active neighbourhood every step | **open**: vertices jump between steps in a graph of more than about 50 vertices |
| `layoutTree` past 64 nodes: note counts only placed nodes; an active node on the right is not found | **open** |
| C++ `priority_queue` pops are whole-vector replaces, so Dijkstra over one paints nothing visited; a 0/1 table written in a vertex-taking frame still reads as visited | **open** (heuristic; recorded as a limitation) |
| `caused` costs keys x pops per scene on very large graphs | **open** |
| Edge-list multiplicity in the API (both directions) and in the drawing (one) differ | **open** |
| ReDoS in `cursors.ts` loop-header regexes on a hostile source text | fixed: runs are bounded to 200 characters; the old pattern did not finish in 120 s on 20,000 `for(a=`; test in `hostile-input.test.ts` |
| Studio import has no decompression limit (Python has 512 MiB) | **open** |
| `algoverse inspect` prints recording strings raw (terminal escapes) | fixed: control characters other than the line break print as `?`; test in `test_cli_m7.py` |
| Hub URL with token printed to stderr/stdout when redirected | **open** |
| Home path and OS username inside committed fixtures and docs | **open** |
| Non-object NDJSON line or non-string version throws in `stream.ts` | fixed: the stream reports a problem; tests in `hostile-input.test.ts` |
| C compilers receive a script name as typed (`-x.c`, `@x.c`) | **open** (hardening) |
| A tree of nine nodes drew seven (CI `m4`/`m5` tree specs failed on `775b477` and `92c54d5`). The nodes were live: a column-width window added in `35bec86` left them out and said "7 of 9 nodes". `208e02e` drew all nine | fixed: a tree is drawn whole whenever no two circles of the smallest radius would touch; a binary tree's columns may be narrower than a circle. A link name that would cover a node or another name is moved, and in a two-link tree left out. Tests draw 9 and 15 nodes on every step (both fail on the old rule) |
| `python -P` kept the solution's own folder off the path too (a sibling import failed in `algoverse call`) | fixed: the solution's folder is added after the tool's modules are loaded; test in `test_cli_m7.py` |
| Before the first structure exists the stage said "Press Play ... to run the first statement" at any step | fixed: after step 1 it says no structure exists yet. `recorded-playback.spec.ts` now requires that a drawing, once shown, never goes blank (before: no blank after step 1, which a program that reads its input first cannot meet) |
| Narration area scrolls on narrow viewports; empty call-stack landmark; matrix column total capped; `for (... ? a[k] : 0 ...)` range-for regex | **open** (nits) |

### Re-run of the original bundle programs on the final tree (small input, every language)

60 recordings, all exit 0. 58 complete; `LC0239` and `LC0743` in C++ are incomplete with one declared gap (a local object of the program's own class, `Solution sol`, is not recorded). Every program with an expected `small.out` in the bundle printed it (27 of 27); where an earlier recording of the same program existed (34), stdout is identical.

### The bundle's trace-level assertions, rc 208e02e against this tree

One script, the same inputs (small, normal, boundary). It evaluates the kinds that can be read from a trace and the graph API; `visitation`, `container_states`, `removals`, `narration`, `rendered_values`, `structure_at`, `final_state_access` and `no_fabricated_read` are not evaluated by it and are left to the independent retest.

| Kind | 208e02e (bundle traces) pass / fail | this tree pass / fail |
|---|---|---|
| completeness | 82 / 16 | 97 / 1 |
| identity | 11 / 4 | 15 / 0 |
| var_final | 73 / 5 | 78 / 0 |
| output | 115 / 1 | 137 / 0 (more cases carry an expected output) |
| graph_model (with an edge list) | 51 / 3 | 51 / 3 |

Still failing: `LC0037` Java, normal input, stops at the 20,000-event budget and says so (the same on 208e02e); `LC0685` expects a directed graph from an edge list, and the engine reports the direction as unknown and draws no arrowheads, because an edge list alone cannot say it (`LC0684`, the undirected twin, has the same form). The same three `LC0685` cases are the three `graph_model` failures on 208e02e.

Coverage on the 116 recordings both have: complete 98 before, 113 now, none lost; events 60,211 to 60,204.

### Found by CI on `775b477`, and by the second review

| Finding | Disposition |
|---|---|
| Java unseen `exceptions`: exit 0 untraced, 134 traced, output differing (run 50908375639). An earlier run (50756821487) has the message: `JDWP cannot get thread local storage, JVMTI_ERROR_WRONG_PHASE(112)`, with the stack `attachThread → debugInit_reset → eventHandler_reset → stepControl_endStep → findThread` | **fix applied from the CI stack trace, not demonstrated against a reproduction**: the tracer holds the JVM at `VMDeath`, removes every request there, then detaches, so the agent has no step request to remove from a dead JVM. The Java tracer was unchanged from `208e02e`, so this predates the corrective commits. The old tracer did not abort in 1,683 local Linux runs (500 plain, 570 of which 490 had a delay before `dispose()`, 573 under CPU contention, 40 with the process kept alive after exit). The fixed tracer: 479 runs under contention and 300 of `exceptions`, all `return`, complete, output identical |
| A JVM that was killed or crashed sent no `VMDeath` and was recorded as `complete: true`, outcome `return` | fixed: outcome `detached`, a `detached` gap, `complete: false`; Linux test with SIGKILL. `halt`, `System.exit` and an uncaught exception are unchanged |
| `algoverse run path/to/sol.py` from another folder could not import a module beside the script, where `python path/to/sol.py` can (also on `208e02e`) | fixed: the script's folder is on the import path, for the run and for the trace `call` makes of a wrong answer; test in `test_cli_m7.py` |
| A divergence in the unseen benchmark left no evidence | the report now keeps both runs' output and any JVM crash log |
| Playback gate: a leading blank stage passed whatever the reason; the seek scene could count as drawn; size changes were only reported | the drawing must appear in the forward steps, a blank stage before it must say why, and the stage must keep one size. Whether a structure already existed during that blank lead is still not checked |
| Long recordings: the timeline row lost its landmark and the step range was a tooltip on a div | the row is a labelled navigation region when there are pages, and each button names the range |
| No test forces the `JVMTI_ERROR_WRONG_PHASE` race | **open**: it could not be forced |
| A JVM killed while the tracer reads a frame is recorded `tracer_error`, not `detached` | **open**, minor: it is still incomplete |
| A tree past the 64-node drawing cap reported the rest as "detached nodes not drawn" (95 attached nodes: "31 detached"), and could pick its window without the active node | fixed: reachability and the way to the active node are counted past the cap; the note says "N of M nodes". Test with 95 nodes |
| (Security review) with the script's folder on the path, a file there named like a module the recorder loads late (`heapq.py`, `secrets.py`) would have run | fixed: the folder is on the path only while the program runs, after the recorder's modules are loaded (live Studio's too); test plants eight such files in both modes |
| (Security review) the benchmark's divergence report could carry this machine's folders into a committed file | fixed: they are written as `<work>`, `<repo>`, `<home>` |
| `ENGINE_HANDOFF.md` holds a personal Windows path (on `main` already, not added here) | **follow-up**, outside this change |
| Recursion call tree: argument and return labels were drawn beside every node, over each other (found by playing the tree recordings; the same code on `208e02e`) | fixed: a wide node holds its name inside (with the return where both fit); beside a round node, text is drawn only where it covers no node and no other text, the running call first, then open calls, then the latest, and the running call is always named. A crowded round node's arguments are then not on the stage; its tip has them, and the call stack panel lists open calls. An existing test that looked for the name in a separate text mark now requires every drawn node to be named (`engine.panels.test.ts`) |
| Without `live=True`, `@trace` opens Studio when the program ends; if its events had not reached the hub 15 s after that, it said so and never opened it, and the rest of the trace was dropped. `latency.spec.ts` then timed out on `examples/m9/latency/sort_heavy.py` (1.39 million events, 196 MB): on the development machine, and in CI on `775b477` (run 50908437673). The live-send code had no difference from `208e02e`, so this predates the corrective commits | fixed, below. Sending that trace takes about as long as the old deadline (a probe on the development machine: 18.9 s live against 3 s without) |
| A variable's name beside a tree node at the right edge (`◂ self`) ran out of the Tree panel onto the next one (22 and 52 labels on the two tree fixtures, the same on `208e02e`) | fixed: it goes on the node's left there; test over both fixtures |
| The playback gate compared reverse steps by position, so a recording shorter than the steps it plays reported every reverse step as different (found with the `fib(4)` recording) | fixed: reverse starts at the recording's real end, and stopping short of the requested steps is only allowed there. The product was not at fault |

### Open, found by the animation audit (2026-12-22)

| Finding | Disposition |
|---|---|
| A list of query tuples of different lengths is drawn as a graph. On the Circular RMQ program, `operations` (nine queries and updates) becomes an 11-node graph, one node a `-4` delta, in the largest panel. `recognize.ts` (`adjacencyRows`) accepts rows of unequal length as neighbour lists without any sign the list is indexed by a node. Also on `95fa07c` and `208e02e` | fixed: rows of unequal length are neighbours only when the program walks them by node (`rowsAreWalked`). The same recording now draws no graph |

### Animation audit: every finding (2026-12-22)

"Test" means an automated test that failed on the old code or, for new behaviour, fails without it. Browser
verification of the final build is recorded separately, at the end of this section.

| # | Finding | Status |
|---|---|---|
| C1 | A list of queries drawn as a graph | fixed (tests); the original recording draws no graph. The review then found query and bucket lists with other shapes still drawn: see "Second review" below |
| C2 | Negative numbers drawn upward in bar views | fixed: bars hang below a zero line (test) |
| C3 | A pointer under a slot nothing points at | fixed: only a name that is itself the subscript, only under the list that call indexes, and for a list in a field only in the object the running frame names (tests) |
| C4 | A C++ stack kept showing "empty" after pushes | fixed: character containers are read exactly; a container that stops being readable is opaque with a gap (tests). Found while checking it: stale contents after `delete` and address reuse, also fixed |
| C5 | A doubly linked list drawn backwards | fixed: direction from the field the program walks, unless that field is named as the link back; otherwise both links and no "start" (tests) |
| C6 | Change chips compared two frames' locals | fixed (test) |
| H1 | Objects named after their first number | fixed: a plain object is named by its type (test) |
| H2 | The element read was never said | fixed (test) |
| H3 | Writes did not say which list | fixed, including a list held in a field (test) |
| H4 | No notion of an operation | fixed: cards by call and loop pass; Overview above 80 steps (tests) |
| H5 | Calls and returns were half of a recursive replay | grouped, not removed: they are steps inside cards. A function that never returns a value no longer says "returns None" |
| H6 | Every step lasted the same | fixed: pacing follows what a step does (tests) |
| H7 | A segment tree drawn as 32 thin bars | fixed: see "Trees kept in a list" below |
| H8 | Changes appeared under the next line's sentence | fixed: every change to the stage has a step on its line (test over every fixture) |
| H9 | Calls went missing without a call-stack panel | fixed (test) |
| M1 | Many steps change nothing in the drawing | partly: they pass quickly and fold into cards; they are still steps |
| M2 | Narration restates the source line | partly: reads and writes name the list and slot, and a test says the values it compared ("r < row is true (0 < 1)"). No sentence interprets what a condition means: the recording does not say (test) |
| M3 | Setup swamps the algorithm | partly: Overview folds it into cards |
| M4 | A C++ `map[key] = value` reads as two operations | fixed: both recorded states are one insert, told where the value is (test) |
| M5 | A recursive call did not show which node it was on | fixed (test) |
| M6 | Layout: repeated chips, overlapping labels, small call-stack text | partly: the second row of chips is labelled "Keep in view"; a call's arguments no longer run into its name, and a tree pointer no longer sits on the list under it (tests). Call-stack text is still about 9 px at 1440×900, and the drawing still uses part of the stage width |
| M7 | A return value stayed on screen | fixed (test) |
| M8 | Nothing between Semantic and Raw detail | partly: Overview adds a level above Semantic; Detailed is unchanged |
| M9 | Empty stage for the first steps | no change: Studio already says no structure exists yet |
| M10 | A back pointer narrated like a forward one | fixed: the sentence names the field (test) |

### Found by CI on `f0d213c`

| Finding | Disposition |
|---|---|
| Live delivery had a fixed 15 s deadline at exit (the latency row above) | fixed: the wait goes on while the hub keeps accepting events and ends after 15 s in which it accepts none. The first post, which carried the whole backlog in one call (120,040 events in the test), is now one batch of 5,000 like the others, so progress is visible while it is sent. `test_live_delivery.py`: a slow link delivers `session.end` and opens Studio (failed before the fix, the trace ending in a `var.set`); a stalled one is given up on, with the program's output and exit status unchanged. No time limit of the latency or seek gates changed |
| `test_skipping_reads_records_the_same_trace[threads]` failed on macOS in one of two runs of the same commit | a race in the test program: the second thread's writes were seen at whichever line the scheduler gave. The program now fixes the order with a lock, so they land inside one line that makes no call. With the tracer's two "another thread, skip nothing" assignments removed the new program fails and the old one passed, so the old test did not test this |
| `m6.spec.ts` visual evidence failed on Linux, both desktop themes (42,645 and 42,862 pixels, the same in all three jobs; limit 3 %) | intentional layout change and font difference, not a lost or wrong mark: the fixed-height narration and the one-row timeline move the drawing up and leave room under the sentence (also in the legacy `v0.x` view), and the old baselines were rendered with another machine's fonts, so the header and code panel differ too. Bars, values, colours and controls are the same. The two desktop Linux baselines are now the images CI rendered for `f0d213c`; `studio/src` is unchanged since. The mobile and Windows baselines and the 3 % limit are unchanged |

Local runs on the final source (Windows, 2026-12-22): Python 1070 passed, 9 skipped, 6 expected failures, 1 deselected; the deselected GDB load-failure test passes on its own with the toolchain GDB (`PATH` here has GDB 7.6.1). Engine 599/599. Studio type check and 334 tests. Java unseen 44/44. Browser suite 51 passed, 2 skipped, 1 failed (`latency.spec.ts`, above). Recorded playback in both motions passes on 15 recordings. CI results belong to the pushed commit and are not recorded here.

After the fixes for `f0d213c` (same machine): the Python tests that import the recorder, the hub or live Studio, 553 passed, 3 skipped, 135 subtests (the other Python tests were not rerun locally; CI runs the whole suite); the three live-delivery tests; `latency.spec.ts` on `sort_heavy.py` five times in a row (15 runs), all passed. Engine and Studio sources are unchanged since the runs above.

### CodeRabbit review of PR #6 (2026-12-22)

Each finding was checked against the current code. "Fixed" rows were reproduced by a test that failed first,
except where the row says otherwise.

| Finding | Disposition |
|---|---|
| A list-backed graph dropped vertex 0 and its edges in states before the end | fixed (`coderabbit-regressions.test.ts`) |
| A start vertex queued before its flag was raised never read as visited | fixed (fixture `causal-queue-first`) |
| Vertex names containing `>` were split | fixed |
| A narrow row drew three cells past its panel | fixed |
| A deep tree could show a subtree without the active node | fixed |
| A long string's note said "first 64 drawn" after the window had moved | fixed |
| A C++ string growing past the 200-character capture was not a write | fixed |
| Empty rows, a table and an unrelated work list were a graph | fixed: a row must be read at a vertex taken from a work list (fixture `unrelated-rows`) |
| The work-list check rescanned every event for every list | fixed: snapshots are gathered once. No test: the result is unchanged |
| A write past the captured items of a very long list was dropped | fixed up to index two million; a write beyond that is not drawn |
| A container reached by pointer kept its identity after `delete` and reuse | fixed (`test_cpp_held_containers.py`) |
| A pointer to a named container made a second object | fixed for containers read through this path (see the limitations below) |
| A failed reread of a container showed what it held before, with no gap | fixed: opaque, with a gap |
| Found while checking the fix above: memory deleted and reused by `make_unique`, with no `new` in the source, showed the deleted container's contents | fixed: library allocation calls count as allocations |
| `for (p : v) delete p->next;` marked every element of `v` released | fixed: said to be untracked; same for the counted loop |
| Pairs in maps and sets were opaque with a gap | fixed: the same text as in a sequence |
| The live link could be waited on for twice the stall window | fixed |
| The pair assertion accepted the old value | tightened; it passed as it was |
| The default step-budget test inherited `ALGOVERSE_MAX_STEPS` | fixed |
| The two-thread Java test ordered threads by sleeping | it now waits for the lock to be held and for the main thread to block |
| Recorded playback accepted marks half outside the drawing, ignored their height, and accepted a scene not yet fetched | tightened |
| The benchmark report carried a JVM crash log, environment included | fixed: header only; `--keep` keeps the whole log locally. Its test had no failing run first: the report builder was not a function of its own. The compiler and "no trace" failure lines carried local paths too; both are scrubbed |
| CHECKLIST said three graphs were unrecognised; the ledger says fixed | CHECKLIST corrected |
| WORKLOAD_TIERS did not say that windows stop at 64 items and 24 rows and columns | corrected |

Limitations found while checking these, not fixed:

- A container owned by a smart pointer is freed with no `delete` in the source, so a new one at the same
  address keeps the old object's id. Its contents are correct.
- A `vector<T*>` whose elements point to containers is recorded by position, as nested rows, not as the
  objects pointed to.

### Trees kept in a list (audit H7, 2026-12-22)

A list is drawn as a tree only when the run shows it: a statement stores into slot `k` something worked out
from two other slots of the same list, the same two every time, each child has one parent, a child was
worked out before its parent, at least three slots are parents and at least one child is one. No name and
no index formula is looked for (`index-tree.ts`). A node's span is shown only when the recursion passed
`(a, m)` and `(m+1, b)`, or `(a, m)` and `(m, b)`, to the calls for its children. A link appears at the step
that computed it. Tests: `index-tree.test.ts`, in Python, C++ and Java, with Fibonacci, an ascending in-place
compaction, a halves copy, a bit count on `i // 2`, coin change, a heap and an inconsistent slot as
lookalikes; removing any one of the three link rules fails them.

Not recognised, and drawn as the list it is:

- A parent worked out only from returned values (`t[k] = left + right`), and Fenwick trees.
- A node with one child or more than two read by the statement.
- An index given by a call (`t[left(k)]`), and a store that does not begin its statement
  (`if c: t[k] = ...` on one line).


### Second review of the corrective plan (subagents of this session, read-only, 2026-12-22)

Security review: seven findings about a recording handed to someone else (patterns built from recorded
names, searches that ran long, unbounded stacks and lists, a local path in the benchmark report). All fixed
(`hostile-input.test.ts`, each test failing before).

Code review: verdict "changes required". Each row below except the seventh was reproduced by a test that
failed first.

| Finding | Disposition |
|---|---|
| Query and bucket lists still drawn as graphs: `pre[r]-pre[l]`, `total(lo, hi, pre)`, `for s in groups[g]: score[s] += 1` | fixed: a row's value must lead back to the rows, and a record's two ends must be linked (`graph-evidence.test.ts`, lookalikes and positives in Python, C++ and Java wording; three recordings) |
| With two objects of a class, a pointer stayed under the first one's list | fixed: the subscript's path is resolved from the running frame (Python and Java) |
| Overview cards were made before gap and error steps, so it stopped short of the failure | fixed: cards are made of the steps shown; a gap or error is its own card with its own sentence (engine and browser tests) |
| After `yield`, the generator was still read as the running frame | fixed (test) |
| The hostile-input limit kept only 32 function names, losing graphs | fixed: calls are matched, then looked up by name (test) |
| A doubly linked list walked only by `prev` was drawn from its tail with "start" | fixed for a field named as the back link (test). A back link with another name, walked alone, still sets the direction |
| By reading only: a freed address may show the old object before the new one is found | not reproduced. Raw `delete` followed by reuse through `reserve` and `push_back` showed the live contents. Unchanged |
| A class statement was reported as a call: "last call Stack returned <cell>" | fixed (test) |

Recheck of those fixes (the same reviewer): verdict "changes required" again. Each was reproduced by a test
that failed first, except the last.

| Finding | Disposition |
|---|---|
| `other.cells[3 - i]` still put `i` under the other object's list: the path was followed, then matched by its last name | fixed: lines are read per definition, whole paths kept (`other-row` fixture) |
| Rows still drawn as graphs: a loop name reused, buckets flattened under it, offline queries over a prefix table, a bound checked with no write | fixed: each loop's names are its own; a table counts only where both ends of one row key it and it is written |
| Real graphs lost: an own call inside `max(…)`, `if (…)` or `sum(…)`, `dfs(p.first)`, `dfs(e[0])` | fixed |
| A matrix written from edges (`d[u][v] = w`) was no longer edges | fixed when it is filled both ways or closed over a middle vertex (`d[i][j]` from `d[i][k]` and `d[k][j]`). The first form of the rule was too wide: see the next table |
| A recording could make the link searches multiply | fixed: each set and their total are capped, and the program is read once per analysis |
| A generator resumed inside another function was not the running frame | fixed (`passed-gen` fixture) |
| A back link called `pre` still set the direction | fixed for `pre`, `prior`, `before`, `pprev` |

For the seventh finding above, one more attempt: a `delete` of a released `unique_ptr` followed by a
`reserve` that reused the block. The new pointer to it showed the new contents. A pointer left dangling keeps
the last contents seen through it, as designed. Not reproduced.

Third recheck: "changes required". Each was reproduced by a test that failed first.

| Finding | Disposition |
|---|---|
| A 400 KB source of long blank runs took half a minute to analyse | fixed: comments and strings are removed, spaces collapsed and line limits applied before any loop header is read; the source is read only when a list could be a graph. One cursor pattern that backtracked over blanks was also made unambiguous |
| A board written as `board[r][c]` and checked at `board[i][i]` was drawn as a graph | fixed: a matrix counts only when filled both ways or closed over a middle vertex |
| A comment at the margin, an unindented string, or a `}` in a comment or a literal ended a loop's scope; a list bound by an outer loop lost its name | fixed; each case in `graph-evidence.test.ts` is also run with these changes and keeps its verdict |
| `a[k]>a[best]` gave `best` no pointer | fixed |
| A cut call-stack tooltip put commas inside a quoted argument | fixed |
| Found while comparing drawings: adjacency rows built as `adj[e[0]].add(e[1])` had become four loose lists (introduced by the first graph fix) | fixed: two fields of one record are its two ends when linked both ways (see the recheck of the last fix) |

Not changed: `self.rows[r].cells[k]` gives `k` no pointer.

Final review of those fixes: "changes required". Each was reproduced by a test that failed first.

| Finding | Disposition |
|---|---|
| A 50,000-character string literal, a long word, or a long run of blanks after `while` or `charAt(` held analysis for seconds to minutes. The patterns predate this branch | fixed: the pointer searches read one blank for a run, no blank lines and at most 400 characters of a line; three patterns got a left boundary. Pointers and panels are unchanged on the 116 recordings compared |
| `by_team[rec[0]].append(rec[1])` followed by `sum(by_team[t])` was drawn as a graph | fixed, second form. The first form (rows that are added up are amounts) missed `enumerate` and C++ range loops and lost a graph walked with `min`; it is removed. Two fields of one record now count only when linked both ways, which is what `b4dfee2` drew |

Also found, unchanged from `b4dfee2`: that program draws a separate panel for each `rec` it loops over.

What the graph rule still cannot tell apart, because the source does the same thing for both:

- A list of lists that the program only builds from pairs, and never reads, is drawn as an adjacency list;
  buckets built and never read look the same.
- A list of pairs stored as `t[second] = first` is read as parents. Point updates written that way, with
  every value below the length of `t`, look the same.
- A graph whose edges are only counted (`deg[a] += 1; deg[b] += 1`) is now drawn as a list.
- A one-way adjacency list built from two fields of a record (`adj[e.first].push_back(e.second)`,
  `adj[edges[i][0]].add(edges[i][1])`) is drawn as lists unless the program's own reads show the graph.
- The same grouping written with unpacked names (`for team, score in records`) is drawn as a graph, even
  when the rows are then added up. It was so at `b4dfee2`; the source does not tell it from an edge list.
- A source with carriage-return-only line endings is read as one line by the pointer searches, so only its
  first 400 characters give pointers.
- A matrix whose indices are fields (`d[e[0]][e[1]] = e[2]`) is not read as edges, even with Floyd-Warshall after it.
- A matrix filled one way only (`g[u][v] = 1`) and never closed over a middle vertex in one statement is
  read as a list of coordinates, so its edge list is drawn as a list.

### What behaves differently after the corrective plan, and what is not covered

- A recording of more than 80 steps opens in Overview. Semantic and Raw are unchanged behind the selector,
  and `?detail=semantic` asks for the old default.
- A doubly linked list the program never walks is drawn with both links and no "start". One assertion in
  `structure-evidence.test.ts` changed to say so: the old one claimed a direction the recording does not show.
- Sentences changed: reads and writes name the list and slot, links name the field, a test says the values
  it compared, a returned value is said once. Anything that matched the old wording will not match.
- Other test changes are stricter or only remove timing: the C++ pair assertion now requires `[40, 5]`, the
  two-thread Java program orders its threads by waiting instead of sleeping, the default step-budget test no
  longer inherits the caller's `ALGOVERSE_MAX_STEPS`, and recorded playback checks more.
- A graph kept in lists is drawn only when a value taken from a row leads back to the rows, or the two ends
  of a record are linked (`graph-evidence.ts`). A program that does it some other way shows lists.
- C++ containers are read from libstdc++'s layout. GCC on Windows and Linux is tested; libc++ is not, and
  macOS skips the C++ tests (no usable GDB).
- A long list of numbers is drawn as bars. While every value is zero the bars are 3 px high and the panel
  reads as a dashed line (`st.lazy` in the `circular_rmq` recording).
- The browser specs that count single steps ask for `detail=semantic`. Their first full run after Overview
  became the default failed 17 tests on the step counter and card-sized moves. Later assertions in them then
  ran and passed. `paused-start` keeps the default address, and breakpoints run in both views.

### Local verification (2026-12-23, Windows, toolchain GDB 18.1)

| Check | Ran on | Result |
|---|---|---|
| Engine tests | the hang fixes | 1128 passed |
| Studio tests, typecheck, build | the hang fixes | 894 passed; clean |
| Browser suite, latency workloads included | `9cc05be` | 54 passed, 2 skipped |
| Recorded playback, nine Python, Java and C++ recordings, both motion settings | `9cc05be` | 0 reverse mismatches, 0 overlapping labels, 0 page errors; `java_medium` three more times, the same |
| `tests_gate` | `9cc05be` | 296 passed, 1 skipped, 6 expected failures |
| Unseen programs | `d7975fd` | 150/150 |
| Lint, algorithm-name gate, import-latency gate | `9cc05be` | pass |
| Python tests | before `9cc05be` | 1096 passed, 1 failed, 9 skipped, 6 expected failures. The failure picks an old `C:\MinGW` GDB from `PATH`, which the tracer refuses by design; it passes with the toolchain GDB. Run before the engine-only commits that followed |
| Drawings over 177 recordings, against `9cc05be` | the hang fixes | identical: every step, 13,147 sampled scenes, the panels |

Added later the same day:

- Overview playback of one Python, one Java and one C++ recording, both motion settings: every card forward
  and exactly backward, seeking by the scrubber, opening a card, no page errors. Run on the build of `9cc05be`.
- An earlier `java_medium` run of the step-by-step playback had a 0.2 px difference between forward and
  backward at steps 14, 17 and 18. It was not explained; four later runs did not show it.

CI results belong to the commit they ran on and are on the pull request.

### Security review of the changes after the second review (2026-12-23)

A read-only reviewer covered the source changes from `6805f9af` to `9cc05be`. No injection and no data
exposure found. Its hangs, each reproduced by a test in `hostile-input.test.ts` that failed first, on a
crafted recording of a few hundred KB or less:

| Finding | Time before | Disposition |
|---|---|---|
| A copy from a subscript that never closes, repeated, scanned the rest of the source from each line | 1.4 s for one list, and again per list | fixed: a subscript ends with its line |
| Every list that could be a graph read the source again (1,000 lists under one name; 2,000 under different names) | 26 s; 55 s | fixed: one answer per set of names, and at most 64 sets per recording |
| A wall of `@` lines was walked for every frame | 12 s | fixed: looked up once per definition, at most 64 lines |
| The window search tried every copied bound against every subscript | 8 s | fixed: matched word by word |
| Found on the re-check: a line number given as text skipped the 64-line limit | over 8 minutes | fixed: the walk counts its own steps |
| Found on the re-check: a header line of a million blanks, read once per frame | over 7 minutes | fixed: see the line limit below |
| Found while fixing that, and also in `main`: the pattern for the left side of an assignment cost the cube of a run of blanks | 26 s for 3 events on a 4,000-blank line | fixed: the pattern has no optional blanks beside its group |

Analysis now reads source lines through one function (`analysisLines`): nothing past the 2,000th character
of a line, and a run of more than 256 blanks is shortened. The source Studio shows is unchanged. Tests put
eight hostile shapes on every line of a recording; four of them hung before. Over 177 recordings, the steps,
the sampled scenes and the panels are identical to those of `9cc05be`.

A third check found more of the same class in patterns older than this branch. Each was measured first:

| Finding | Time before | Disposition |
|---|---|---|
| A `for` header with no colon and three runs of blanks | over 40 s for one event | fixed: each group starts on a character that is not a blank |
| `return ... if` with no `else` and runs of blanks | 143 ms per event | fixed the same way |
| Subscripts nested hundreds deep | 10 s and 1.4 GB for 30 events | fixed: reads are not looked for more than 16 brackets deep |
| Every write walked up the file for the start of its statement | about 60 ms per event | fixed: found once per line, and not traced past 1,000 lines |

**Not claimed: that a shared recording is safe to open.** The hangs found were fixed, but each round of
review found more, and a crafted recording may still hang analysis. The last round was not reviewed again.

Limits that follow from these fixes, and what is left:

- A source line is analysed only up to its 2,000th character. A cut line can lose reads, or misplace the
  end of a brace loop. Nothing marks that it was cut.
- Past 64 different sets of list names, a real graph is left undrawn as a graph, with no notice.
- One graph question about a source crafted to reach every limit at once can still take seconds. No such
  input was built or timed.
- Some patterns still cost the square of a line's length on every event, which matters only with tens of
  thousands of events.
- A very long chain of `(` after `if` could overflow the expression parser's stack. `analyse()` catches an
  error from recognition and draws the evidence without it; this input was not run.
- The fix for the whole class is a time limit that stops the analysis worker and says so. It must not fall
  back to the main thread, which is what a worker failure does today, and an exported page has no worker.
