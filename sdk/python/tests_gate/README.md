# Release-gate suites (M1)

These tests are the **top release gate** (ADR-0002). They are separate from
`sdk/python/tests/` so the existing unittest-based CI keeps its meaning; they
are **not wired into CI yet** (M2 adds them as a blocking job with the ledger below).

```powershell
cd sdk/python
..\..\.venv\Scripts\python.exe -m pytest tests_gate          # all gate suites
..\..\.venv\Scripts\python.exe -m pytest tests_gate -m transparency
```

Each test runs against every existing tracer in `_harness.TRACERS`:
`visualize` (the documented public API) and `session`
(`InstrumentationSession.run`, exported lower-level API). The proposed
`algoverse.trace` is added to `TRACERS` when it exists.

Safety: no browser is opened (`webbrowser.open` is stubbed and asserted
unused), the viewer is started only **in-process** on `127.0.0.1:0` and shut
down in `finally`, `ensure_viewer` is tested with a fake `Popen`, and the trace
cache is redirected to a per-test temp file. The timeout test is bounded
(gives up after 0.6 s per attempt).

## M1 baseline ledger (algoverse 0.2.0, `architecture/v1@45be64c` + this commit)

Run on the M1 laptop (Windows 11, CPython 3.13.11), 2026-11-29 IST:
**98 tests: 51 failed, 43 passed, 4 xfailed (strict), 0 errors, ~17-20 s.**
Failures are expected and are the baseline. Do not weaken assertions.

### Failing: behaviour differs between traced and untraced runs (33)

| Test | visualize | session | Cause (current code) |
|---|---|---|---|
| `test_in_place_sort_mutates_the_callers_list` | FAIL | FAIL | `TraceArray` copy (`array.py:70`, `visualize.py:271-285`); session: deep copies written back into `f_locals` (`session.py:494-498`) |
| `test_returned_object_is_the_argument_object` | FAIL | FAIL | same two causes |
| `test_return_preserves_type_and_identity[tuple]` / `[list]` | FAIL / FAIL | pass / pass | `_unwrap_result` returns a new list (`visualize.py:112-116`) |
| `test_element_reads_return_plain_values` | FAIL | pass | `TracedValue` leaks (`array.py:299+`, `base.py:10`) |
| `test_element_reads_are_json_serializable` | FAIL | pass | same |
| `test_argument_keeps_its_type_inside_the_function` | FAIL | pass | `type(xs)` is `TraceArray`, `isinstance(xs, list)` is False |
| `test_aliasing_through_containers` | FAIL | FAIL | copy / `f_locals` write-back |
| `test_local_aliases_are_not_replaced_by_copies` | FAIL | FAIL | `f_locals` write-back (`session.py:494-498`) |
| `test_global_writes_reach_the_module` | FAIL | FAIL | rewrite runs against `dict(fn.__globals__)` (`rewrite.py:572-581`) |
| `test_nested_helper_calls_behave_identically` | FAIL | FAIL | copy / write-back |
| `test_non_list_arguments_are_traceable` (`fib(12)`) | FAIL | pass | `TraceError`: list/tuple argument required (`visualize.py:68-109`) |
| `test_dict_graph_arguments_are_traceable` (BFS) | FAIL | pass | same |
| `test_tracer_does_not_invoke_user_comparison_or_repr` | FAIL | pass | caller's list not sorted **and 9 extra user `__eq__` calls** made by the tracer |
| `test_list_sort_method` | FAIL | pass | `TraceArray` has no `.sort()` |
| `test_heapq_mutates_in_place` | FAIL | pass | `heapify() argument must be list, not TraceArray` |
| `test_bisect_insort` | FAIL | pass | caller's list not mutated |
| `test_tracer_writes_nothing_to_program_stdout` | FAIL | pass | prints `Running ...` / `Trace ready` (`visualize.py:296, 337`) |
| `test_internal_tracer_fault_fails_open` | FAIL | FAIL | an exception inside `Trace.call`/`assign` reaches user code |
| `test_insertion_sort_matches_untraced` (Hypothesis) | FAIL | FAIL | copy / write-back (falsifying example e.g. `[0, -1]`) |
| `test_random_list_programs_match_untraced` (Hypothesis) | FAIL | FAIL | copy / write-back |
| `test_async_function_transparency` | FAIL | pass | copy: `xs.append(4)` lost |
| `test_threads_spawned_inside_traced_function_transparency` | FAIL | FAIL | copy / write-back of the closed-over list |

