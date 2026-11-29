# AlgoVerse Trace IR

**Status:** Teaching-platform source of truth  
**Versions:** `0.1` (array-only, still valid) · `0.2` (multi-structure) · `0.3` (execution semantics)

> The authoritative, enforced contract lives at
> [`contracts/TRACE_SPEC.md`](./contracts/TRACE_SPEC.md); this document remains
> accurate and is kept as the concise overview.

Language tracers (Python, C++, Java) are **producers**. The Player, orchestrator, renderers, explain, timeline, and camera are **consumers** of this IR only.

Renderers and the Player **never** branch on `algorithm` or language-specific logic.

---

## Envelope

| Field | Role |
|-------|------|
| `version` | `"0.1"` \| `"0.2"` \| `"0.3"` |
| `language` | Metadata only (`python` / `cpp` / `java` / …) — ignored by viz |
| `algorithm` | Metadata id for catalogs — ignored by viz |
| `source` | Optional `{ path, code, locations? }` |
| `runtime` | Optional `{ name, version }` (v0.2) |
| `outcome` | Optional `{ status, error?, durationMs? }` (v0.3) — how the run terminated |
| `metadata.initial` | Structure bootstrap (never inferred from `assign`) |
| `metadata.story` | Optional producer-side teaching metadata |
| `metadata.presentation` | Optional view routing (`primaryStructure`, `views`, `roles`) — ignored as algorithm signal |
| `events[]` | Ordered semantic steps |

### Outcome (`outcome`, v0.3)

`status` is one of `success` · `syntax_error` · `compile_error` · `runtime_error` ·
`timeout` · `memory_limit` · `recursion_limit` · `cancelled`. Anything other than
`success` **requires** `outcome.error` (`{ kind, message, name?, source?, atEvent? }`).

An **absent** `outcome` means "not reported" — which is what every v0.1/v0.2
document means. It does **not** mean success.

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

**v0.3:** `initial` must be present but **may be empty**. A program like
`x = 10; if x > 5: x += 2` touches no visualizable structure; requiring one
would force the producer to fabricate an array the program never had.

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

### v0.3 additions

v0.1/v0.2 events describe *what changed*. v0.3 events describe *what the
program did* — the control flow, scoping and failure that were previously
invisible and therefore had to be guessed.

**Execution lifecycle**

| Type | Purpose |
|------|---------|
| `program.start` | First event of a run (`entry?`) |
| `program.end` | Last event of a run, on success *and* failure (`status?`) |

**Control flow**

| Type | Purpose |
|------|---------|
| `branch` | A condition was evaluated — `taken` (bool, **required**), `kind?`, `label?` |
| `loop.enter` | Enter a loop construct once — `id`, `kind?`, `label?` |
| `loop.iteration` | One pass of the body — `id`, `n` (0-based) |
| `loop.exit` | Leave the loop — `id`, `iterations?`, `reason?` |
| `break` / `continue` | Jump executed — `loopId?` |

**Scopes**

| Type | Purpose |
|------|---------|
| `scope.enter` | Enter a lexical scope — `id`, `kind?`, `name?` |
| `scope.exit` | Leave it — `id` |

Function bodies emit **both** `call` and `scope.enter`: `call` is the call-stack
fact, `scope.enter` is the name-binding region. Comprehensions and blocks scope
without calling, so the two cannot be merged.

**Observation, semantics, failure**

| Type | Purpose |
|------|---------|
| `variable.read` | A binding was read — `name`, `value?` (never mutates state) |
| `variable.delete` | A binding left scope — `name` |
| `index.read` | An indexed slot was read — `i`, `value?`, `structure?` |
| `semantic` | Open-ended annotation — `op` (free string), `targets?`, `note?` |
| `error` | Structured failure in-stream — `kind`, `message`, `name?`, `stack?` |

Optional on any event: `description`, `line`, `phase` (via `data.phase` where
applicable), `source` span `{ path?, line?, column?, endLine?, endColumn? }`.

### Naming, and what v0.3 deliberately does *not* add

The prompt-level vocabulary lists `function.call` and `variable.write`. Those
are **not** added, because `call` and `assign` already are those events and the
IR forbids two spellings of one fact. The equivalences are:

| Concept | AlgoVerse event |
|---------|-----------------|
| `function.call` / `function.return` | `call` / `return` |
| `variable.create` / `variable.write` | `assign` |
| `index.write` | `write` |
| `statement.enter` | `line` |

Also deliberately absent: `statement.exit`, `expression.evaluate`,
`arithmetic`, `logical`. Each would multiply event volume for marginal
reconstruction value, and none is emitted by any producer today. They are
candidates for a future `detail: "expression"` level, not core v0.3.

`semantic.op` is an **open string**, not an enum. Consumers must treat an
unrecognized op as an opaque label and keep working. This is the single
extension point for meaning that execution events cannot express — and the
reason `swap`, `visit`, `enqueue`, `relax` need no dedicated event types.

---

## Frames (reduce output)

Absolute snapshots after each event:

- `variables`, `structures`, `highlights` (indices / nodes / edges / kinds / sorted)
- `focus` (optional entity attention)
- `links` (named references)
- `operation`, `description`, `callStack`, `line`, `step`
- `execution` (**v0.3, optional**) — `{ loops[], scopes[], branch?, status?, error? }`

`execution` is **absent** unless the document emits at least one v0.3 event, so
v0.1/v0.2 documents reduce to byte-identical frames. This is enforced by the
back-compat corpus (`npm run test:corpus`).

---

## Rules

1. Trace is the single source of truth for visualization.
2. `assign` never seeds or mutates structures.
3. Structures seed only from `metadata.initial` (plus explicit structure events).
4. Algorithm teaching narrative belongs in **producers** (`description` / `phase`), not Player code.
5. Python, C++, and Java emit the **same** JSON shape.
6. v0.1 documents must continue to reduce under the latest reducer (compat path).
7. **A document must declare a version high enough to express its own contents.**
   Emitting a `struct` event under a `"0.1"` header, or a `loop.enter` under
   `"0.2"`, is a validation error — otherwise an older reader drops meaning
   with no signal. `TraceRecorder` raises its own header automatically.
8. **A `semantic` event annotates; it never mutates.** A `semantic` with
   `op: "swap"` does *not* move data — the producer must also emit the real
   `swap`. Otherwise the reducer would invent a transition it never observed.

See also: [INSTRUMENTATION.md](./INSTRUMENTATION.md) (how Python produces these
events), [TRACE.md](./TRACE.md), [TRACE_PLAYER.md](./TRACE_PLAYER.md),
[ROADMAP.md](./ROADMAP.md).
