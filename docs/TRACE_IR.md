# AlgoVerse Trace IR

**Status:** Teaching-platform source of truth  
**Versions:** `0.1` (array-only, still valid) · `0.2` (multi-structure)

Language tracers (Python, C++, Java) are **producers**. The Player, orchestrator, renderers, explain, timeline, and camera are **consumers** of this IR only.

Renderers and the Player **never** branch on `algorithm` or language-specific logic.

---

## Envelope

| Field | Role |
|-------|------|
| `version` | `"0.1"` \| `"0.2"` |
| `language` | Metadata only (`python` / `cpp` / `java` / …) — ignored by viz |
| `algorithm` | Metadata id for catalogs — ignored by viz |
| `source` | Optional `{ path, code, locations? }` |
| `runtime` | Optional `{ name, version }` (v0.2) |
| `metadata.initial` | Structure bootstrap (never inferred from `assign`) |
| `metadata.story` | Optional producer-side teaching metadata |
| `metadata.presentation` | Optional view routing (`primaryStructure`, `views`, `roles`) — ignored as algorithm signal |
| `events[]` | Ordered semantic steps |

### Presentation (`metadata.presentation`)

Producer-owned intent for how to stage structures. Consumers **must not** invent this from `algorithm` names.

| Field | Role |
|-------|------|
| `primaryStructure` | Structure key for the main stage (`heap`, `array`, `graph`, …) |
| `views` | Ordered keys to show (e.g. `["heap","array","output"]`) |
| `roles` | Optional map: structure → `active` \| `storage` \| `destination` \| … |

### Destination region (`structures.output`)

Generic result / extracted / processed sequence. List-valued `return` events populate `output`. Not algorithm-specific.

### Bootstrap (`metadata.initial`)

**v0.1:** requires `array: (number|string)[]`.

**v0.2:** at least one of:

`array` · `list` · `stack` · `queue` · `map` · `tree` · `heap` · `graph` · `trie` · `table`

Entity-bearing structures use stable string ids (`nodes[].id`, edge `from`/`to`).

---

## Generic operations (renderer vocabulary)

Consumers understand concepts, not algorithm names:

| Concept | Typical events |
|---------|----------------|
| Access / compare | `compare`, `highlight` |
| Mutate slot | `write`, `swap` |
| Create / delete entity | `node`, `edge` |
| Relationship | `link` |
| Focus / camera | `focus` |
| Variables | `assign` |
| Control | `call`, `return`, `line` |
| Selection | `highlight` (+ optional `phase`) |

---

## Events

### Shared (v0.1 + v0.2)

`assign` · `write` · `compare` · `swap` · `call` · `return` · `line` · `highlight`

### v0.2 additions

| Type | Purpose |
|------|---------|
| `node` | Create/update/delete a graph/tree/trie/list node (`op`, `id`, optional `value`, `parent`, `structure`) |
| `edge` | Create/update/delete an edge (`op`, `id`, `from`, `to`, `structure`) |
| `link` | Declare/update a named reference (`name`, `from`, `to`) |
| `focus` | Mark camera/attention target (`entity`, `structure?`, `index?`) |
| `struct` | Whole-structure replace for stack/queue/map/table (`name`, `value`) |

Optional on any event: `description`, `line`, `phase` (via `data.phase` where applicable), `source` span `{ path?, line?, column?, endLine?, endColumn? }`.

---

## Frames (reduce output)

Absolute snapshots after each event:

- `variables`, `structures`, `highlights` (indices / nodes / edges / kinds / sorted)
- `focus` (optional entity attention)
- `links` (named references)
- `operation`, `description`, `callStack`, `line`, `step`

---

## Rules

1. Trace is the single source of truth for visualization.
2. `assign` never seeds or mutates structures.
3. Structures seed only from `metadata.initial` (plus explicit structure events).
4. Algorithm teaching narrative belongs in **producers** (`description` / `phase`), not Player code.
5. Python, C++, and Java emit the **same** JSON shape.
6. v0.1 documents must continue to reduce under the v0.2 reducer (compat path).

See also: [TRACE.md](./TRACE.md), [TRACE_PLAYER.md](./TRACE_PLAYER.md), [ROADMAP.md](./ROADMAP.md).