### Failing: the trace is not truthful (9)

| Test | visualize | session | Cause |
|---|---|---|---|
| `test_default_trace_is_accepted_by_bundled_viewer` | FAIL | n/a | default trace is v0.3; viewer accepts 0.1/0.2 (`viewer/service.py:99-100`) |
| `test_two_reads_are_not_reported_as_a_compare` | FAIL | pass | paired reads become `compare` (`array.py:193-219`) |
| `test_scalar_compare_has_no_sentinel_operand` | FAIL | pass | `compare(i, -1)` (`base.py:32-46`) |
| `test_handled_exception_is_not_an_error` | FAIL | FAIL | every `exception` event recorded as `runtime_error` (`session.py:439-448`) |
| `test_variable_observation_does_not_depend_on_names` | FAIL | pass | compact mode keeps only `_SEMANTIC_LOCALS` (`session.py:79-131, 492`); `zzz` gets 0 assigns, `result` gets 4 |
| `test_helper_function_calls_are_observed` | FAIL | FAIL | only the decorated code object is traced (`session.py:296, 403`) |
| `test_timeout_is_never_silently_swallowed` | FAIL (shared) | | timeout swallowed on attempt 1; root cause of the hanging `SafetyTests` test |

### Failing: local server security contract (9)

`test_ensure_viewer_spawn_is_loopback_and_owned` (detached orphan),
`test_trace_read_has_no_wildcard_cors`, `test_cross_origin_trace_read_is_refused`,
`test_preflight_from_foreign_origin_is_not_allowed`, `test_cross_origin_post_is_refused`,
`test_spoofed_host_header_is_rejected`, `test_trace_read_requires_a_session_token`,
`test_static_text_has_a_single_content_type` (`text/html` sent twice),
`test_trace_cache_is_not_a_fixed_shared_file` (`%TEMP%\algoverse-latest-trace.json`).

### Passing (43)

Both tracers: nonlocal closures, recursion results, recursion depth headroom
(limit − 60), exceptions propagate as the same object with the user frame
innermost, handled exceptions don't change results, generator functions,
generators consumed inside, user properties/copy hooks not invoked,
builtins with key functions, worker-thread calls, previous trace function
restored, trace independent of function name. Session only: the rows marked
"pass" above. Security: loopback bind (in-process and CLI default), path
traversal not served.

### Expected failures documenting scope (4, `xfail(strict=True)`)

`test_async_body_is_observed` and `test_worker_thread_frames_are_observed_with_thread_ids`
for both tracers: current tracer stops before coroutine bodies run and has no
thread ids. If one of these starts passing, strict xfail turns it red so the
scope documentation is updated.

## Existing suite and the hanging test

`sdk/python/tests` (unchanged except one decorator): **159 passed, 1 skipped,
135 subtests**. `SafetyTests::test_timeout_aborts_and_records_an_error` is
**skipped by default** with `unittest.skipUnless(ALGOVERSE_RUN_TIMEOUT_REPRO=1)`
and a reason string. Diagnosis (M1, measured): it passes alone, but hung
(killed after 20 s) when run after `test_control_flow.py` or `test_corpus.py`.
In a standalone loop the swallowed-timeout behaviour reproduced in 12 of 30
runs: the `TimeoutError` raised from the settrace hook during a call event
inside the tracer's own `try/except Exception` is swallowed, and CPython then
removes the trace function, so `while True: pass` never stops.
