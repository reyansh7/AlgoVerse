# Stage 2 defect ledger

Source: GrokBot Stage 2 report on `cb5bfd0cde7fb5d1a321d1833ec41b98e70a7bfa` (not stored in the repository).
Updated as work lands. "Independent" means GrokBot has re-run it on an immutable candidate SHA; nothing below is independently verified yet.
Status words: **open**, **fixed (local)** (fix and regression test in the branch, CI and GrokBot pending), **verified** (independent).

| ID | Sev | Layer | Reproducer | Root cause | Status at HEAD | Fix | Regression tests | Remaining |
|---|---|---|---|---|---|---|---|---|
| N-C2 | Critical | Tracer (C++/gdb) | `map<char,int*> m; m[ch] = new int(ch)` traced: `3 a NULL NULL`; LC212 small, LC208 small, LC460 small segfault | `note_blocks` evaluated a saved allocation target in the debuggee after the line ran; `operator[]` ran in the program | fixed (local) | 7d91ce6 `may-call-functions off`; later: setting is read back and tracing is refused if it is not `off`; targets evaluated only when read-only | `tests/test_cpp_observational_integrity.py` (10 programs: exact stdout, stderr, exit status vs untraced build); `test_cpp_source_expressions.py` | Original LC208/212/460 not run here (GrokBot workspace). Indexed allocations lose lifetime tracking (honest gap); recover through storage-based tracking. Other evaluation paths still to audit |
| CI-1 | Major | Studio e2e | `paging-breakpoints.spec.ts:67` "Step 1" vs "Step 2" on bd00c20 and 7d91ce6 | The test sampled the counter while Studio still animated to step 4 (three ArrowRight presses); GrokBot measured the same lag | fixed (local) | test waits for "Step 4" before sampling; the 25 s no-movement assertion is unchanged | same spec | re-run CI |
| N-C1 | Critical | Semantic narration | LC37 cpp normal, timeout | the budget sentence claimed the program kept running whatever the end | fixed (local) | `programFate()` in semantics.ts: kept running only after a return, stopped after a timeout, no claim otherwise; terminal step says the program was stopped | ir1.test.ts limits tests | not re-run on the LC37 C++ program |
| N3 | Major | Trace metadata / API | Java LC37 normal | program outcome and recording outcome are one field | fixed (local) | Analysis gains `program{outcome,exitCode}` and `recording{complete,termination,executionContinued}`; `complete`/`outcome` kept; Studio status line names the cause | ir1.test.ts | session.end itself is unchanged (additive contract) |
| N-J1 | Critical | Semantic engine | Java LC37: boolean table writes narrated "Visit a node" | one row that only ever set true made the whole grid a visited-grid | fixed (local) | a grid whose rows are ever cleared is never read as visiting | `structure-evidence.test.ts` reset-flag-grid (fails before) | a table that is only ever set stays a visited-grid on weak evidence; needs read-before-write evidence; Java run not re-recorded |
| N-V1 | Critical | Semantic engine | ADV52, CF580C, LC743/LC1192 cpp | `graphRoles()` numbers construction-order lists | open | | | |
| N-G1 | Major | Layout | LC210, LC684 | `directed: true` always, reciprocal pair drawn undirected | open | | | |
| N-G2 | Major | Semantic engine | ADV14, CF580C | unused index 0 row becomes node | open | | | |
| D4 | Major | Engine/API | CF786B | API 15 edges, drawn 13 | open | | | |
| N-C3, D14, D20, D21 | Major | C++ value reader | shared_ptr, typedef structs, heap pairs, unordered_map | coverage | open | | | |
| D12 (java), RC7 | Major | Scene composition | LC212/CF380C java: 50-60 panels | | open | | | |
| D18, D19 | Major | Recognition | Java board chip; LC685 cpp / LC743 java graph | | open | | | |
| D8 | Major | C++ identity | LC212 cpp | blocked by N-C2 | unverified | | | |
| D13 (cpp), D12 (cpp) | Major | C++ | blocked by N-C2 | | unverified | | | |
| D23 | Major | Performance | 9/10 large C++ timeouts; Java speedups from the 120 s budget | | open | | | |
| N-P1 | Minor | Performance | LC239 cpp 1.6x slower per line | | open | | | |
| N-U1, N-U2, RC8 | Minor | Studio / narration | | | open | | | |
