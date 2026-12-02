/**
 * AlgoVerse Trace IR — public event vocabulary (v0.1 + v0.2 + v0.3).
 *
 * Renderers never see events — they consume frames produced by reduce().
 * Player/orchestrator must not branch on algorithm names.
 *
 * ## Naming
 *
 * v0.1/v0.2 event names are flat (`assign`, `call`, `return`). v0.3 adds new
 * families under dotted namespaces (`loop.enter`, `scope.exit`). The existing
 * names are NOT renamed and NOT aliased — `call` *is* the function-call event,
 * `assign` *is* the variable-bind event. Adding `function.call` or
 * `variable.write` alongside them would be two spellings of one fact, which the
 * IR does not permit. The equivalence table lives in docs/contracts/TRACE_SPEC.md.
 *
 * ## Execution hierarchy
 *
 * Events carry no `parent` pointer. The execution tree is *derived* by replay
 * from correctly paired enter/exit events (`call`/`return`, `scope.enter`/
 * `scope.exit`, `loop.enter`/`loop.exit`): maintain a stack of open nodes and
 * attach each event to the top. The currently-open `call` node is also the
 * current frame, so recursion is disambiguated without a `frameId` field.
 * See `buildExecutionTree` in ./hierarchy.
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
  // v0.1
  | "assign"
  | "write"
  | "compare"
  | "swap"
  | "call"
  | "return"
  | "line"
  | "highlight"
  // v0.2
  | "node"
  | "edge"
  | "link"
  | "focus"
  | "struct"
  // v0.3 — execution lifecycle
  | "program.start"
  | "program.end"
  // v0.3 — control flow
  | "branch"
  | "loop.enter"
  | "loop.iteration"
  | "loop.exit"
  | "break"
  | "continue"
  // v0.3 — scopes
  | "scope.enter"
  | "scope.exit"
  // v0.3 — variable / data observation
  | "variable.read"
  | "variable.delete"
  | "index.read"
  // v0.3 — extensible semantics + structured failure
  | "semantic"
  | "error";

/**
 * Terminal status of a run (v0.3). Anything other than "success" means the
 * event stream is truncated at the point of failure but still replayable.
 */
export type TraceOutcomeStatus =
  | "success"
  | "syntax_error"
  | "compile_error"
  | "runtime_error"
  | "timeout"
  | "memory_limit"
  | "recursion_limit"
  | "cancelled";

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

/* ---------------------------------------------------------------- v0.3 --- */

/** First event of a run. Marks the start of observed execution. */
export interface ProgramStartEvent extends TraceEventBase {
  type: "program.start";
  data: { entry?: string };
}

/**
 * Last event of a run, emitted on success AND on failure. `status` mirrors
 * `TraceDocument.outcome.status` so a truncated stream still self-describes.
 */
export interface ProgramEndEvent extends TraceEventBase {
  type: "program.end";
  data: { status?: TraceOutcomeStatus };
}

export type BranchKind = "if" | "elif" | "else" | "while" | "ternary" | "match";

/**
 * A conditional was evaluated. `taken` records the observed outcome — this is
 * the event that lets narration say "condition was false" without guessing.
 */
export interface BranchEvent extends TraceEventBase {
  type: "branch";
  data: {
    taken: boolean;
    kind?: BranchKind;
    /** Source text of the condition, when the instrumenter can recover it. */
    label?: string;
    phase?: string;
  };
}

/**
 * Enter a loop construct (once per loop, not once per iteration).
 * `id` is stable for the syntactic loop and is what pairs with `loop.exit`.
 */
export interface LoopEnterEvent extends TraceEventBase {
  type: "loop.enter";
  data: { id: string; kind?: "for" | "while" | "comprehension"; label?: string };
}

/** One pass of a loop body. `n` is 0-based and monotonic within the loop. */
export interface LoopIterationEvent extends TraceEventBase {
  type: "loop.iteration";
  data: { id: string; n: number; value?: unknown };
}

export type LoopExitReason = "normal" | "break" | "return" | "exception";

/** Leave a loop construct. Pairs with the matching `loop.enter`. */
export interface LoopExitEvent extends TraceEventBase {
  type: "loop.exit";
  data: { id: string; iterations?: number; reason?: LoopExitReason };
}

/** `break` executed. A `loop.exit` with reason "break" follows. */
export interface BreakEvent extends TraceEventBase {
  type: "break";
  data: { loopId?: string };
}

/** `continue` executed. The next `loop.iteration` follows if the loop repeats. */
export interface ContinueEvent extends TraceEventBase {
  type: "continue";
  data: { loopId?: string };
}

export type ScopeKind = "module" | "function" | "block" | "comprehension" | "except";

