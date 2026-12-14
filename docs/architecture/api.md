# Public Python API specification

> **Design proposal, kept as history.** It describes more than was built. For what exists, see
> [`docs/SDK.md`](../SDK.md).

**Status:** Proposed (ADR-0014). Sections are marked **[existing]** (works in
`algoverse 0.2.0` today) or **[proposed]** (specified, not implemented).
`from algoverse import trace` currently raises `ImportError`.

## 1. Existing API (0.2.0) [existing]

| Name | Where | Notes |
|---|---|---|
| `visualize` / `@visualize(...)` | `algoverse/instrument/visualize.py:384-531` | Requires a list/tuple argument (`visualize.py:68-109`); copies it into `TraceArray` (`visualize.py:271-285`); prints to stdout (`visualize.py:296, 337`); opens the viewer after a successful return only (`visualize.py:372-379`). |
| `InstrumentationSession` | `algoverse/instrument/session.py:178` (constructor at 193) | Lower-level settrace session; `run(fn, *args)`. |
| `Trace`, `TraceError` | `algoverse/recorder.py` | Manual recorder for v0.1-v0.3 documents. |
| `emit(op, ...)` | `algoverse/emit.py:35` | Annotation inside an active session. |
| `TraceArray`, `TraceStructure`, `VisualizedFunction`, `apply_story`, `validate_story` | `algoverse/__init__.py:3-27` | To be removed from the default path (ADR-0013). |
| `algoverse-viewer` / `python -m algoverse.viewer` | `pyproject.toml` scripts; `viewer/__main__.py` | Foreground viewer server on 127.0.0.1:3210. |

## 2. `algoverse.trace` [proposed]

```python
from algoverse import trace

@trace
def bubble_sort(a): ...

@trace(open=False, name="dijkstra", detail="lines")
def dijkstra(graph, src): ...

with trace(open=False) as recording:
    solve()
recording.save("run.avtrace")
```

- **Decorator:** returns a plain function wrapper (`functools.wraps`) that
  calls the original with the **same argument objects** and returns the
  **same return object**. Generator and coroutine functions return a
  generator/coroutine whose execution is traced while it runs (async scope is
  documented in ADR-0002 and gated by `tests_gate/test_scope_async_threads.py`).
- **Context manager:** traces frames executed inside the block on the current
  thread (and lanes started from it if `threads=True`). `__exit__` never
  suppresses exceptions.
- **Re-entrancy:** a traced call inside an active session joins that session
  (one session per outermost call).
- `trace.last` returns the most recent `Recording` in this process (for REPL use).

### Options (all keyword-only, all optional)

| Option | Default | Meaning |
|---|---|---|
| `open` | `"auto"` | `True`, `False`, or `"auto"` (open a browser when interactive, not CI, display available). |
| `live` | `True` | Stream events to the Studio while running. |
| `scope` | `"function"` | `"function"`: decorated function + callees in user files. `"files"`: listed files. `"module"`. |
| `include` / `exclude` | user files | Glob or module patterns; stdlib and site-packages excluded by default. |
| `detail` | `"auto"` | `"structure"` (frames, objects, mutations), `"lines"` (+ line/branch), `"full"` (+ optional lens). |
| `lens` | `False` | Enable the AST lens (compare operands, subscripts) for decorated functions only. |
| `threads` | `False` | Observe threads started inside the session (separate lanes). |
| `values` | `{"depth":3,"items":100,"str_len":200}` | Encoder bounds; overflow is marked `trunc`. **M2 ships `items: 1000`** so n=200..500 arrays are not truncated. |
| `redact` | `()` | Names/regex whose values are recorded as `redacted`. |
| `max_events` / `max_bytes` | `2_000_000` / `200 MB` | Recording limits; they never interrupt or change the program. **Degrade first (M3):** at 3/4 of a limit, line and branch events stop (frames, variables, object mutations and exceptions continue), declared by `gap{reason, detail:"degraded…"}` + `diag{code:"degrade_<reason>"}` + a checkpoint. At the limit itself recording stops (hooks released) with `gap{reason}` + `diag{code:"limit_<reason>"}`. Limits are checked every 512 events, so a limit below ~700 events stops without degrading first; `max_bytes` is estimated from a 1-in-16 sample of serialised events. |
| `timeout` | `None` | Wall-clock limit; on expiry raise `algoverse.TraceTimeout` in user code **only if requested**; recorded as outcome `timeout`. **M2:** recorder detaches first, records `gap{reason:"timeout"}`, then raises `TraceTimeout` asynchronously in the traced thread. Limits never use this path. |
| `name` | function name | Display name. Never used for semantics. |
| `save` | `None` | Path to write `.avtrace` on exit. |

