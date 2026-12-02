/**
 * Typed error hierarchy for @algoverse/core.
 * Trace validation errors live in @algoverse/trace (TraceValidationError) —
 * they are NOT re-exported here; import them from @algoverse/trace directly.
 */
declare class AlgoVerseError extends Error {
    readonly code: string;
    constructor(message: string, code?: string);
}
declare class ExecutionError extends AlgoVerseError {
    constructor(message: string);
}
declare class VisualizationError extends AlgoVerseError {
    constructor(message: string);
}
declare class AnimationError extends AlgoVerseError {
    constructor(message: string);
}
declare class RendererError extends AlgoVerseError {
    constructor(message: string);
}
declare class ConfigurationError extends AlgoVerseError {
    constructor(message: string);
}
declare class ValidationError extends AlgoVerseError {
    readonly path: string;
    constructor(message: string, path?: string);
}

/**
 * Canonical two-index exchange detection. All renderers and diffs must use this.
 */
declare function detectPairSwap<T>(prev: readonly T[] | null | undefined, next: readonly T[] | null | undefined, eq?: (a: T, b: T) => boolean): [number, number] | null;
declare function swapIdentities(ids: string[], swap: [number, number] | null): string[];
declare function freshIdentities(n: number, prefix?: string): string[];

/**
 * Runtime observed stats — collected during reduce, never inferred from
 * declared Big-O. Keep visually and structurally separate from complexity labels.
 */
interface ExecutionStats {
    comparisons: number;
    swaps: number;
    assignments: number;
    accesses: number;
    calls: number;
    returns: number;
    maxDepth: number;
    /** Wall-clock span from first to last event timestamp (emitter units). */
    duration: number;
    eventCount: number;
}
declare const EMPTY_STATS: ExecutionStats;
declare function emptyStats(): ExecutionStats;

/**
 * Public authoring API + plugin registry.
 * Algorithms stay framework-free: execute() records events, never paints.
 */
interface AlgorithmContext {
    /** Emit a human description for the current step. */
    describe(text: string): void;
}
interface DefinedAlgorithm<TInput = unknown, TOutput = unknown> {
    id: string;
    name: string;
    category: string;
    inputSchema?: unknown;
    execute: (ctx: AlgorithmContext, input: TInput) => TOutput;
}
type VisualizerFn = (...args: unknown[]) => unknown;
type ThemeTokens = Record<string, string>;
type RendererPlugin = {
    id: string;
    mount: (el: unknown) => void;
    update?: (el: unknown, scene: unknown) => void;
    dispose?: (el: unknown) => void;
};
declare function defineAlgorithm<TInput, TOutput>(spec: DefinedAlgorithm<TInput, TOutput>): DefinedAlgorithm<TInput, TOutput>;
declare function registerAlgorithm(spec: DefinedAlgorithm): void;
declare function registerVisualizer(id: string, fn: VisualizerFn): void;
declare function registerTheme(id: string, tokens: ThemeTokens): void;
declare function registerRenderer(plugin: RendererPlugin): void;
declare function getAlgorithm(id: string): DefinedAlgorithm | undefined;
declare function getTheme$1(id: string): ThemeTokens | undefined;
declare function getRenderer(id: string): RendererPlugin | undefined;
declare function listAlgorithms(): DefinedAlgorithm[];

interface TreeNode {
    id: string;
    value: number | string;
    left?: TreeNode | null;
    right?: TreeNode | null;
    height?: number;
    balance?: number;
}
interface ListNode {
    id: string;
    value: number | string;
    next?: string | null;
}
interface GraphNode {
    id: string;
    label: string | number;
    x?: number;
    y?: number;
}
interface GraphEdge {
    id: string;
    from: string;
    to: string;
    weight?: number;
    directed?: boolean;
}
interface GraphData {
    nodes: GraphNode[];
    edges: GraphEdge[];
}
interface LinkedListData {
    head: string | null;
    nodes: ListNode[];
}

/** Semantic highlight kinds — mirrors alg0.dev's typed bar colors, plus extras. */
type HighlightKind = "comparing" | "swapped" | "selected" | "sorted" | "pivot" | "found" | "current" | "searching" | "left" | "right" | "merged" | "minimum" | "active" | "visited" | "write" | "focus";
interface Highlights {
    nodes: string[];
    edges: string[];
    indices: number[];
    indexKinds?: Record<number, HighlightKind>;
    sorted?: number[];
}
interface Structures {
    array?: (number | string)[];
    tree?: TreeNode | null;
    graph?: GraphData;
    queue?: (number | string)[];
    stack?: (number | string)[];
    heap?: (number | string)[];
    linkedList?: LinkedListData;
    table?: (number | string | null)[][];
    hashmap?: Record<string, number | string | null>;
    /** Trace IR trie (opaque to Learn; StructureStage may route later). */
    trie?: unknown;
    /** Generic destination / result region from Trace `structures.output`. */
    output?: (number | string)[];
}
interface PresentationIntent {
    primaryStructure?: string;
    views?: string[];
    roles?: Record<string, string>;
}
interface ExecutionState {
    step: number;
    line: number;
    algorithm: string;
    variables: Record<string, unknown>;
    structures: Structures;
    highlights: Highlights;
    operation: string;
    description: string;
    /** Active call frames when present on the Trace Frame (debugger strip). */
    callStack?: string[];
    /** Producer presentation intent (from Trace metadata.presentation). */
    presentation?: PresentationIntent | null;
    /** Trace-driven focus target (from Frame.focus). */
    focus?: {
        entity?: string;
        structure?: string;
        index?: number;
    } | null;
    /** Trace pointer / reference links (from Frame.links). */
    links?: Record<string, {
        from?: string | null;
        to?: string | null;
    }>;
}
interface Timeline {
    id: string;
    algorithmId: string;
    input: unknown;
    states: ExecutionState[];
    createdAt: number;
}
type ProblemCategory = "search" | "sort" | "graph" | "tree" | "list" | "dp";
interface TestCase {
    id: string;
    label: string;
    input: unknown;
    favorite?: boolean;
    createdAt: number;
}
interface ProblemDefinition {
    id: string;
    slug: string;
    name: string;
    category: ProblemCategory;
    description: string;
    difficulty: "easy" | "medium" | "hard";
    code: string[];
    defaultCases: TestCase[];
    inputSchema: "array-target" | "array" | "graph" | "list-ops" | "bst-insert" | "knapsack";
}
interface AlgorithmAdapter<TInput = unknown> {
    id: string;
    execute(input: TInput): ExecutionState[];
}
interface SavedExecution {
    id: string;
    algorithmId: string;
    label: string;
    timeline: Timeline;
    savedAt: number;
}

