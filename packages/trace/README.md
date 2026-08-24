# @algoverse/trace

Language-independent execution trace schema, reducer, and player.

**Zero React.** Emitters produce Trace JSON; clients reduce to frames and paint.

Accepted document versions: **v0.1** and **v0.2**. `TRACE_VERSION` is `"0.2"`.

## Install

Workspace package — available as `@algoverse/trace` from the monorepo root.

## Public API

```ts
import {
  // Constants
  TRACE_VERSION,       // "0.2"
  TRACE_VERSIONS,      // ["0.1", "0.2"]
  TRACE_EVENT_TYPES,   // 13 event type strings

  // Parse / validate / serialize
  parseTrace,          // JSON string → TraceDocument (throws TraceValidationError)
  validateTrace,       // unknown → TraceDocument
  serializeTrace,      // TraceDocument → JSON string
  TraceValidationError,// Error with optional `.path` field

  // Reduce / play
  reduceTrace,         // TraceDocument → Frame[]
  applyTraceEvent,     // mutate one frame (advanced hosts)
  TracePlayer,         // load / seek / next / previous / length / currentFrame

  // Emit (TypeScript)
  TraceRecorder,
} from "@algoverse/trace";
```

### Event types (13)

`assign`, `write`, `compare`, `swap`, `call`, `return`, `line`, `highlight`,
`node`, `edge`, `link`, `focus`, `struct`.

v0.1 teaching traces typically use the first eight. v0.2 adds structure
graph events (`node`/`edge`/`link`/`focus`/`struct`).

### TracePlayer

| Member | Role |
|--------|------|
| `load(doc)` | Reduce document; reset index to 0 |
| `seek(i)` | Jump to frame (clamped) |
| `next()` / `previous()` | Step ±1 |
| `length` | Frame count |
| `currentFrame` / `current` | Frame at index |
| `previousFrame` | Prior frame (diff animation) |
| `restart()` / `clear()` | Reset / unload |

### Bootstrap

Seed structures with `metadata.initial` — at least one of
`array | list | stack | queue | map | tree | heap | graph | trie | table | output`.
v0.1 array teaching typically uses `initial.array`.
`assign` never seeds or mutates structures. See [docs/TRACE.md](../../docs/TRACE.md)
and [docs/TRACE_IR.md](../../docs/TRACE_IR.md).

JSON Schema: [`schema/trace-v0.1.json`](./schema/trace-v0.1.json),
[`schema/trace-v0.2.json`](./schema/trace-v0.2.json).

## Test

```bash
npm run test -w @algoverse/trace
# or from root:
npm run test:trace
```
