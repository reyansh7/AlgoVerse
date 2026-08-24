/**
 * @algoverse/trace — public API
 *
 * Pure TypeScript. Zero React / DOM / GSAP.
 */

export {
  TRACE_VERSION,
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TRACE_VERSIONS,
} from "./schema";
export type {
  TraceDocument,
  TraceSource,
  TraceSourceLocation,
  TraceRuntime,
  TraceMetadata,
  TracePresentation,
  TraceInitialState,
  TraceVersion,
  TraceGraphNode,
  TraceGraphEdge,
  TraceTreeNode,
  Frame,
  FrameHighlights,
  FrameStructures,
  FrameFocus,
} from "./schema";

export { TRACE_EVENT_TYPES, TRACE_V02_EVENT_TYPES } from "./events";
export type {
  TraceEvent,
  TraceEventType,
  HighlightKind,
  TraceSourceSpan,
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
} from "./events";

export { reduceTrace, reduceTraceDetailed, applyTraceEvent } from "./reduce";
export type { ExecutionStats } from "./reduce";
export { TracePlayer } from "./player";
export {
  parseTrace,
  serializeTrace,
  validateTrace,
  TraceValidationError,
} from "./serializer";
export { TraceRecorder } from "./recorder";
