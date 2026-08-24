/**
 * AlgoVerse Trace IR — public event vocabulary (v0.1 + v0.2).
 *
 * Renderers never see events — they consume frames produced by reduce().
 * Player/orchestrator must not branch on algorithm names.
 */
/** Semantic highlight roles used by structure views. */
type HighlightKind = "comparing" | "swapped" | "selected" | "sorted" | "pivot" | "found" | "current" | "searching" | "left" | "right" | "merged" | "minimum" | "active" | "visited" | "write" | "focus";
type TraceEventType = "assign" | "write" | "compare" | "swap" | "call" | "return" | "line" | "highlight" | "node" | "edge" | "link" | "focus" | "struct";
/** Optional source span on an event (v0.2). */
interface TraceSourceSpan {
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
interface AssignEvent extends TraceEventBase {
    type: "assign";
    data: {
        name: string;
        value: unknown;
    };
}
/** Write one value to an array slot. Unlike assign, this mutates structures.array. */
interface WriteEvent extends TraceEventBase {
    type: "write";
    data: {
        i: number;
        value: unknown;
        phase?: string;
    };
}
/** Compare two array indices (and optional raw values). */
interface CompareEvent extends TraceEventBase {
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
interface SwapEvent extends TraceEventBase {
    type: "swap";
    data: {
        i: number;
        j: number;
        phase?: string;
    };
}
/** Enter a named call frame (stack depth +1). */
interface CallEvent extends TraceEventBase {
    type: "call";
    data: {
        frame: string;
        args?: Record<string, unknown>;
        phase?: string;
    };
}
/** Leave a named call frame (stack depth -1). */
interface ReturnEvent extends TraceEventBase {
    type: "return";
    data: {
        frame: string;
        value?: unknown;
        phase?: string;
    };
}
/** Explicit program-counter update without other side effects. */
interface LineEvent extends TraceEventBase {
    type: "line";
    data: {
        line: number;
    };
}
/** Update visual highlights on indices / nodes / edges. */
interface HighlightEvent extends TraceEventBase {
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
interface NodeEvent extends TraceEventBase {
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
interface EdgeEvent extends TraceEventBase {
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
interface LinkEvent extends TraceEventBase {
    type: "link";
    data: {
        name: string;
        from?: string | null;
        to?: string | null;
        phase?: string;
    };
}
/** Camera / attention focus target. */
interface FocusEvent extends TraceEventBase {
    type: "focus";
    data: {
        entity?: string;
        structure?: string;
        index?: number;
        phase?: string;
    };
}
/** Replace a whole named structure (stack, queue, map, table, heap). */
interface StructEvent extends TraceEventBase {
    type: "struct";
    data: {
        name: string;
        value: unknown;
        phase?: string;
    };
}
type TraceEvent = AssignEvent | WriteEvent | CompareEvent | SwapEvent | CallEvent | ReturnEvent | LineEvent | HighlightEvent | NodeEvent | EdgeEvent | LinkEvent | FocusEvent | StructEvent;
declare const TRACE_EVENT_TYPES: readonly TraceEventType[];
/** Events introduced in Trace IR v0.2. */
declare const TRACE_V02_EVENT_TYPES: readonly TraceEventType[];

/**
 * Trace document envelope — portable, language-independent unit of work.
 */

declare const TRACE_VERSION_V01: "0.1";
declare const TRACE_VERSION_V02: "0.2";
/** Latest IR version. */
declare const TRACE_VERSION: "0.2";
/** Accepted document versions (compat). */
declare const TRACE_VERSIONS: readonly ["0.1", "0.2"];
type TraceVersion = (typeof TRACE_VERSIONS)[number];
interface TraceSourceLocation {
    path?: string;
    line?: number;
    column?: number;
    endLine?: number;
    endColumn?: number;
}
interface TraceSource {
    path?: string;
    code?: string;
    locations?: TraceSourceLocation[];
}
interface TraceRuntime {
    name?: string;
    version?: string;
}
interface TraceGraphNode {
    id: string;
    value?: number | string;
    x?: number;
    y?: number;
}
interface TraceGraphEdge {
    id: string;
    from: string;
    to: string;
    label?: string;
}
interface TraceTreeNode {
    id: string;
    value?: number | string;
    left?: string | null;
    right?: string | null;
    children?: string[];
}
interface TraceInitialState {
    /** v0.1 required; still the primary array bootstrap. */
    array?: (number | string)[];
    list?: {
        nodes: TraceGraphNode[];
        head?: string | null;
    };
    stack?: (number | string)[];
    queue?: (number | string)[];
    map?: Record<string, unknown>;
    tree?: {
        root?: string | null;
        nodes: TraceTreeNode[];
    };
    heap?: (number | string)[];
    graph?: {
        nodes: TraceGraphNode[];
        edges: TraceGraphEdge[];
        directed?: boolean;
    };
    trie?: {
        root?: string | null;
        nodes: TraceTreeNode[];
    };
    table?: unknown[][];
    output?: (number | string)[];
    [key: string]: unknown;
}
/**
 * Producer-owned presentation intent. Consumers route views from this —
 * never from algorithm names.
 */
interface TracePresentation {
    primaryStructure?: string;
    views?: string[];
    roles?: Record<string, string>;
}
interface TraceMetadata {
    initial: TraceInitialState;
    /** Optional teaching narrative metadata from story producers. */
    story?: Record<string, unknown>;
    /** Optional view routing: primary structure, ordered views, roles. */
    presentation?: TracePresentation;
    [key: string]: unknown;
}
/**
 * Canonical AlgoVerse Trace Document.
 *
 * `language` / `algorithm` are metadata only — renderers must ignore them.
 */
interface TraceDocument {
    version: TraceVersion;
    language: string;
    algorithm: string;
    source?: TraceSource;
    runtime?: TraceRuntime;
    metadata: TraceMetadata;
    events: TraceEvent[];
}
interface FrameHighlights {
    nodes: string[];
    edges: string[];
    indices: number[];
    indexKinds?: Record<number, string>;
    sorted?: number[];
}
interface FrameFocus {
    entity?: string;
    structure?: string;
    index?: number;
}
interface FrameStructures {
    array?: (number | string)[];
    list?: {
        nodes: TraceGraphNode[];
        head?: string | null;
    };
    stack?: (number | string)[];
    queue?: (number | string)[];
    map?: Record<string, unknown>;
    tree?: {
        root?: string | null;
        nodes: TraceTreeNode[];
    };
    heap?: (number | string)[];
    graph?: {
        nodes: TraceGraphNode[];
        edges: TraceGraphEdge[];
        directed?: boolean;
    };
    trie?: {
        root?: string | null;
        nodes: TraceTreeNode[];
    };
    table?: unknown[][];
    /**
     * Generic destination / result region (extracted elements, sorted output,
     * processed nodes as a flat sequence, etc.). Not algorithm-specific.
     */
    output?: (number | string)[];
    [key: string]: unknown;
}
interface Frame {
    step: number;
    line: number;
    algorithm: string;
    variables: Record<string, unknown>;
    structures: FrameStructures;
    highlights: FrameHighlights;
    focus?: FrameFocus;
    links: Record<string, {
        from?: string | null;
        to?: string | null;
    }>;
    operation: string;
    description: string;
    callStack: string[];
}

/**
 * Reduce a TraceDocument into absolute Frame snapshots (one frame per event).
 * Algorithm-agnostic — never branches on algorithm / language names.
 */

interface ExecutionStats {
    comparisons: number;
    swaps: number;
    assignments: number;
    accesses: number;
    calls: number;
    returns: number;
    maxDepth: number;
    duration: number;
    eventCount: number;
}
interface MutableFrame {
    line: number;
    variables: Record<string, unknown>;
    structures: FrameStructures;
    highlights: FrameHighlights;
    focus?: FrameFocus;
    links: Record<string, {
        from?: string | null;
        to?: string | null;
    }>;
    operation: string;
    description: string;
    callStack: string[];
}
/** Apply one TraceEvent onto a mutable frame (in place). */
declare function applyTraceEvent(frame: MutableFrame, event: TraceEvent): void;
/**
 * Materialize one absolute Frame per event.
 * Structures seed only from metadata.initial (+ structure events).
 */
declare function reduceTrace(doc: TraceDocument): Frame[];
/** Reduce plus observed runtime stats (not declared complexity). */
declare function reduceTraceDetailed(doc: TraceDocument): {
    frames: Frame[];
    stats: ExecutionStats;
};

/**
 * Pure TracePlayer — seek/step only. Hosts own play/pause clocks.
 * Zero React. Zero browser APIs.
 */

declare class TracePlayer {
    private doc;
    private _frames;
    private _index;
    /** Load a validated document and materialize frames. Resets index to 0. */
    load(doc: TraceDocument): void;
    get document(): TraceDocument | null;
    get frames(): readonly Frame[];
    /** Number of frames after reduce (one per event). */
    get length(): number;
    /** Current frame index (0-based). */
    get index(): number;
    /** Frame at the current index, or null if empty. */
    get current(): Frame | null;
    /** Alias for {@link current} — public TracePlayer contract. */
    get currentFrame(): Frame | null;
    /**
     * Frame immediately before the current index (for diff animation).
     * Navigation uses {@link previous}().
     */
    get previousFrame(): Frame | null;
    /** Jump to an absolute frame index (clamped). */
    seek(i: number): Frame | null;
    /** Advance one frame. No-ops at the end. */
    next(): Frame | null;
    /** Step back one frame. No-ops at the start. */
    previous(): Frame | null;
    /** Step forward (+1) or backward (-1). */
    step(delta?: 1 | -1): Frame | null;
    restart(): Frame | null;
    clear(): void;
}

/**
 * Parse / stringify / validate TraceDocument JSON.
 * Accepts Trace IR v0.1 and v0.2.
 */

declare class TraceValidationError extends Error {
    readonly path: string;
    constructor(message: string, path?: string);
}
/**
 * Validate an unknown JSON value as a TraceDocument.
 * Throws TraceValidationError on failure.
 */
declare function validateTrace(raw: unknown): TraceDocument;
/** Parse a JSON string into a validated TraceDocument. */
declare function parseTrace(json: string): TraceDocument;
/** Serialize a TraceDocument to pretty JSON. */
declare function serializeTrace(doc: TraceDocument, pretty?: boolean): string;

/**
 * TypeScript Trace recorder — mirrors the Python SDK surface.
 *
 * Pass `metadata: { initial: { array: [...] } }` for structure bootstrap.
 * `assign` is variables-only and never seeds structures.
 */

declare class TraceRecorder {
    private events;
    private t;
    private readonly algorithm;
    private readonly language;
    private readonly version;
    private source?;
    private runtime?;
    private metadata;
    constructor(opts: {
        algorithm: string;
        language?: string;
        source?: TraceSource;
        runtime?: TraceRuntime;
        /** Default 0.1 for array teaching; use 0.2 for multi-structure. */
        version?: TraceVersion;
        metadata: TraceDocument["metadata"];
    });
    private nextTs;
    assign(name: string, value: unknown, opts?: {
        line?: number;
        description?: string;
    }): this;
    write(i: number, value: unknown, opts?: {
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    compare(i: number, j: number, opts?: {
        values?: unknown[];
        line?: number;
        description?: string;
        kinds?: Record<string, string>;
        phase?: string;
    }): this;
    swap(i: number, j: number, opts?: {
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    call(frame: string, opts?: {
        args?: Record<string, unknown>;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    return(frame: string, opts?: {
        value?: unknown;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    line(line: number, opts?: {
        description?: string;
    }): this;
    highlight(opts: {
        indices?: number[];
        kinds?: Record<string, string>;
        sorted?: number[];
        clear?: boolean;
        nodes?: string[];
        edges?: string[];
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    node(opts: {
        op: "create" | "update" | "delete";
        id: string;
        structure?: string;
        value?: unknown;
        parent?: string | null;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    edge(opts: {
        op: "create" | "update" | "delete";
        id: string;
        from: string;
        to: string;
        structure?: string;
        label?: string;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    link(opts: {
        name: string;
        from?: string | null;
        to?: string | null;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    focus(opts: {
        entity?: string;
        structure?: string;
        index?: number;
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    struct(name: string, value: unknown, opts?: {
        line?: number;
        description?: string;
        phase?: string;
    }): this;
    toDocument(): TraceDocument;
    toJSON(pretty?: boolean): string;
    getEvents(): TraceEvent[];
}

export { type AssignEvent, type CallEvent, type CompareEvent, type EdgeEvent, type ExecutionStats, type FocusEvent, type Frame, type FrameFocus, type FrameHighlights, type FrameStructures, type HighlightEvent, type HighlightKind, type LineEvent, type LinkEvent, type NodeEvent, type ReturnEvent, type StructEvent, type SwapEvent, TRACE_EVENT_TYPES, TRACE_V02_EVENT_TYPES, TRACE_VERSION, TRACE_VERSIONS, TRACE_VERSION_V01, TRACE_VERSION_V02, type TraceDocument, type TraceEvent, type TraceEventType, type TraceGraphEdge, type TraceGraphNode, type TraceInitialState, type TraceMetadata, TracePlayer, type TracePresentation, TraceRecorder, type TraceRuntime, type TraceSource, type TraceSourceLocation, type TraceSourceSpan, type TraceTreeNode, TraceValidationError, type TraceVersion, type WriteEvent, applyTraceEvent, parseTrace, reduceTrace, reduceTraceDetailed, serializeTrace, validateTrace };
