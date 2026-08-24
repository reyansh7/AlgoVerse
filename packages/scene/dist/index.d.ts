import { ExecutionState, AnimationPlan } from '@algoverse/core';

/**
 * Framework-free scene + timeline — the seam that lets a 3D renderer land later.
 * React/GSAP/DOM consume these objects; they never live in algorithms.
 */
type SceneNodeKind = "bar" | "cell" | "node" | "label" | "pointer" | "output";
interface SceneNode {
    id: string;
    kind: SceneNodeKind;
    value?: number | string | null;
    label?: string;
    visualState?: string;
    x: number;
    y: number;
    w: number;
    h: number;
}
interface SceneEdge {
    id: string;
    from: string;
    to: string;
    label?: string;
    visualState?: string;
}
interface SceneGraph {
    nodes: SceneNode[];
    edges: SceneEdge[];
    width: number;
    height: number;
    structure: string;
}
type TimelineTrackProperty = "x" | "y" | "opacity" | "scale" | "fill";
type AnimationPhaseId = "anticipate" | "highlight" | "action" | "settle";
interface TimelineTrack {
    target: string;
    property: TimelineTrackProperty;
    from: number | string;
    to: number | string;
    phase: AnimationPhaseId;
    duration: number;
    delay: number;
    easing: string;
}
interface TimelineSpec {
    tracks: TimelineTrack[];
    duration: number;
}
interface Renderer {
    mount(host: unknown): void;
    update(scene: SceneGraph, timeline?: TimelineSpec | null): void;
    dispose(): void;
}

/**
 * Generic complete-binary-tree layout from a dense index vector.
 * Used by heap (and any array-backed hierarchical view) — not algorithm-specific.
 */
interface IndexTreeNode {
    index: number;
    value: number | string;
    depth: number;
    parentIndex: number | null;
    leftIndex: number | null;
    rightIndex: number | null;
}
interface IndexTreePoint {
    cx: number;
    cy: number;
}
declare function parentIndex(i: number): number | null;
declare function leftChildIndex(i: number, n: number): number | null;
declare function rightChildIndex(i: number, n: number): number | null;
/** Build parent/child metadata for indices `[0..n)`. */
declare function indexTreeFromVector(values: readonly (number | string)[]): IndexTreeNode[];
/**
 * Place nodes on a level-order grid inside a viewBox.
 * Column within each depth is stable for identity-preserving SVG.
 */
declare function layoutIndexTree(values: readonly (number | string)[], viewW?: number, viewH?: number, padX?: number, padY?: number): {
    nodes: IndexTreeNode[];
    positions: Map<number, IndexTreePoint>;
};

/** Map graph layout coords → viewBox space. */
declare function projectGraph(nodes: {
    x?: number;
    y?: number;
}[], viewW?: number, viewH?: number, pad?: number): {
    sx: (x: number) => number;
    sy: (y: number) => number;
};

/** Build a serializable SceneGraph from execution state. Layout lives here, not in React. */
declare function sceneFromExecution(state: ExecutionState, viewW?: number, viewH?: number): SceneGraph;

/** Lift an AnimationPlan into a framework-free TimelineSpec. */
declare function timelineFromPlan(plan: AnimationPlan, stepBudgetSec?: number): TimelineSpec;

export { type AnimationPhaseId, type IndexTreeNode, type IndexTreePoint, type Renderer, type SceneEdge, type SceneGraph, type SceneNode, type SceneNodeKind, type TimelineSpec, type TimelineTrack, type TimelineTrackProperty, indexTreeFromVector, layoutIndexTree, leftChildIndex, parentIndex, projectGraph, rightChildIndex, sceneFromExecution, timelineFromPlan };
