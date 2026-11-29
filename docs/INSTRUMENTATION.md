# Python instrumentation

How AlgoVerse turns a running Python function into Trace IR v0.3 events.

Status: implemented and tested. `@visualize` requests control-flow rewriting by
default (`control_flow=True`). `InstrumentationSession` still defaults to
`control_flow=False` so existing session callers stay settrace-only unless they
opt in.

## Two layers

AlgoVerse observes execution with two independent mechanisms that compose.

| Layer | Mechanism | Observes | Always on |
| --- | --- | --- | --- |
| Runtime tracing | `sys.settrace` | calls, returns, executed lines, local-variable deltas | yes |
| Control flow | AST rewriting | branch outcomes, loop entry/iteration/exit, `break`, `continue`, scopes | opt-in |
| Structures | proxy objects (`TraceArray`, …) | compares, swaps, index writes, structure snapshots | when used |

`sys.settrace` can tell you *which line ran*. It cannot tell you that a
condition was false, or which iteration of which loop you are in — a skipped
`if` leaves no trace at all, and a loop looks like the same line repeating.
Those are exactly the facts a player needs, and exactly the facts that used to
be reconstructed by guessing. AST rewriting records them directly.

The layers do not replace each other. A rewritten function is still traced by
`sys.settrace`, so enabling control flow strictly adds events.

## Usage

```python
from algoverse import InstrumentationSession

def scalar_branch(x):
    if x > 5:
        x += 2
    else:
        x -= 2
    return x

session = InstrumentationSession(
    algorithm="scalar_branch",
    metadata={"initial": {}},      # no structure: permitted under v0.3
    compact=True,
    control_flow=True,
)
session.run(scalar_branch, 10)
session.trace.save("scalar_branch.trace.json")
```

The resulting document declares `"version": "0.3"` and contains the observed
branch:

```json
{
  "type": "branch",
  "line": 2,
  "data": { "taken": true, "kind": "if", "label": "x > 5" }
}
```

`label` is the source text of the condition, not an interpretation of it.

## What gets rewritten

The rewriter transforms five node types and leaves everything else alone.

| Source | Becomes | Events |
| --- | --- | --- |
| `if` / `elif` | test wrapped | `branch` per tested condition |
| `x if c else y` | test wrapped | `branch` with `kind: "ternary"` |
| `while` | test wrapped, loop bracketed | `loop.enter`, `loop.iteration`, `loop.exit` |
| `for` | iterable wrapped in a counting generator | `loop.enter`, `loop.iteration`, `loop.exit` |
| `break` / `continue` | event emitted first | `break`, `continue` |

The function body is additionally bracketed with `scope.enter` / `scope.exit`.

A bare `else` produces no event. The preceding `if` already recorded
`taken: false`, and emitting a second event for the same decision would
double-count it.

### Loops are closed with `finally`

Loop and scope brackets use `try/finally`, so a `return` out of a loop, a
`break`, and a propagating exception all still emit `loop.exit`. Without it,
an early return would leave the loop open forever in the reconstructed state
and the player's call stack would never unwind.

### Values pass through unchanged

`branch` returns the original object, not `bool(value)`. Rewriting must not
change what the program computes, including for objects with a custom
`__bool__`. For-loop iteration uses a generator, so laziness is preserved and
an early `break` does not drain the source.

### Identity is positional

Loop and scope ids are derived from source position (`L12c4`), not a counter,
so they are stable across runs of the same source and traces of the same
program stay comparable. The id names the *syntactic* loop; `loop.enter` /
`loop.exit` pairs delimit each instance of it, which is what makes nesting and
recursion reconstructible.

### Source lines point at the real file