type ThemeName = "dark" | "light" | "high-contrast" | "color-blind";
type Theme = {
    name: ThemeName;
    highlights: Record<HighlightKind, string>;
    defaultBar: string;
    stage: string;
    text: string;
    muted: string;
};
declare const THEMES: Record<ThemeName, Theme>;
declare const DEFAULT_THEME: ThemeName;
declare function getTheme(name?: ThemeName): Theme;

interface StateDiff {
    stepFrom: number;
    stepTo: number;
    operation: string;
    description: string;
    highlights: Highlights;
    previousHighlights: Highlights;
    variableChanges: string[];
    structureKeysChanged: (keyof Structures)[];
    arrayChanged: boolean;
    swappedIndices: [number, number] | null;
    createdEntityIds: string[];
    deletedEntityIds: string[];
    focus: {
        entity?: string;
        index?: number;
        structure?: string;
    } | null;
}
declare function diffStates(prev: ExecutionState | null, curr: ExecutionState | null): StateDiff | null;

/**
 * Multi-phase animation plan derived from state diffs.
 * Algorithm-agnostic — renderers consume phases; never branch on algorithm names.
 */
type AnimationPhaseId = "anticipate" | "highlight" | "action" | "settle";
interface AnimationPhase {
    id: AnimationPhaseId;
    /** Relative weight within the step budget (sum ≈ 1). */
    weight: number;
}
interface AnimationPlan {
    phases: AnimationPhase[];
    pulseIndices: number[];
    pulseNodes: string[];
    pulseEdges: string[];
    /** Array index swap pair, if detected. */
    swap: [number, number] | null;
    /** Entities created / deleted this step. */
    createIds: string[];
    deleteIds: string[];
    /** Named structure keys that changed. */
    structureKeysChanged: string[];
    /** Camera / attention hint. */
    focus: {
        entity?: string;
        index?: number;
        structure?: string;
    } | null;
    emphasizeOperation: string;
    /** True when the step is mostly a highlight/compare with no structural mutate. */
    highlightOnly: boolean;
}
declare function planAnimation(diff: StateDiff | null): AnimationPlan;
/** Total phase weight (should be ~1). */
declare function planPhaseWeight(plan: AnimationPlan): number;
/** Duration in seconds for a phase given step budget. */
declare function phaseDurationSec(plan: AnimationPlan, phaseId: AnimationPhaseId, stepBudget: number): number;

/**
 * Playback scheduling helpers (framework-agnostic).
 * React hosts (usePlaybackClock / useTracePlaybackClock) own rAF;
 * this module only computes intervals.
 */
/** Base milliseconds per step at 1× speed. */
declare const BASE_STEP_MS = 900;
/** Duration for one step at the given speed multiplier. */
declare function stepIntervalMs(speed: number): number;
/** Clamp a frame index into [0, length-1]. */
declare function clampStep(step: number, length: number): number;

export { AlgoVerseError, type AlgorithmAdapter, type AlgorithmContext, AnimationError, type AnimationPhase, type AnimationPhaseId, type AnimationPlan, BASE_STEP_MS, ConfigurationError, DEFAULT_THEME, type DefinedAlgorithm, EMPTY_STATS, ExecutionError, type ExecutionState, type ExecutionStats, type GraphData, type GraphEdge, type GraphNode, type HighlightKind, type Highlights, type LinkedListData, type ListNode, type PresentationIntent, type ProblemCategory, type ProblemDefinition, RendererError, type RendererPlugin, type SavedExecution, type StateDiff, type Structures, THEMES, type TestCase, type Theme, type ThemeName, type ThemeTokens, type Timeline, type TreeNode, ValidationError, VisualizationError, clampStep, defineAlgorithm, detectPairSwap, diffStates, emptyStats, freshIdentities, getAlgorithm, getTheme$1 as getRegisteredTheme, getRenderer, getTheme, listAlgorithms, phaseDurationSec, planAnimation, planPhaseWeight, registerAlgorithm, registerRenderer, registerTheme, registerVisualizer, stepIntervalMs, swapIdentities };
