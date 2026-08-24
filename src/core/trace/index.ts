/**
 * Re-exports @algoverse/trace for the Next.js web client.
 * Import from here inside `src/` so the website never depends on event dialects.
 */

export {
  TRACE_VERSION,
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TRACE_VERSIONS,
  TRACE_EVENT_TYPES,
  TRACE_V02_EVENT_TYPES,
  reduceTrace,
  reduceTraceDetailed,
  applyTraceEvent,
  TracePlayer,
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
  Frame,
  FrameHighlights,
  FrameStructures,
  FrameFocus,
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
  ExecutionStats,
} from "@algoverse/trace";

export {
  presentationFromMetadata,
  resolvePrimaryStructure,
} from "./presentation";