Rewriting parses an extracted, dedented snippet, which would otherwise number
it from line 1. Line numbers are shifted back onto the original file before
compiling, so both the emitted events and the `sys.settrace` frames (which
inherit the rewritten code object's numbers) reference the user's actual
source. Columns remain relative to the dedent; they are only used to make node
ids unique.

## What is deliberately not instrumented

Expression-level instrumentation is not attempted. Wrapping every
subexpression would multiply event volume by an order of magnitude for
marginal reconstruction value, and the IR has no `expression.evaluate` event
for it to emit. Comparisons, indexing and mutations are observed through the
structure proxies and `sys.settrace` instead.

The measured result: the corpus programs produce 4–75 events each, at a median
of 98 bytes per event.

## When rewriting is not possible

The rewriter refuses rather than guessing. `rewrite_function` raises
`RewriteUnsupported` and the session falls back to the `sys.settrace` path
alone, recording why:

```python
session.control_flow.applied   # False
session.control_flow.reason    # "function closes over free variables; ..."
```

Refusal cases:

| Case | Reason |
| --- | --- |
| Closure over free variables | Re-compiling loses the closure cells. Includes a recursive function defined inside another function, which closes over its own name. |
| No retrievable source | `inspect.getsource` fails (REPL, `eval`, C extension). |
| Source does not parse standalone | Decorated or nested in a way that does not extract cleanly. |
| `async def` | Not modelled yet. |
| Source contains `__algoverse_cf__` | The injected runtime name would collide. |

Nested `def`s inside a rewritten function are left uninstrumented and reported
in `session.control_flow.skipped_nested`, because a partially instrumented
nested body would emit loop events with no matching enter.

The design rule behind all of this: **a trace that claims to know a branch
outcome it never observed is worse than a trace that stays silent.** Missing
control-flow events are visible and explicable; fabricated ones are neither.

Module-level recursion *is* fully instrumented — the recursive call resolves
through the rewritten module namespace, so every level emits events. Only the
closure case degrades.

## Version and bootstrap

A session declares `version: "0.3"` when either is true:

- control flow is enabled, since those events are v0.3; or
- `metadata.initial` names no structure, since only v0.3 permits an empty
  bootstrap.

The second case matters for programs like `x = 10; if x > 5: ...` that touch
no visualizable structure. The alternative — demanding they declare an array
they never had — would put a fabrication in the trace.

The declared version is monotonic: emitters raise it, never lower it, so a
v0.2 call after a v0.3 one cannot produce a header that undersells its
contents.

## Validation corpus

`algoverse.corpus` holds fifteen ordinary programs — traversal, searches,
sorts, recursion, matrix, BFS, DFS, tree traversal, 1D and 2D DP, aliasing,
scalar control flow. They exist to answer one question with evidence: does the
same instrumentation produce a usable trace for code it was never tuned for?

Nothing downstream may branch on a program's name. A test that special-cases
`"bfs"` would prove nothing, so the corpus is exposed as opaque `Program`
records and every consumer treats them uniformly.

| Gate | Command | Checks |
| --- | --- | --- |
| Python invariants | `cd sdk/python && pytest tests/test_corpus.py` | results unchanged under instrumentation, determinism, balanced brackets, event budget, source lines |
| Recorded traces | `python scripts/gen-corpus-traces.py` | writes `packages/trace/conformance/python/` |
| Staleness | `npm run test:pycorpus` | on-disk traces match a fresh recording |
| Schema + validator | `npm run test:schemas` | the TypeScript side accepts what Python emits |
| Reduce + replay | `npm run test:trace` | every recorded trace reduces and replays identically |

The schema gate is the cross-language one: it proves the traces real
instrumentation produces are accepted by the TypeScript validator, not just by
the Python code that wrote them.

## Measured cost

`npm run bench -- instrumentation`

Across the fifteen corpus programs:

| Measure | Median |
| --- | --- |
| Slowdown vs uninstrumented | ~1,800x |
| Marginal cost of control flow, vs `settrace` alone | ~3.8x |
| One-time AST rewrite, per function | ~680 µs |
| Trace size | ~98 bytes/event |
| Throughput | ~20k–90k events/sec |

Raw slowdown is dominated by `sys.settrace`; tracing a CPython interpreter is
inherently expensive. The number to watch is the marginal column — what the
extra fidelity costs on top of tracing you are already paying for. The
one-time rewrite is reported separately because on programs this small it
would otherwise be smeared across the execution number and make control flow
look far more expensive than it is.

## Limitations

- **Not sandboxed.** Instrumentation is not isolation. Arbitrary user code is
  not production-safe. `@visualize(timeout=…)` / `InstrumentationSession(timeout=…)`
  install an in-process `sys.settrace` deadline that records a `timeout` error
  event and raises `TimeoutError`. That is not a sandbox: there are no memory,
  filesystem, network, or subprocess limits, and C-level loops that never
  return to the tracer will not be interrupted.
- **`async def` is not instrumented.** It is refused, not silently skipped.
- **Nested functions are not instrumented**, only reported.
- **No expression-level events**, by design (see above).
- **Columns are dedent-relative.** Line numbers are file-accurate; column
  offsets are not, and are used only for node identity.
- **Object identity is not yet modelled.** `a = [1, 2]; b = a; b[0] = 99`
  executes correctly under instrumentation and the corpus asserts it, but the
  trace does not yet record that `a` and `b` are the same object. That is
  Phase 8.

## Related

- [`docs/TRACE_IR.md`](TRACE_IR.md) — the event vocabulary
- [`docs/contracts/TRACE_SPEC.md`](contracts/TRACE_SPEC.md) — the authoritative contract
