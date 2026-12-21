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
| Studio/engine: a seek cost the length of the list times the marks and the identity operations: 56% of a scrub in `itemIds` (called inside `marks.find` callbacks) and the rest copying the id list per operation | Important | fixed 2026-12-21: ids computed once per panel; identity operations apply in place on the copied checkpoint. 20,000-step scan over 10,000 elements: scrub of every 40th step 2,121 ms to 146 ms, worst seek 98 ms to 2.7 ms, 400 sequential steps 5,037 ms to 110 ms. Guard: `engine/seek-cost.test.ts` (fails on the old code) |
| Graph limit: a list-backed graph whose vertex 0 is isolated while every other vertex has an edge is drawn without vertex 0 (slot 0 is treated as the padding of a table filled from 1) | limitation | open, recorded. The data cannot tell the two apart; the rule needs `n > 2`, no edge touching 0 and an edge on every other slot |

| Python: a program that starts a child process (`subprocess`, `os.system`, ...) that writes to the shared terminal had that output missing from the recording's Output tab, with `complete: true` | Important | fixed 2026-12-21: an audit hook notes the child and the recording carries a `gap` (`unsupported`, `events`) and is incomplete. Terminal output and exit status were already identical to the untraced run in Python, Java and C++ (probe: a child printing and exiting 3). Java and C++ children are not flagged: their output reaches the recording through the terminal stream (probe), but a child that bypasses it is unchecked |

| C++: a one-line range-for whose variable is a reference or pointer (`for (auto& e : rows) ...`), two loops on one line, or a body with `break`/`return` | Important | partly open. By-value variables on a line with one loop are recorded (see above). Two loops, or a body that can leave early, now declare a gap (`unsupported`, `values`) instead of silently losing a turn. A reference or pointer variable keeps the earlier stepping, which does not record it and does not declare it: reading it at the jump back bound it to a copy of the element and broke identity (`test_native_value_capture`) |

## Cross-language parity, the nine sets that differed (2026-12-21)

Re-recorded with the current tracers (Python, Java, C++), then compared in `crosslang` mode. Five of the nine were explained with evidence; four were not.

| Set | Finding | Class |
|---|---|---|
| freq | Java recorded the `HashMap` as whole-dict replaces, so no per-key operation | **defect, fixed** (above). Python and Java agree; C++ still differs in relationships because `counts[x] = counts[x] + 1` is a read and a write of one key |
| bfs, bfs_map | The programs are not the same: Python marks visited in a `set` and uses a list or `deque`; Java uses `boolean[]` or a `Map<Integer, Boolean>`; C++ a `std::queue` or an `unordered_map`. A set add and a flag write are different operations | legitimate (different data structures) |
| jump | Python loops over `enumerate(a[:-1])`, a slice copy, so no cursor moves on `a`; Java and C++ index `a[i]` | legitimate (different program) |
| fib | Same operations (34 each). The checkpoint fingerprint finds Java's empty `String[] args` among the live lists at the middle and the end | legitimate (Java's `main` has an `args` array). The Python causal line list lacks the `if n <= 1` line that Java has: not explained |
| alias, negative_scalar, paths, strwindow | Differences in operand notes, checkpoints or causal shapes. Checkpoints are taken at fixed event indexes, which are not aligned when event density differs (Python records every line). Not further explained | **not classified** |

The committed fixtures under `packages/trace/fixtures/crosslang` were recorded on 2026-12-15 and 16 and are older than several tracer changes; they are unchanged here.
