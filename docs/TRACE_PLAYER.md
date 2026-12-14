# Trace Player ↔ frontend

> **Archived.** This describes the original Next.js Trace Player, which now lives
> in `legacy/web-app/` and is unsupported (see its README). Paths below such as
> `src/…` and `public/traces/` are relative to that directory. Studio
> (`studio/`, opened with `algoverse open`) is the supported viewer.

How `/trace` consumes Trace documents without renderer rewrites.

```text
TraceDocument JSON
        │
        ▼
 parseTrace (@algoverse/trace)
        │
        ▼
 TracePlayer.load → reduceTrace → Frame[]
        │
        ▼
 playerStore (React binding / scrubber)
        │
        ▼
 frameToExecutionState(Frame) → ExecutionState
        │
        ▼
 StructureStage → ArrayRenderer / …  (structure presence only)
```

## Entry points

| Entry | Behavior |
|-------|----------|
| `/trace` | Loads built-in sample (`public/samples/bubble.trace.json`) |
| `/trace?src=/traces/foo.json` | Fetches that public URL (CLI writes here) |
| **Upload** | File picker for `.trace.json` |
| **Drop zone** | Drag a `.trace.json` onto the stage |
| **Paste** | Expand “Paste trace JSON” and parse |
| **Load sample** | Re-fetch the bubble sample |

Paste documents must include `metadata.initial.array` (v0.1).

## UI chrome

| Control | Notes |
|---------|--------|
| `TracePlaybackControls` | Bound to `playerStore` (not Learn `PlaybackControls`) |
| Keyboard | Space = play/pause · ← / → = step (when a trace is loaded) |
| Variables / Event log / Source | Shared panels; source shows a hint if `source.code` is missing |

Empty playback: controls are disabled until frames exist.

## Rules

- **Source of truth:** `TraceDocument` / `Frame` from `@algoverse/trace`.  
- **Website DTO:** `ExecutionState` is an adapter output for existing panels/renderers.  
- **Routing:** `StructureStage` never reads language, algorithm id, or SDK.  
- **Learn / Playground:** still use `playback-store`; unchanged by this path.  

## Key files

| Role | Path |
|------|------|
| Page | `src/app/trace/page.tsx` |
| Workspace | `src/components/trace/TraceWorkspace.tsx` |
| Document store | `src/store/traceStore.ts` |
| Player binding | `src/store/playerStore.ts` |
| Frame → UI | `src/engine/state/frame-to-execution.ts` |
| Router | `src/renderers/StructureStage.tsx` |
| Pure engine | `packages/trace/src/player.ts` (`load`, `seek`, `next`, `previous`, `length`, `currentFrame`) |
| Playback chrome | `src/panels/Timeline/TracePlaybackControls.tsx` |

CLI opens this page via `?src=/traces/<file>` after validation (`cli/src/serve.ts`).
