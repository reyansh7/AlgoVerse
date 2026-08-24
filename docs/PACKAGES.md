# AlgoVerse packages

| Package | Role |
|---------|------|
| `@algoverse/trace` | Wire contract — events, schema, reduce, recorder |
| `@algoverse/core` | State, diff, animation plan, errors, stats, themes, plugins |
| `@algoverse/scene` | SceneGraph + TimelineSpec + layout (renderer seam) |
| `@algoverse/react` | React adapter |
| `@algoverse/player-embed` | Vanilla DOM bundle for the Python wheel |
| `@algoverse/cli` | Run instrumented programs and open the player |

Trace IR is the single event dialect. The 17-kind Learn `ExecutionEvent` union
is a deprecated adapter (`learnEventsToTrace` / `EventRecorder.toTrace()`).

Observed `ExecutionStats` (comparisons, swaps, …) are collected during reduce
and are **not** declared Big-O complexity.

Traces are untrusted input. Players must treat uploaded JSON as hostile.