/**
 * Enter a lexical scope. Function bodies emit `call` *and* `scope.enter`: the
 * former is the call-stack fact, the latter is the name-binding region. They
 * are separate because comprehensions and blocks scope without calling.
 */
export interface ScopeEnterEvent extends TraceEventBase {
  type: "scope.enter";
  data: { id: string; kind?: ScopeKind; name?: string };
}

/** Leave a lexical scope. Pairs with the matching `scope.enter`. */
export interface ScopeExitEvent extends TraceEventBase {
  type: "scope.exit";
  data: { id: string };
}

/**
 * A variable was read. There is deliberately no `variable.write` — `assign`
 * already is that event.
 */
export interface VariableReadEvent extends TraceEventBase {
  type: "variable.read";
  data: { name: string; value?: unknown };
}

/** A binding was removed from scope (`del x`, or scope teardown). */
export interface VariableDeleteEvent extends TraceEventBase {
  type: "variable.delete";
  data: { name: string };
}

/**
 * An indexed slot was read. The read counterpart of `write`. Emitting these
 * is what lets the reducer show access patterns instead of inferring them
 * from adjacent writes.
 */
export interface IndexReadEvent extends TraceEventBase {
  type: "index.read";
  data: { i: number; value?: unknown; structure?: string; phase?: string };
}

/**
 * An explicit, user- or adapter-supplied semantic annotation.
 *
 * `op` is an open string ("swap", "visit", "enqueue", "relax", ...). It is NOT
 * an algorithm name: consumers treat unknown ops as opaque labels and must
 * keep working when `op` is something they have never seen. This is the single
 * extension point for meaning that execution events cannot express.
 */
export interface SemanticEvent extends TraceEventBase {
  type: "semantic";
  data: {
    op: string;
    /** Indices, entity ids, or names the annotation applies to. */
    targets?: (number | string)[];
    structure?: string;
    values?: unknown[];
    note?: string;
    phase?: string;
  };
}

export type TraceErrorKind =
  | "syntax_error"
  | "compile_error"
  | "runtime_error"
  | "timeout"
  | "memory_limit"
  | "recursion_limit"
  | "cancelled";

/**
 * Execution failed. Emitted in-stream so the frames preceding the failure
 * remain valid and replayable — a partial trace is still a trace.
 */
export interface ErrorEvent extends TraceEventBase {
  type: "error";
  data: {
    kind: TraceErrorKind;
    message: string;
    /** Exception class name, when the runtime exposes one. */
    name?: string;
    /** Frame names, outermost first. */
    stack?: string[];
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
  | StructEvent
  | ProgramStartEvent
  | ProgramEndEvent
  | BranchEvent
  | LoopEnterEvent
  | LoopIterationEvent
  | LoopExitEvent
  | BreakEvent
  | ContinueEvent
  | ScopeEnterEvent
  | ScopeExitEvent
  | VariableReadEvent
  | VariableDeleteEvent
  | IndexReadEvent
  | SemanticEvent
  | ErrorEvent;

/** Events available in Trace IR v0.1. */
export const TRACE_V01_EVENT_TYPES: readonly TraceEventType[] = [
  "assign",
  "write",
  "compare",
  "swap",
  "call",
  "return",
  "line",
  "highlight",
] as const;

/** Events introduced in Trace IR v0.2. */
export const TRACE_V02_EVENT_TYPES: readonly TraceEventType[] = [
  "node",
  "edge",
  "link",
  "focus",
  "struct",
] as const;

/** Events introduced in Trace IR v0.3. */
export const TRACE_V03_EVENT_TYPES: readonly TraceEventType[] = [
  "program.start",
  "program.end",
  "branch",
  "loop.enter",
  "loop.iteration",
  "loop.exit",
  "break",
  "continue",
  "scope.enter",
  "scope.exit",
  "variable.read",
  "variable.delete",
  "index.read",
  "semantic",
  "error",
] as const;

export const TRACE_EVENT_TYPES: readonly TraceEventType[] = [
  ...TRACE_V01_EVENT_TYPES,
  ...TRACE_V02_EVENT_TYPES,
  ...TRACE_V03_EVENT_TYPES,
] as const;

/**
 * Lowest IR version that can represent a given event type. Used by the
 * serializer to reject traces that declare an older version than their
 * contents require, so old readers never silently skip meaning.
 */
export function minVersionForEvent(type: TraceEventType): "0.1" | "0.2" | "0.3" {
  if (TRACE_V03_EVENT_TYPES.includes(type)) return "0.3";
  if (TRACE_V02_EVENT_TYPES.includes(type)) return "0.2";
  return "0.1";
}
