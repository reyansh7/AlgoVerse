# Contract: Trace Specification (Trace IR)

**Status:** Authoritative contract · derived from `@algoverse/trace` v0.3 implementation, its test suite, and existing fixtures.
**Enforcement:** `npm run test:schemas` (JSON Schemas + validator parity), `npm run test -w @algoverse/trace`, `npm run test:corpus` (reduction back-compat), `npm run test:conformance`, `npm run test:crosslang`.

The TraceDocument is the single public interchange format of AlgoVerse.
Language tracers are producers; players, reducers, renderers are consumers.
Consumers never branch on `algorithm`, `language`, or producer SDK.

---

## 1. Envelope

```json
{
  "version": "0.1 | 0.2 | 0.3",
  "language": "python|cpp|java|…",
  "algorithm": "string id",
  "source":   { "path?", "code?", "locations?[]" },
  "runtime":  { "name?", "version?" },
  "outcome?": { "status", "error?", "durationMs?" },
  "metadata": {
    "initial":      { "<structureKey>": … },
    "story?":       { … },
    "presentation?": { "primaryStructure?", "views?[]", "roles?" }
  },
  "events": [ TraceEvent, … ]
}
```

Required top-level fields: `version`, `language`, `algorithm`, `metadata`,
`events`. `language` and `algorithm` are **metadata only** — consumers must
ignore them for rendering decisions. `metadata.presentation` is
producer-owned staging intent (`primaryStructure`, ordered `views`,
structure `roles`); consumers must not invent it from algorithm names and must
not treat it as an algorithm signal.

### 1.1 Outcome (v0.3)

`outcome.status` ∈ `success · syntax_error · compile_error · runtime_error ·
timeout · memory_limit · recursion_limit · cancelled`.

- Any status other than `success` **requires** `outcome.error`
  (`{ kind, message, name?, source?, atEvent? }`). A failure that does not say
  what failed is not a structured failure.
- `outcome.error.atEvent` is an index into `events[]` — the point at which the
  failure was observed. Frames before it remain valid and replayable.
- An **absent** `outcome` means "not reported", which is what every v0.1/v0.2
  document means. Consumers must not read absence as success.
- `outcome` on a document declaring `"0.1"` or `"0.2"` is a validation error.

## 2. Bootstrap (`metadata.initial`)

- **v0.1:** requires `array: (number|string)[]`. Nothing else seeds structures.
- **v0.2:** requires at least one key of:
  `array · list · stack · queue · map · tree · heap · graph · trie · table · output`.
- **v0.3:** requires `initial` to be present, but it **may be empty**. A program
  that touches no visualizable structure (`x = 10; if x > 5: x += 2`) is a
  legitimate trace; forcing it to declare an array it never had would be
  fabrication.
- Structures are **never** inferred from variable names or `assign` events.
  This was a deliberate breaking clarification inside v0.1 (recorded in
  `docs/TRACE.md` changelog) before external adopters existed.
- Entity-bearing structures use stable string ids (`nodes[].id`, edge
  `from`/`to`). See §5 Entity identity.

## 3. Event vocabulary

28 event types (8 from v0.1, 5 from v0.2, 15 from v0.3). Every event carries:

| Field | Requirement |
|-------|-------------|
| `type` | one of the 28 (whitelisted) |
| `timestamp` | finite number, emitter-defined clock, **monotonically increasing in array order** |
| `line?` | optional 1-based source line |
| `description?` | optional narration string |
| `source?` | optional span `{ path?, line?, column?, endLine?, endColumn? }` (v0.2) |
| `data` | object, per-type shape below |

Shared (v0.1 + v0.2):

| type | `data` | Semantics |
|------|--------|-----------|
| `assign` | `{ name, value }` | Pure variable bind. Never touches structures. |
| `write` | `{ i, value, phase? }` | Mutates dense vector slot(s) — applies to both `structures.array` and `structures.heap` when present. |
| `compare` | `{ i, j, values?, kinds?, phase? }` | Observation only. Records `variables.__compare`; default highlights both indices as `comparing` unless `kinds` overrides. |
| `swap` | `{ i, j, phase? }` | Exchange two dense-vector slots in place. Mutates structures, not variables. |
| `call` | `{ frame, args?, phase? }` | Push call stack; spread `args` into variables. |
| `return` | `{ frame, value?, phase? }` | Pop matching frame (by name, fallback top); set `result`; list-valued returns populate `structures.output`. |
| `line` | `{ line }` | Program-counter update without side effects. |
| `highlight` | `{ indices?, kinds?, sorted?, clear?, nodes?, edges?, phase? }` | Visual selection state. `clear:true` resets highlights first; `sorted` merges cumulatively. |

