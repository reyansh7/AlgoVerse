# Contract: Plugin API

**Status:** Authoritative for what exists today; reserved shape for the future.
**Evidence:** `packages/core/src/plugins.ts`, `sdk/python/algoverse/instrument/structures/`, story layer.

AlgoVerse is plugin-*shaped* but deliberately not yet plugin-*complete*.
This contract records the extension seams that exist and work, and reserves —
without overpromising — the future plugin surface. Do not build against the
reserved sections.

---

## 1. What exists today

### 1.1 Core authoring registries (`@algoverse/core`)

`packages/core/src/plugins.ts` provides in-memory registries:

| API | Purpose |
|-----|---------|
| `defineAlgorithm` / `registerAlgorithm` | Author an algorithm adapter (`execute(ctx, input)`) with optional input schema |
| `registerVisualizer` / `registerRenderer` | Mount/update/dispose custom renderer plugins |
| `registerTheme` / `getTheme` | Theme registration (dark/light/high-contrast/color-blind ship built-in) |
| `listAlgorithms` / `getAlgorithm` / `getRenderer` | Registry lookup |

Contract: registry entries are plain data + functions, no lifecycle framework,
no async loading. Errors are typed (`ConfigurationError`,
`RendererError`) from `core/errors.ts`.

### 1.2 Python structure plugins (`sdk/python`)

Structure tracing is pluggable on the producer side:

- Base class `TraceStructure` (`instrument/structures/base.py`): sets
  `_algoverse_structure = True`, emits **only** through a `Trace` instance,
  bootstraps via `metadata.initial.<key>`, implements `flush()`.
- Shipped plugins: `TraceArray`, `TraceStack`, `TraceQueue`, `TraceMap`,
  `TraceTree`, `TraceHeap`, `TraceGraph`, `TraceLinkedList`, `TraceTable`,
  `TraceTrie`.
- Plugin events must stay inside the Trace vocabulary (see
  [TRACE_SPEC.md](./TRACE_SPEC.md)); a plugin that needs a new event type
  requires a wire-version decision first.
- v0.2-emitting plugins flip the document version to `"0.2"` automatically.

### 1.3 Story profiles (producer-side, opt-in, scheduled for removal)

`sdk/python/algoverse/story/` can rewrite raw traces into teaching narratives
(`apply_story`) when a caller passes `story="auto"` or a named profile.
`@visualize` defaults to `story="off"`. Profiles must never inject state that
did not occur and must never leak into player/renderer code. Prefer
`algoverse.emit(...)`.

## 2. Reserved (do not build yet)

The future plugin system may let third parties contribute without touching the
core player:

- structure detection heuristics,
- state projections (custom structure → visualization state),
- renderers and layout strategies,
- semantic explanation contributors.

Clean contracts come first (this file + TRACE_SPEC + RENDERER_API);
implementation lands with the plugin phase (roadmap v0.4). Nothing here is
guaranteed until then.

## 3. Rules for all extensions (present and future)

1. Extensions observe execution; they cannot fabricate it.
2. No algorithm ids as dispatch keys anywhere in the extension surface.
3. Extension failures degrade gracefully — a broken plugin disables its own
   contribution, never the core pipeline.
4. New semantic requirements go through the Trace contract first.
