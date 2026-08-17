# Trace format v0.1

Portable, language-independent execution document.

## Document

```json
{
  "version": "0.1",
  "language": "python",
  "algorithm": "bubble_sort",
  "source": { "path": "examples/bubble.py", "code": "..." },
  "metadata": { "initial": { "array": [5, 1, 4, 2] } },
  "events": []
}
```

- `language` is metadata only — renderers **must ignore** it.
- **Structure bootstrap (v0.1):** the array must be seeded via `metadata.initial.array` only.
- `assign` is a pure variable assignment. It never seeds or mutates `structures`.
- `write` is the semantic array mutation event (`{ i, value }`). It updates `structures.array[i]`.
- Variable names are user-defined and must not affect rendering or structure initialization.

### Changelog (v0.1 clarifications)

- **Bootstrap:** Removed name-based seeding via `assign("array"|"nums", …)`. Emitters that relied on assign-only bootstrap must set `metadata.initial.array`.
- **`write`:** Added as the universal array-slot mutation event. `assign` remains variables-only. Envelope version remains `0.1`.
- **Story / phase:** Educational stories may attach optional `data.phase` labels (e.g. `"Pass 2: Find the minimum"`) for timeline chaptering. Existing traces without `phase` remain valid.

## Events

| type | data |
|------|------|
| `assign` | `{ name, value }` — variables only; never mutates the displayed array |
| `write` | `{ i, value }` — mutates `structures.array[i]` |
| `compare` | `{ i, j, values?, kinds?, phase? }` |
| `swap` | `{ i, j, phase? }` — mutates `structures.array` |
| `call` | `{ frame, args?, phase? }` |
| `return` | `{ frame, value?, phase? }` |
| `line` | `{ line }` — implementation detail; stories omit these |
| `highlight` | `{ indices?, kinds?, sorted?, clear?, phase? }` |

Every event has `timestamp: number` and optional `line`, `description`.

### Story / phase expectations

Algorithm Story profiles rewrite instrumented traces into teaching frames:

- Bubble / Selection / Insertion handle `[]` with a single truthful completion:
  “The array is empty, so it is already sorted.”
- Whole-array instrumented snapshots (`assign` of `array`) become one or more `write` events for Insertion / Merge / Quick.
- Timeline chapters prefer `data.phase` or short description prefixes such as
  `Pass 2: Find the minimum`, `Partition around pivot`, `Merge [0..1]`.

See also: [TRACE_PLAYER.md](./TRACE_PLAYER.md), [ARRAY_PLUGIN.md](./ARRAY_PLUGIN.md), [MIGRATION.md](./MIGRATION.md), [FRAMES.md](./FRAMES.md).

## TypeScript

```ts
import { parseTrace, reduceTrace, TracePlayer, TraceRecorder } from "@algoverse/trace";

const r = new TraceRecorder({
  algorithm: "demo",
  metadata: { initial: { array: [3, 1] } },
});
r.compare(0, 1, { values: [3, 1] });
r.swap(0, 1);
r.write(0, 1); // semantic slot write
const doc = r.toDocument();
const frames = reduceTrace(doc);
```

## Python

```python
from algoverse import Trace

tr = Trace(
    algorithm="bubble_sort",
    metadata={"initial": {"array": [5, 1, 4, 2]}},
)
tr.assign("array", [5, 1, 4, 2])  # variable panel only; does not seed structure
tr.compare(0, 1, values=[5, 1])
tr.swap(0, 1)
tr.write(0, 1)  # semantic array write (mutates the visual array when reduced)
tr.return_("bubble_sort", value=[1, 2, 4, 5])
tr.save("out.trace.json")  # file export (not write())
```
