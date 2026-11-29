# C2: tracing backend interface (v1, frozen at M3)

Status: **frozen** (M3, 2026-11-29). Later changes are additive only (new
optional keyword arguments with defaults, new capability strings). The
canonical text is the docstring of `sdk/python/algoverse/tracing/__init__.py`;
`tests_gate/test_m3_c2_interface.py` fails if either backend drifts from it.

## Surface

```python
backend = Backend(log, *, detail="lines" | "structure", max_depth=3, max_items=1000,
                  str_len=200, max_events=2_000_000, checkpoint_every=4096, max_bytes=None)
Backend.BACKEND_NAME        # "sys.monitoring" (3.12+) | "settrace" (3.11); IR header producer.backend
Backend.capabilities        # list[str], copied into the IR header
backend.start(attach_frame=None) -> bool   # install hooks on the calling thread only
backend.stop(attach_frame=None) -> None    # remove hooks, restore any prior tracer state, flush
backend.detach_for_timeout(seconds) -> None  # called only by the opt-in timeout thread
backend.checkpoint() -> None  # append a full reconstructed-state checkpoint event
backend.failed: bool          # the backend failed open; the program kept running
backend.error: BaseException | None
backend.stopped_for_limit: bool  # a capture limit or the timeout ended recording
backend.degraded: bool        # line detail dropped at 3/4 of a limit (gap emitted)
```

`log` is an `algoverse.ir.EventLog`; backends append IR v1 event dicts to it.

## Guarantees every backend gives

1. **Same IR.** Every backend emits the same IR v1 event kinds with the same
   meaning. If a backend cannot observe a fact directly it emits it as
   `p: "reconstructed"` and lists `<kind>:reconstructed` in `capabilities`;
   if it cannot know the fact at all it emits a `gap`.
2. **No user code runs.** No wrapping, proxying, copying or rebinding of user
   objects; no writes to `f_locals`/`f_globals`; no user dunders (`__repr__`,
   `__eq__`, `__hash__`, `__getattr__`, properties, metaclass hooks).
3. **Limits never change the program.** At 3/4 of `max_events`/`max_bytes`
   line detail is dropped (`gap` + `diag degrade_*` + checkpoint); at the
   limit recording stops (`gap`). The program always runs to completion with
   its own result, exception, traceback and exit status.
4. **Fail open.** An internal error sets `failed`, records `error`, removes
   hooks and lets the program continue.
5. **One thread.** Hooks see only the thread that called `start`.

## Backends

| Name | Runtime | Event source | Reconstructed kinds |
|---|---|---|---|
| `sys.monitoring` | CPython 3.12+ | PEP 669 events (PY_START/RESUME/RETURN/YIELD/UNWIND, LINE, BRANCH, CALL, RAISE/RERAISE/EXCEPTION_HANDLED) | `obj.mut` |
| `settrace` | CPython 3.11 | `sys.settrace` call/line/return/exception, plus `opcode` events only on lines with a conditional jump | `obj.mut`, `exc.reraise` |

Equivalence evidence: `tests_gate/test_m3_backends.py` runs both backends in
one 3.12+ interpreter and asserts identical event streams (all fields except
the wall-clock `t`) for 9 programs at both detail levels, identical final
reconstructed state for every reconstruction program, and the same
raise/handled/re-raise sequence and lines on both backends (and on a real
3.11 interpreter).
