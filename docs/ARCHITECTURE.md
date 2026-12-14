# Architecture

Algoverse has producers, one recording format, and one viewer.

```
program ──> tracer ──> IR v1 events (.avtrace) ──> engine ──> Studio
                              │
                              └──> local hub (live) / standalone HTML (export)
```

| Part | Directory | Role |
|---|---|---|
| CLI | `sdk/python/algoverse/cli.py` | Commands, stdin handling, output comparison. |
| Python tracer | `sdk/python/algoverse/tracing` | `sys.monitoring` (3.12+) or `settrace` (3.11) inside the program's process. |
| C, C++, Rust tracers | `sdk/python/algoverse/adapters/gdbmi.py` | Compile with debug information, drive GDB through its machine interface. |
| Java tracer | `sdk/python/algoverse/adapters/runtime/JavaTrace.java` | A JDI debugger that launches the program. |
| Other adapters | `sdk/python/algoverse/adapters` | Node inspector (JavaScript, TypeScript), Delve (Go), netcoredbg (C#). |
| Recording format | `docs/architecture/ir-v1` | JSON Lines, one event per line, with a JSON schema. |
| Engine | `packages/trace/src/ir1` | Rebuilds state from events, recognises structures, plans animation steps. |
| Studio | `studio/src` | React viewer, built into `sdk/python/algoverse/_studio`. |
| Hub | `sdk/python/algoverse/runtime` | Serves Studio and live events on `127.0.0.1` with a per-launch token. |

## Rules the code holds to

1. **A trace never invents a value.** Over a cap or for an unreadable type, the value is `opaque`
   and a `gap` event says why. Python instead shortens very large values and marks them `trunc`.
2. **A recording that missed something is not complete.** Any `gap` means `complete: false`, apart
   from C's note that the language has no exceptions.
3. **The program behaves as without the tracer:** stdout, stderr and exit status.
4. **No algorithm-name branching.** The engine works from the shape of the data;
   `scripts/check-no-algorithm-branching.mjs` enforces it.

Rules 1 and 2 are checked for Python, C++ and Java. The experimental adapters have known
exceptions, listed in [LANGUAGE_SUPPORT.md](../LANGUAGE_SUPPORT.md).

## Events

A recording starts with `session` and `source` and ends with `session.end`, which states the
outcome, the exit code and whether the recording is complete. Between them: `frame.enter` and
`frame.exit`, `line`, `var.set`, `obj.new` and `obj.mut` for containers and objects, output,
exceptions and `gap`. Objects have identities, so two names for one list stay one list.

Decisions are recorded in [`docs/architecture/adr`](architecture/adr).
