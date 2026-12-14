import type { ExecutionState } from "../types/execution";
import type { GraphData } from "../types/structures";

export interface FocusTarget {
  x: number;
  y: number;
  z: number;
  distance: number;
  /** Optional entity / index for UI chrome. */
  entity?: string;
  index?: number;
  structure?: string;
}

/** Compute a cinematic camera focus from highlighted graph nodes. */
export function focusFromGraph(
  graph: GraphData | undefined,
  nodeIds: string[],
): FocusTarget | null {
  if (!graph || nodeIds.length === 0) return null;
  const nodes = graph.nodes.filter((n) => nodeIds.includes(n.id));
  if (nodes.length === 0) return null;

  const cx = nodes.reduce((s, n) => s + (n.x ?? 0), 0) / nodes.length;
  const cy = nodes.reduce((s, n) => s + (n.y ?? 0), 0) / nodes.length;

  return {
    x: cx * 0.08,
    y: -cy * 0.08,
    z: 0,
    distance: 6 + nodes.length * 0.4,
    entity: nodeIds[0],
    structure: "graph",
  };
}

/** Array index focus — pan hint along a 1D track. */
export function focusFromArrayIndex(
  index: number | undefined,
  length: number,
): FocusTarget | null {
  if (index === undefined || length <= 0) return null;
  const t = length <= 1 ? 0.5 : index / (length - 1);
  return {
    x: (t - 0.5) * 4,
    y: 0,
    z: 0,
    distance: 5,
    index,
    structure: "array",
  };
}

/**
 * Trace-driven focus from ExecutionState (highlights / operation).
 * Algorithm-agnostic — uses structure + highlight presence only.
 */
export function focusFromState(state: ExecutionState | null): FocusTarget | null {
  if (!state) return null;
  const { structures, highlights, operation, presentation } = state;

  if (structures.graph && highlights.nodes.length) {
    return focusFromGraph(structures.graph, highlights.nodes);
  }

  const indexStructure =
    presentation?.primaryStructure === "heap" && structures.heap
      ? "heap"
      : structures.heap && !structures.array
        ? "heap"
        : structures.array
          ? "array"
          : structures.heap
            ? "heap"
            : undefined;

  const indexLen =
    indexStructure === "heap"
      ? (structures.heap?.length ?? 0)
      : (structures.array?.length ?? structures.heap?.length ?? 0);

  if (
    indexLen > 0 &&
    highlights.indices.length >= 1 &&
    (operation === "focus" ||
      operation === "write" ||
      operation === "compare" ||
      operation === "swap")
  ) {
    // Midpoint of involved indices — works for compare pairs and single focus.
    const mid =
      highlights.indices.reduce((s, i) => s + i, 0) / highlights.indices.length;
    const target = focusFromArrayIndex(mid, indexLen);
    if (target) {
      return { ...target, structure: indexStructure, index: highlights.indices[0] };
    }
  }

  if (highlights.nodes.length === 1) {
    return {
      x: 0,
      y: 0,
      z: 0,
      distance: 6,
      entity: highlights.nodes[0],
      structure: structures.tree ? "tree" : structures.trie ? "trie" : undefined,
    };
  }

  return null;
}
