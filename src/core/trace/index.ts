/**
 * Re-exports @algoverse/trace for the Next.js web client.
 * Import from here inside `src/` so the website never depends on event dialects.
 */

export {
  TRACE_VERSION,
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TRACE_VERSION_V03,
  TRACE_VERSIONS,
  TRACE_EVENT_TYPES,
  TRACE_V02_EVENT_TYPES,
  TRACE_V03_EVENT_TYPES,
  reduceTrace,
  reduceTraceDetailed,
  applyTraceEvent,
  TracePlayer,
  TraceReplay,
  DEFAULT_CHECKPOINT_INTERVAL,
  parseTrace,
  serializeTrace,
  validateTrace,
  TraceValidationError,
  TraceRecorder,
} from "@algoverse/trace";

export type {
  TraceDocument,
  TraceSource,
  TraceMetadata,
  TracePresentation,
  TraceInitialState,
  TraceVersion,
  TraceOutcome,
  Frame,
  FrameHighlights,
  FrameStructures,
  FrameFocus,
  FrameExecution,
  TraceEvent,
  TraceEventType,
  HighlightKind,
  AssignEvent,
  WriteEvent,
  CompareEvent,
  SwapEvent,
  CallEvent,
  ReturnEvent,
  LineEvent,
  HighlightEvent,
  NodeEvent,
  EdgeEvent,
  LinkEvent,
  FocusEvent,
  StructEvent,
  BranchEvent,
  SemanticEvent,
  ErrorEvent,
  ExecutionStats,
} from "@algoverse/trace";

export {
  presentationFromMetadata,
  resolvePrimaryStructure,
} from "./presentation";