Environment: `ALGOVERSE_DISABLE=1` (decorator becomes a no-op), `ALGOVERSE_OPEN=0|1`,
`ALGOVERSE_HOME` (data dir), `ALGOVERSE_PORT` (fixed hub port), `ALGOVERSE_LOG=debug`.

### What is captured (M3)

- Exact built-in values (`int`, `float`, `str`, `bytes`, `bool`, `None`) and
  containers (`list`, `dict`, `set`, `tuple`, `frozenset`, `deque`) at any
  nesting depth up to `max_depth`; mutations are reconstructed by identity diff.
- **Plain Python objects** (`kind: "object"`): attributes come from the
  instance `__dict__`, read through CPython's own descriptor only when that
  provably runs no user code (every class in the MRO is a Python class with no
  `__slots__` and no replaced `__dict__`). `obj.attr = v`, `del obj.attr` and
  containers held in attributes (`self.items.append(x)`) are reconstructed.
  The recorder holds only a weak reference (object lifetime and `__del__`
  timing are unchanged). One side effect, not semantic: on CPython 3.12+
  reading `__dict__` materialises the instance dict of objects that used
  inline attribute storage.
- Everything else (C-extension types, subclasses of built-ins, `__slots__`
  classes, exceptions, classes without weakref support) is recorded as
  `opaque` with its type name: never read, never called.
- **Exceptions:** `exc.raise` in the raising frame and again in each traced
  caller it propagates through (at the call site); `exc.handled` at the
  `except`/`finally` line; `exc.reraise` for a bare `raise` and for the
  re-raise at the end of a `finally`. Compiler-generated cleanup handlers are
  not reported (they only carry an exception that is already recorded).

### Runtimes and backends (C2, frozen at M3)

| Runtime | Backend | Notes |
|---|---|---|
| CPython 3.12+ | `sys.monitoring` | Every event kind is `observed` except container/attribute mutations (`reconstructed` by identity diff). |
| CPython 3.11 | `settrace` | Same IR. `exc.reraise` (and the `exc.handled` that follows it) are `reconstructed`: 3.11 has no re-raise event, so it is derived from reaching a handler entry or unwinding after a handler with no new raise. Branch direction comes from per-opcode tracing on conditional-jump lines only. If another tracer (debugger, coverage) is already installed, Algoverse does not replace it: the program runs untraced and the recording holds a `gap`. Threads other than the traced one are not observed. |
| other | none | the program runs normally; the recording holds an `unsupported` gap. |

Known ordering difference, not a fact difference: in a comprehension that
3.12+ inlines into the function, legacy `settrace` reports a line event on
every loop iteration (sys.monitoring reports one per line), so `settrace`
emits the loop variable's `var.set` before the call on that line rather than
after it. The final reconstructed state is identical
(`tests_gate/test_m3_backends.py`).

## 3. `Recording` [proposed]

| Member | Meaning |
|---|---|
| `recording.save(path)` | Write NDJSON `.avtrace` (IR v1). `.gz` suffix compresses. Returns `Path`. |
| `recording.url` | Studio URL (with token fragment) if a hub is running, else `None`. |
| `recording.outcome` | `"return" | "exception" | "timeout" | "cancelled" | "tracer_error" | "detached"`. |
| `recording.complete` | `False` if any `gap` occurred or tracing failed open. |
| `recording.diagnostics` | List of tracer diagnostics (`diag` events). |
| `recording.events()` | Iterator over decoded IR events (for tests/tools). |

## 4. Companion functions [proposed]

| Function | Meaning |
|---|---|
| `algoverse.run(fn, *args, **kwargs)` | Trace one call; returns `(result, recording)`; exceptions propagate unchanged (recording available as `exc.__algoverse_recording__` only if adding the attribute is possible without side effects; otherwise via `trace.last`). |
| `algoverse.open(path_or_recording)` | Open a saved `.avtrace` (or v0.x JSON) in the Studio, starting a hub if needed. Never runs code. |
| `algoverse.annotate(label, *targets, **data)` | Record an `annotated` event in the active session; no-op (returns `None`) outside a session. Replaces `emit`. |

