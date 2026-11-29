# AlgoVerse Python SDK

Emit [Trace IR](../../docs/TRACE_IR.md) JSON from Python.

This package is a language adapter. `@visualize` instruments a function,
executes it, and writes a portable `.trace.json`. The default path records
what the program did. It does not guess the algorithm from the function name.

```text
@visualize
  → InstrumentationSession (AST rewrite + sys.settrace)
  → TraceArray
  → Trace IR v0.3
  → Visualization Service (embedded player on :3210)
```

- **Manual `Trace`:** fully supported
- **`@visualize`:** auto capture of execution events, optional `algoverse.emit`
- **Story profiles:** opt-in only (`story="auto"` or a named profile). Scheduled for removal.
- **Not a sandbox:** `timeout=` is an in-process deadline, not isolation

---

## Install

From the AlgoVerse repo root:

```bash
pip install -e sdk/python
```

Requires Python ≥ 3.9. Zero runtime dependencies.

---

## Quick start — `@visualize` (recommended)

```python
from algoverse import visualize

@visualize
def bubble_sort(arr):
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr

bubble_sort([5, 4, 3, 2])
# → starts Visualization Service, opens http://localhost:3210
```

No `npm run dev`. No CLI. Headless: `ALGOVERSE_NO_PLAYER=1` or `open_player=False`.
Disk file: `@visualize(write=True)`.

---

## Manual Trace API

```python
from algoverse import Trace

tr = Trace(
    algorithm="bubble_sort",
    source_path="bubble.py",
    source_code="def bubble_sort(nums): ...",
    metadata={"initial": {"array": [5, 1, 4, 2]}},
)

tr.call("bubble_sort", args={"n": 4}, line=1)
tr.assign("array", [5, 1, 4, 2], line=1)      # variables only
tr.compare(0, 1, values=[5, 1], line=5)
tr.swap(0, 1, line=6)
tr.assign("array", [1, 5, 4, 2], line=6)      # refresh Variables panel after swap
tr.return_("bubble_sort", value=[1, 2, 4, 5], line=7)
tr.write(0, 1)  # semantic array slot write (mutates visual array)
tr.save("bubble_sort.trace.json")  # file export
```

Then play it:

```bash
# with Next.js running (npm run dev)
npm run algoverse -- run examples/bubble.py
```

