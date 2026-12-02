/**
 * @algoverse/trace — public API
 *
 * Pure TypeScript. Zero React / DOM / GSAP.
 */

export {
  TRACE_VERSION,
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TRACE_VERSION_V03,
  TRACE_VERSIONS,
} from "./schema";
export type {
  TraceDocument,
  TraceSource,
  TraceSourceLocation,
  TraceRuntime,
  TraceMetadata,
  TraceOutcome,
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
  FrameExecution,
  FrameLoop,
  FrameScope,
} from "./schema";

export {
  TRACE_EVENT_TYPES,
  TRACE_V01_EVENT_TYPES,
  TRACE_V02_EVENT_TYPES,
  TRACE_V03_EVENT_TYPES,
  minVersionForEvent,
} from "./events";
export type {
  TraceEvent,
  TraceEventType,
  HighlightKind,
  TraceSourceSpan,
  TraceOutcomeStatus,
  TraceErrorKind,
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
  ProgramStartEvent,
  ProgramEndEvent,
  BranchEvent,
  BranchKind,
  LoopEnterEvent,
  LoopIterationEvent,
  LoopExitEvent,
  LoopExitReason,
  BreakEvent,
  ContinueEvent,
  ScopeEnterEvent,
  ScopeExitEvent,
  ScopeKind,
  VariableReadEvent,
  VariableDeleteEvent,
  IndexReadEvent,
  SemanticEvent,
  ErrorEvent,
} from "./events";

export { reduceTrace, reduceTraceDetailed, applyTraceEvent } from "./reduce";
export type { ExecutionStats } from "./reduce";
export { TraceReplay, DEFAULT_CHECKPOINT_INTERVAL } from "./replay";
export type { TraceReplayOptions } from "./replay";
export { TracePlayer } from "./player";
export type { TracePlayerLoadOptions } from "./player";
export {
  parseTrace,
  serializeTrace,
  validateTrace,
  TraceValidationError,
} from "./serializer";
export { TraceRecorder } from "./recorder";