## 5. Session lifecycle [proposed]

1. **Start:** resolve options, create session id, start or reuse the per-user hub
   (ADR-0004) on a background thread, write header + `source` events.
2. **Open:** if `open` resolves true, launch the browser on a background thread
   right after the hub is ready, before the user function runs to completion.
   Failure to launch is a `diag` warning; the program continues.
3. **Run:** backend enabled for in-scope code only; events go to a bounded ring
   buffer; a writer thread batches them to the file sink and the hub.
4. **Finish:** disable hooks (restoring any previous tracer), flush, write
   `session.end`, return the original result / re-raise the original exception.
5. **Hub after exit:** keeps serving the recording until idle timeout (default
   10 minutes) and then exits; no orphan processes.

## 6. Error behaviour [proposed]

| Situation | Behaviour |
|---|---|
| Exception in user code | Propagates unchanged (same object, type, args; user frame innermost). Outcome `exception`. **M2:** the traceback is identical to an untraced run except for exactly one extra frame, `algoverse/tracing/api.py, in wrapper` (`result = fn(*args, **kwargs)`), between the caller and the decorated function (a Python decorator cannot avoid it). Before Python prints the traceback, stderr gets an `algoverse:` diagnostic: what was traced, the exception, the last traced line, the event count, and the Studio URL (token shown only when stderr is a TTY), noting that the Studio stays up for the idle timeout. `ALGOVERSE_QUIET=1` silences it. Tested in `tests_gate/test_m2_failures.py`. |
| Handled exception | Recorded as `exc.raise` + `exc.handled`; **not** an error outcome. |
| Internal tracer error | Fail open: tracing stops, hooks restored, `gap{reason:"tracer_error"}` + `diag`, warning on stderr, program continues unchanged. |
| Hub/browser unavailable | `diag` warning; trace saved if `save` given; program unaffected. |
| Event/byte limit | Degrade then `gap{reason:"max_events"/"max_bytes"}`; never silent. |
| Ctrl+C | `KeyboardInterrupt` propagates; recording is finalised with outcome `cancelled`. |
| Unsupported runtime (e.g. PyPy) | Decorator is a no-op with one warning; program unchanged. |

The SDK never prints to the program's stdout. Diagnostics go to `logging`
(`algoverse` logger) and, for warnings, to stderr.

## 7. `visualize` migration [proposed]

| Old (0.2.0) | New |
|---|---|
| `@visualize` | `@trace` |
| `@visualize(open_player=False)` | `@trace(open=False)` |
| `@visualize(write=True, out=p)` | `@trace(save=p)` (writes `.avtrace`, not v0.x JSON) |
| `fn.last_trace` | `trace.last` / `algoverse.run(...)` |
| `emit("swap", targets=[i, j])` | `annotate("swap", i, j)` |
| `track=`, `structure=`, `views=`, `story=`, `compact=`, `sync_assign=`, `emit_compare=`, `highlight_reads=` | Removed: structure and views are inferred from evidence; hints via `annotate`. |
| `TraceArray(...)` | Not needed: plain lists are observed. |

`visualize` remains for one minor release after `trace` ships: it maps the
supported options onto `trace`, emits `DeprecationWarning`, and ignores the
removed options with a warning. Its **behaviour** changes to the transparent
one (no copies) because the old behaviour is a bug, not a feature.

## 8. CLI (C8, M7)

```
algoverse run script.py [args...]      # trace the script's __main__ (scope="files": script dir)
algoverse open run.avtrace             # open a saved trace (also v0.x .trace.json)
algoverse serve [--port N]             # start the hub in the foreground
algoverse export --html run.avtrace    # self-contained offline HTML
algoverse inspect run.avtrace          # summary: events, gaps, lanes, outcome, schema checks
algoverse doctor                       # environment: Python, backend, browser, hub, data dir
```

The Python CLI is the supported interface (`python -m algoverse` or the
`algoverse` console script). The old Node CLI (`cli/`) required Node and a
running Next.js server and is retired on this branch. Commands are
implemented in `algoverse/cli.py`; see `docs/architecture/m7.md`.