Or open [/trace](http://localhost:3000/trace) and upload the JSON.

Full example: [`examples/bubble.py`](../../examples/bubble.py).

---

## Structure bootstrap (required)

v0.1 array traces **must** seed the visual array via metadata:

```python
Trace(
    algorithm="…",
    metadata={"initial": {"array": […]}},
)
```

| Rule | Detail |
|------|--------|
| Seed | `metadata["initial"]["array"]` only |
| `assign` | Pure variable bind — **never** seeds or mutates `structures` |
| `swap` | Mutates the array structure in the Trace reducer |
| Variable names | User-defined; must not affect rendering |

`Trace(...)` raises **`TraceError` at construction** if `metadata.initial.array` is missing.
`write()` also raises `TraceError` for non-JSON values or I/O failures.

---

## Event API

All event methods return `self` for chaining. Optional kwargs on every event:
`line: int`, `description: str`.

| Method | Trace event | Data |
|--------|-------------|------|
| `assign(name, value)` | `assign` | `{ name, value }` |
| `compare(i, j, values=…)` | `compare` | `{ i, j, values? }` |
| `swap(i, j)` | `swap` | `{ i, j }` |
| `call(frame, args=…)` | `call` | `{ frame, args? }` |
| `return_(frame, value=…)` | `return` | `{ frame, value? }` |
| `line(n)` | `line` | `{ line }` |
| `highlight(indices=…, kinds=…, sorted=…, clear=…)` | `highlight` | optional fields |

Public exports: `Trace`, `TraceError`, `InstrumentationSession`, `TraceArray`,
`TraceStructure`, `visualize`, `VisualizedFunction`, `emit`, `__version__`.

`return_` is named that way because `return` is a Python keyword.

### Explicit semantic events

```python
from algoverse import emit, visualize

@visualize(open_player=False)
def walk(arr):
    emit("visit", targets=[0])
    return arr[0]
```

`emit` writes a `semantic` event into the active Trace. It does not mutate
reconstructed state. Calling it outside `@visualize` / `InstrumentationSession.run`
raises `TraceError`. Unknown `op` values are valid labels — never algorithm names.

### Highlights

```python
tr.highlight(
    indices=[0, 1],
    kinds={0: "comparing", 1: "comparing"},
    sorted=[2, 3],
    clear=False,
    line=5,
    description="Pass complete",
)
```

`kinds` keys are stringified in JSON for portability.

---

## Automatic instrumentation (Milestone 1)

`InstrumentationSession` wraps one function call, emits into a `Trace`, and
always restores the previous `sys.settrace` hook.

```python
from algoverse import InstrumentationSession

def add(a: int, b: int) -> int:
    s = a + b
    return s

session = InstrumentationSession(
    algorithm="add",
    metadata={"initial": {"array": [0]}},
    source_code="def add(a, b):\n    s = a + b\n    return s\n",
)
result = session.run(add, 2, 3)   # → 5; session.trace has call/line/assign/return
session.trace.save("add.trace.json")
```

| Method | Role |
|--------|------|
| `run(fn, *args, **kwargs)` | Preferred — start, call, stop (even on error) |
| `start(fn)` / `stop()` | Lower-level; prefer `run` |
| `trace` | The underlying `Trace` (owned or adopted via `trace=`) |

**Scope:** only the target function’s `__code__` is traced (nested helpers are ignored).

---

## TraceArray (Milestone 2)

`TraceArray` wraps a list, seeds `metadata.initial.array`, and emits `swap` /
`assign` through the existing `Trace` API. Prefer `TraceArray.tracked()`:

```python
from algoverse import InstrumentationSession, TraceArray

tr, nums = TraceArray.tracked([5, 1, 4, 2], algorithm="bubble_sort")

def bubble(a):
    n = len(a)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a

InstrumentationSession(trace=tr).run(bubble, nums)
nums.flush()
tr.save()
```

| Behavior | Detail |
|----------|--------|
| Bootstrap | Frozen copy into `metadata.initial.array` (mutations do not alter seed) |
| Swap | Detects exchange patterns → `trace.swap(i, j)` + optional `assign` |
| Single write | Variables `assign` only — Trace v0.1 has no structure-set event |
| Reads | Tracked in a 2-slot ring for future compare; **no** event emitted yet |
| `sync_assign=False` | Skip O(n) variable snapshots after mutations (structure `swap` still emits) |

`TraceStructure` is the base class for future Tree / Graph / Queue wrappers.
Session local-diffs skip any object whose type sets `_algoverse_structure`.

Example: [`examples/bubble_trace_array.py`](../../examples/bubble_trace_array.py).

### Array Plugin Core (v0.3)

`TraceArray` lives under `algoverse.instrument.structures` and supports the ops
needed for the six-sort suite (index ±, slice, append/extend/insert/pop,
swap, best-effort compare). It is **not** a full Python `list` clone.

Six-sort example: [`examples/array_plugin/sorts.py`](../../examples/array_plugin/sorts.py).
Next structure plugin: Tree (not more Array edge cases).

---

## `@visualize` (Milestone 3)

Public automatic API — composes Session + TraceArray + Trace write:

```python
from algoverse import visualize

@visualize
def bubble_sort(arr):
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr

bubble_sort([5, 4, 3, 2])  # writes bubble_sort.trace.json
# bubble_sort.last_trace / .last_path available after the call
```

| Option | Default | Meaning |
|--------|---------|---------|
| `algorithm` | `fn.__name__` | Trace document id |
| `out` | env / `{algorithm}.trace.json` | Write path |
| `write` | `True` | Write `.trace.json` after success |
| `open_player` | `False` | Best-effort open Trace Player (also `ALGOVERSE_OPEN_PLAYER=1`) |
| `track` | first list-like arg | Parameter name (`str`) or bind index (`int`) |
| `name` | `"array"` | TraceArray variable name for `assign` |
| `sync_assign` | `True` | Forwarded to TraceArray |

On failure: instrumentation stops cleanly; **no** file write / player open; the original exception is re-raised. Manual `Trace` is unchanged.

Example: [`examples/bubble_visualize.py`](../../examples/bubble_visualize.py).

---

## Export

| Method | Behavior |
|--------|----------|
| `to_dict()` | TraceDocument as a `dict` (validated bootstrap) |
| `write(path=None)` | Pretty-printed JSON; returns absolute `Path` |

**Output path resolution (first match):**

1. `write(path)` argument  
2. Environment `ALGOVERSE_TRACE_OUT`  
3. `{algorithm}.trace.json` in the current working directory  

On success, prints:

```text
[algoverse] wrote C:\…\bubble_sort.trace.json
```

The CLI watches for that line / file to discover the trace.

---

## Constructor

```python
Trace(
    algorithm: str,                 # required document id
    *,
    language: str = "python",       # metadata only — renderers ignore it
    source_path: str | None = None,
    source_code: str | None = None, # shown in Trace Player code panel
    metadata: Mapping | None = None,
)
```

---

## Design notes

- Emitters talk to the **Trace format**, never to React or renderers.  
- Timestamps are monotonic integers assigned by the recorder.  
- No network I/O; `write` is local filesystem only.  
- Schema: [`packages/trace/schema/trace-v0.1.json`](../../packages/trace/schema/trace-v0.1.json).  

---

## Environment

| Variable | Purpose |
|----------|---------|
| `ALGOVERSE_TRACE_OUT` | Default write path (also set by the CLI) |
| `ALGOVERSE_OPEN_PLAYER` | If `1`/`true`, `@visualize` opens the Trace Player after write |
| `ALGOVERSE_PLAYER_URL` | Player base URL (default `http://localhost:3000/trace`) |

## Tests

From the repo root (with the package on `PYTHONPATH` or installed editable):

```bash
pip install -e sdk/python
npm run test:python
# or: python -m unittest discover -s sdk/python/tests -v
```
