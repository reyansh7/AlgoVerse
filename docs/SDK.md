# SDK and CLI reference (0.2.0b1)

## Command line

| Command | What it does |
|---|---|
| `algoverse run SCRIPT [args...]` | Trace a program. The language comes from the extension. |
| `algoverse test SCRIPT --cases cases.json` | Run stdin/stdout cases without tracing. |
| `algoverse call SCRIPT` | Call a Python `Solution` method with JSON cases. |
| `algoverse open TRACE` | Open a saved recording in Studio. |
| `algoverse export --html TRACE -o FILE.html` | Write one self-contained HTML file. |
| `algoverse inspect TRACE [--json]` | Summarise a recording. |
| `algoverse serve` | Start the local hub in the foreground. |
| `algoverse toolchain` | Manage the directories searched for compilers and debuggers. |
| `algoverse doctor [--json]` | Report the environment and the toolchains found. |
| `algoverse --version` | Print the version. |

`algoverse <command> --help` lists every option. The main options of `run`:

| Option | Effect |
|---|---|
| `--no-open` | Trace without opening a browser. |
| `--save PATH` | Keep the recording as an `.avtrace` file. |
| `--input FILE` | Feed a file to the program's stdin. |
| `--expected FILE` | Compare the program's stdout with a file. |
| `--timeout SECONDS` | Stop the program (exit 124) and keep what was recorded. Default: never. |

The exit status of `run` is the program's own.

## Python API

```python
from algoverse import trace, check, run, animate
```

**`@trace`** records every call of the decorated function and the functions it calls in your files.
Arguments, return value and exceptions are passed through unchanged.

```python
@trace(open=False, save="run.avtrace")
def solve(values):
    return sorted(values)

solve([3, 1, 2])
```

**`with trace(...) as recording`** records a block on the current thread.

```python
with trace(open=False) as recording:
    total = sum(range(10))

recording.save("block.avtrace")
print(recording.complete)
```

| Option | Default | Meaning |
|---|---|---|
| `open` | `"auto"` | Open Studio: `True`, `False`, or only when interactive. |
| `save` | `None` | Path to write the recording to. |
| `name` | function name | Title of the recording. |
| `timeout` | `None` | Wall-clock limit in seconds; raises `algoverse.TraceTimeout`. |
| `max_events` / `max_bytes` | 2,000,000 / 200 MB | Recording limits. They never change the program; a cut recording is marked incomplete. |
| `values` | `{"depth": 3, "items": 1000, "str_len": 200}` | How much of each value is recorded. |
| `expect` | unset | Expected return value; a mismatch is reported on stderr. |

**`run(fn, *args)`** traces one call without opening a browser and returns `(result, recording)`.
**`animate(fn, *args)`** runs `trace(fn)(*args)`.
**`check(condition, message)`** records an invariant violation when `condition` is false. It never
raises.

Generator functions, coroutines and other threads are not traced; the recording says so.
`algoverse.annotate` is reserved and currently records nothing.

## Environment variables

| Variable | Effect |
|---|---|
| `ALGOVERSE_OPEN=0` | Never open a browser. |
| `ALGOVERSE_QUIET=1` | No Algoverse messages for Python API runs. |
| `ALGOVERSE_DISABLE=1` | `@trace` returns the function untouched. |
| `ALGOVERSE_TOOLCHAIN_DIR` | Directory that holds compilers and debuggers. |
| `ALGOVERSE_CXX`, `ALGOVERSE_CC` | Choose the C++ or C compiler. |

`docs/architecture/api.md` is the original design proposal and describes more than was built.