v0.2 additions (their presence flips a trace's effective version):

| type | `data` | Semantics |
|------|--------|-----------|
| `node` | `{ op: "create"\|"update"\|"delete", id, structure?, value?, parent?, phase? }` | Entity mutation routed by `structure`: `graph` → graph nodes; `list` → list projection over graph nodes; `tree`/`trie` → node trees with parent wiring (first node becomes root). |
| `edge` | `{ op, id, from, to, structure?, label?, phase? }` | Edge mutation; additionally wires `left`/`right` on tree/trie parent nodes. |
| `link` | `{ name, from?, to?, phase? }` | Named reference/pointer relationship stored in `frame.links`. |
| `focus` | `{ entity?, structure?, index?, phase? }` | Camera/attention target; mirrored into highlights. |
| `struct` | `{ name, value, phase? }` | Whole-structure replace for snapshot-shaped structures (stack, queue, map, table, heap). |

v0.3 additions — *what the program did*, as opposed to *what changed*:

| type | `data` | Semantics |
|------|--------|-----------|
| `program.start` | `{ entry? }` | First event of a run. |
| `program.end` | `{ status? }` | Last event, emitted on success **and** failure; mirrors `outcome.status` so a truncated stream still self-describes. |
| `branch` | `{ taken, kind?, label?, phase? }` | A condition was evaluated. `taken` is **required** and is the *observed* outcome — never an assumed one. |
| `loop.enter` | `{ id, kind?, label? }` | Enter a loop construct once (not per iteration). `id` is stable for the syntactic loop. |
| `loop.iteration` | `{ id, n, value? }` | One pass of the body; `n` is 0-based and monotonic within the loop. |
| `loop.exit` | `{ id, iterations?, reason? }` | Leave the loop. `reason` ∈ `normal·break·return·exception`. |
| `break` / `continue` | `{ loopId? }` | Jump executed. A `break` is followed by a `loop.exit` with `reason: "break"`. |
| `scope.enter` | `{ id, kind?, name? }` | Enter a lexical scope. `kind` ∈ `module·function·block·comprehension·except`. |
| `scope.exit` | `{ id }` | Leave it. |
| `variable.read` | `{ name, value? }` | Observation only — reducing it must not change state. |
| `variable.delete` | `{ name }` | Binding removed (`del x`, or scope teardown). |
| `index.read` | `{ i, value?, structure?, phase? }` | Read counterpart of `write`. Highlights, never mutates. |
| `semantic` | `{ op, targets?, structure?, values?, note?, phase? }` | Explicit annotation. See §3.2. |
| `error` | `{ kind, message, name?, stack? }` | Structured failure, in-stream. `kind` uses the same taxonomy as `outcome.error.kind`. |

### 3.1 Names deliberately *not* introduced

`function.call`, `function.return`, `variable.create`, `variable.write`,
`index.write` and `statement.enter` are **not** event types. `call`, `return`,
`assign`, `write` and `line` already are those events, and the IR forbids two
spellings of one fact. Equivalence for external readers:

| Common name | AlgoVerse event |
|-------------|-----------------|
| `function.call` / `function.return` | `call` / `return` |
| `variable.create` / `variable.write` | `assign` |
| `index.write` | `write` |
| `statement.enter` | `line` |

`statement.exit`, `expression.evaluate`, `arithmetic` and `logical` are also
absent: each multiplies event volume for marginal reconstruction value, and no
producer emits them. They are candidates for a future `detail: "expression"`
level, not core v0.3.

`call` and `scope.enter` are **both** emitted for a function body and are not
redundant: `call` is the call-stack fact, `scope.enter` is the name-binding
region. Comprehensions and blocks scope without calling.

### 3.2 `semantic` — the extension point

`op` is an **open string**, not an enum (`swap`, `visit`, `push`, `pop`,
`enqueue`, `dequeue`, `insert`, `remove`, `link`, `unlink`, `relax`, …).

- Consumers **must** treat an unrecognized `op` as an opaque label and keep
  working. Adding a new op must never require a consumer code change.
- `op` is **not** an algorithm name. `bubble_sort.pass`, `dfs.step`,
  `dijkstra.step` and similar are forbidden.
- **A semantic event annotates; it never mutates.** `semantic` with
  `op: "swap"` does *not* move data — the producer must also emit the real
  `swap`. Reducing an annotation into a state change would be inventing a
  transition that was never observed.
- Semantic events are **optional**. Ordinary user code must produce a useful
  trace with none present.

Highlight kinds (closed vocabulary): `comparing swapped selected sorted pivot
found current searching left right merged minimum active visited write focus`.
Producers may attach `data.phase` labels for timeline chaptering; they are
narrative metadata, never rendering logic.

## 3.3 Execution hierarchy is derived, not stored

Events carry no `parent`, `frameId` or event `id`. The execution tree is
reconstructed by replay from correctly paired enter/exit events — `call`/
`return`, `scope.enter`/`scope.exit`, `loop.enter`/`loop.exit` — by keeping a
stack of open nodes and attaching each event to the top of it. The currently
open `call` node *is* the current frame, so recursion is disambiguated without
a stored frame id. Storing parent pointers would inflate every event to
re-encode information the ordering already carries.

This makes §4's pairing rules load-bearing rather than advisory.

## 4. Event ordering rules

1. Events apply strictly in array order; each event produces exactly one frame.
2. `timestamp` is monotonic non-decreasing across the array (emitter clock;
   integer ticks are conventional but any finite number is valid).
3. A `return` for a frame not on the call stack pops the top frame (documented
   fallback); emitters should emit balanced `call`/`return` pairs.
4. Structure bootstrap happens once at reduce time from `metadata.initial`;
   events then mutate that state. No event may retroactively change the
   bootstrap.

## 5. Entity identity

Stable string ids are mandatory for entities: nodes, edges, links, and
entity-bearing structures. If an entity moves or changes value, emit
`update`/`swap`/`write` against the **same id/index** — do not delete and
recreate it. Identity preservation is what makes animation smooth and makes
swaps semantically distinguishable from move+create+delete.

## 6. Source mapping

Emitters should preserve source information where observable:

- event-level `line` (cheap, always available from instrumentation),
- optional `source` spans `{ path, line, column, endLine, endColumn }`,
- document-level `source.locations[]` for code↔event correlation.

Consumers use these to synchronize source highlighting with playback. They
are optional; absence degrades gracefully.

## 7. Versioning & compatibility

| Rule | Detail |
|------|--------|
| Wire versions | `"0.1"`, `"0.2"`, `"0.3"` (`TRACE_VERSIONS`). Latest = `"0.3"`. |
| Forward compatibility | Every v0.1 document is a valid v0.2 and v0.3 document, and reduces **byte-identically** under the latest reducer (enforced by the schema compat gate plus `npm run test:corpus`). |
| Adding events | New event types require a new wire version unless purely additive metadata inside `data`. |
| Breaking changes | Any semantic change to existing events or bootstrap rules requires a new version plus a documented migration path. Never silently break old traces. |
| Package vs IR versions | Package releases are independent of the IR wire version. |

### 7.1 Version floor rule (enforced)

**A document must declare a version high enough to express its own contents.**

`minVersionForEvent(type)` gives the version that introduced each event.
`validateTrace` rejects any document whose declared `version` is lower than the
maximum required by its events — e.g. a `struct` event under `"0.1"`, or a
`loop.enter` under `"0.2"`.

Without this rule a newer producer could ship meaningful events under an old
header and every older reader would drop them with no signal, which is exactly
the "silently interpret incompatible traces" failure mode versioning exists to
prevent. `TraceRecorder` raises its own header automatically from the events it
recorded, so producers built on it cannot violate the rule. (This rule caught a
real pre-existing defect: `learnEventsToTrace` was emitting `struct` under a
`"0.1"` header.)

### 7.2 What v0.3 does *not* change

v0.3 is strictly additive. It introduces no new required fields, renames
nothing, and changes no existing event's semantics. The one relaxation is
§2's empty `metadata.initial`, which widens what is accepted rather than
narrowing it.

Frames gain an optional `execution` block that is **absent** — not
`undefined`-valued — unless a v0.3 event occurs, so v0.1/v0.2 documents reduce
to exactly the frames they always did.

## 8. Validation

Two synchronized layers, both executable in CI:

1. **JSON Schemas** — `packages/trace/schema/trace-v0.{1,2,3}.json`
   (draft 2020-12). Each schema is a superset of its predecessor, so the v0.3
   schema accepts all three versions. Validated for every canonical fixture by
   `npm run test:schemas`, which checks each document against both its own
   schema and the latest one.
2. **Runtime validator** — `parseTrace` / `validateTrace`
   (`packages/trace/src/serializer.ts`). Hand-written with actionable,
   path-carrying errors (`TraceValidationError.path`) and hints referencing the
   docs. Deliberately more permissive than the schemas on unknown envelope
   fields; per-event `data` requirements are enforced here.

Parity rule: any canonical fixture accepted by the schemas must be accepted by
the runtime validator. `scripts/check-schemas.mjs` fails if they diverge.

## 9. Reduction (state reconstruction)

`reduceTrace(doc)` folds events into **absolute frames**, one per event:
`Frame { step, line, algorithm, variables, structures, highlights, focus?,
links, operation, description, callStack }`.

- Frames are absolute snapshots (deep-cloned), so seeking is O(1) per access
  and scrubbing never replays history. The cost is O(events x state) memory.
- `reduceTraceDetailed` additionally reports stats
  (`comparisons, swaps, assignments, accesses?, calls, returns, maxDepth,
  duration, eventCount`).
- The reducer contains no algorithm knowledge. Its full semantics are pinned
  by `packages/trace/src/reduce.test.ts`, the replay goldens
  (`packages/trace/conformance/goldens/replay/`), and the back-compat corpus
  (`packages/trace/conformance/corpus/`, run by `npm run test:corpus`).

### 9.1 Checkpointed replay

`TraceReplay` is the memory-bounded alternative to `reduceTrace` for long runs.
It keeps the initial state plus a checkpoint every `checkpointInterval` events
(default **64**) and reconstructs any other step by replaying forward from the
nearest checkpoint at or before it. Sequential playback resumes from a cursor,
so stepping forward never re-replays.

**Checkpoints are not part of the wire format.** The IR has no checkpoint
field and does not need one: checkpoints are fully derivable from
`metadata.initial` plus the event stream. This is a reducer-internal
optimization, and a v0.3 document written by a producer that has never heard
of checkpoints replays identically.

The contract is one line, asserted for every fixture across forward, backward
and random access at six interval settings in `replay.test.ts`:

> `new TraceReplay(doc).frameAt(i)` is deep-equal to `reduceTrace(doc)[i]`
> for every `i`.

Measured on a synthetic 24,335-event sort over a 140-element array
(`npm run bench:mem`):

| mode | snapshots held | retained | vs eager | build | per sequential step | per cold seek |
|------|---------------|----------|----------|-------|--------------------|---------------|
| eager `reduceTrace` | 24,335 | 64.97 MB | 100% | 65.1 ms | – | – |
| `cp=16` | 1,521 | 4.14 MB | 6.4% | 21.1 ms | 0.90 µs | 5.3 µs |
| **`cp=64` (default)** | 381 | 1.04 MB | **1.6%** | 17.6 ms | 0.84 µs | 14.0 µs |
| `cp=256` | 96 | 0.26 MB | 0.4% | 17.6 ms | 0.84 µs | 48.5 µs |

The default trades a 14 µs cold seek — imperceptible against a frame budget —
for a 62x reduction in retained memory. Sequential cost is flat across
intervals, which is the property that matters for playback.

**Current consumer status:** `packages/trace` `TracePlayer` reconstructs through
`TraceReplay`. Sequential `next()` reuses the replay cursor; `frames` still
materializes the full array on first access because the web timeline lists
every step (`src/store/playerStore.ts` copies `[...player.frames]`). Saved
traces replay without re-executing the original program.

## 10. Frame semantics (consumer view)

- `structures` exposes exactly what exists after this event — seeded from
  bootstrap, mutated per §3. Renderers route on presence of these keys.
- `highlights` carry indices/nodes/edges/kinds/sorted; prefer them over
  variable-name conventions.
- `operation` is the raw last-event type; `description` is producer narration.
- `callStack` is frame names innermost-last.

Full consumer obligations: [`RENDERER_API.md`](./RENDERER_API.md).

## 11. Cross-language conformance

Equivalent programs in Python/C++/Java must reduce to **semantically
equivalent** traces: same algorithm id, same generic event types present,
same final reduced state for equivalent inputs. Byte-identical event streams
are explicitly *not* required — programs legitimately differ. Enforced by
`npm run test:crosslang` over `packages/trace/conformance/crosslang/*.spec.json`.

## 12. Known ambiguities (tracked)

These are honest open points; do not build on their current behavior:

1. `node` events targeting `structure:"list"` project onto the *graph*
   structure (plus a mirrored list view in some consumers). Whether `list`
   deserves first-class node storage is deferred to the renderer-parity phase.
2. `heap` participates in dense-vector writes/swaps alongside `array` (dual
   sync). Acceptable today; revisit if heap ever needs independent slots.
3. Unknown `node.structure` values default to `tree`. Producers should always
   set `structure` explicitly.
