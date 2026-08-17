/**
 * AlgoVerse Trace IR — public event vocabulary (v0.1 + v0.2).
 *
 * Renderers never see events — they consume frames produced by reduce().
 * Player/orchestrator must not branch on algorithm names.
 */

/** Semantic highlight roles used by structure views. */
export type HighlightKind =
  | "comparing"
  | "swapped"
  | "selected"
  | "sorted"
  | "pivot"
  | "found"
  | "current"
  | "searching"
  | "left"
  | "right"
  | "merged"
  | "minimum"
  | "active"
  | "visited"
  | "write"
  | "focus";

export type TraceEventType =
  | "assign"
  | "write"
  | "compare"
  | "swap"
  | "call"
  | "return"
  | "line"
  | "highlight"
  | "node"
  | "edge"
  | "link"
  | "focus"
  | "struct";

/** Optional source span on an event (v0.2). */
export interface TraceSourceSpan {
  path?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
}

interface TraceEventBase {
  /** Monotonic clock within the trace (emitter-defined units). */
  timestamp: number;
  /** Optional 1-based source line; mirrored onto the frame. */
  line?: number;
  /** Optional human narration for this step. */
  description?: string;
  /** Optional precise source span (v0.2). */
  source?: TraceSourceSpan;
}

/** Bind a name to a value. Pure variable assignment — never seeds structures. */
export interface AssignEvent extends TraceEventBase {
  type: "assign";
  data: {
    name: string;
    value: unknown;
  };
}

/** Write one value to an array slot. Unlike assign, this mutates structures.array. */
export interface WriteEvent extends TraceEventBase {
  type: "write";
  data: { i: number; value: unknown; phase?: string };
}

/** Compare two array indices (and optional raw values). */
export interface CompareEvent extends TraceEventBase {
  type: "compare";
  data: {
    i: number;
    j: number;
    values?: unknown[];
    kinds?: Record<string, string>;
    phase?: string;
  };
}

/** Swap two array indices in place. */
export interface SwapEvent extends TraceEventBase {
  type: "swap";
  data: {
    i: number;
    j: number;
    phase?: string;
  };
}

/** Enter a named call frame (stack depth +1). */
export interface CallEvent extends TraceEventBase {
  type: "call";
  data: {
    frame: string;
    args?: Record<string, unknown>;
    phase?: string;
  };
}

/** Leave a named call frame (stack depth -1). */
export interface ReturnEvent extends TraceEventBase {
  type: "return";
  data: {
    frame: string;
    value?: unknown;
    phase?: string;
  };
}

/** Explicit program-counter update without other side effects. */
export interface LineEvent extends TraceEventBase {
  type: "line";
  data: {
    line: number;
  };
}

/** Update visual highlights on indices / nodes / edges. */
export interface HighlightEvent extends TraceEventBase {
  type: "highlight";
  data: {
    indices?: number[];
    kinds?: Record<string, string>;
    sorted?: number[];
    clear?: boolean;
    phase?: string;
    nodes?: string[];
    edges?: string[];
  };
}

/** Create / update / delete a named entity (tree, graph, list, trie). */
export interface NodeEvent extends TraceEventBase {
  type: "node";
  data: {
    op: "create" | "update" | "delete";
    id: string;
    structure?: string;
    value?: unknown;
    parent?: string | null;
    phase?: string;
  };
}

/** Create / update / delete an edge between entities. */
export interface EdgeEvent extends TraceEventBase {
  type: "edge";
  data: {
    op: "create" | "update" | "delete";
    id: string;
    from: string;
    to: string;
    structure?: string;
    label?: string;
    phase?: string;
  };
}

/** Named reference / pointer relationship. */
export interface LinkEvent extends TraceEventBase {
  type: "link";
  data: {
    name: string;
    from?: string | null;
    to?: string | null;
    phase?: string;
  };
}

/** Camera / attention focus target. */
export interface FocusEvent extends TraceEventBase {
  type: "focus";
  data: {
    entity?: string;
    structure?: string;
    index?: number;
    phase?: string;
  };
}

/** Replace a whole named structure (stack, queue, map, table, heap). */
export interface StructEvent extends TraceEventBase {
  type: "struct";
  data: {
    name: string;
    value: unknown;
    phase?: string;
  };
}

export type TraceEvent =
  | AssignEvent
  | WriteEvent
  | CompareEvent
  | SwapEvent
  | CallEvent
  | ReturnEvent
  | LineEvent
  | HighlightEvent
  | NodeEvent
  | EdgeEvent
  | LinkEvent
  | FocusEvent
  | StructEvent;

export const TRACE_EVENT_TYPES: readonly TraceEventType[] = [
  "assign",
  "write",
  "compare",
  "swap",
  "call",
  "return",
  "line",
  "highlight",
  "node",
  "edge",
  "link",
  "focus",
  "struct",
] as const;

/** Events introduced in Trace IR v0.2. */
export const TRACE_V02_EVENT_TYPES: readonly TraceEventType[] = [
  "node",
  "edge",
  "link",
  "focus",
  "struct",
] as const;
