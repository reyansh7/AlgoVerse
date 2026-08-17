import type { ExecutionState, Highlights, Structures } from "../types/execution";

export interface StateDiff {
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
  focus: { entity?: string; index?: number; structure?: string } | null;
}

function arraySwapHint(
  prev?: (number | string)[],
  curr?: (number | string)[],
): [number, number] | null {
  if (!prev || !curr || prev.length !== curr.length) return null;
  const diffs: number[] = [];
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diffs.push(i);
  }
  if (diffs.length === 2) {
    const [a, b] = diffs;
    if (prev[a] === curr[b] && prev[b] === curr[a]) return [a, b];
  }
  return null;
}

/** Prefer explicit swap op; else detect exchange on array or heap vectors. */
function vectorSwapHint(
  prev: ExecutionState | null,
  curr: ExecutionState,
): [number, number] | null {
  if (curr.operation === "swap" && curr.highlights.indices.length === 2) {
    const [a, b] = curr.highlights.indices;
    return [a, b];
  }
  return (
    arraySwapHint(prev?.structures.array, curr.structures.array) ??
    arraySwapHint(prev?.structures.heap, curr.structures.heap)
  );
}

function entityIdsFromStructures(s: Structures | undefined): Set<string> {
  const ids = new Set<string>();
  if (!s) return ids;
  if (s.graph) {
    for (const n of s.graph.nodes) ids.add(n.id);
    for (const e of s.graph.edges) ids.add(e.id);
  }
  if (s.linkedList) {
    for (const n of s.linkedList.nodes) ids.add(n.id);
  }
  return ids;
}

function focusFromState(
  curr: ExecutionState,
): { entity?: string; index?: number; structure?: string } | null {
  const nodes = curr.highlights.nodes;
  if (nodes.length === 1) {
    return { entity: nodes[0], structure: curr.structures.graph ? "graph" : "tree" };
  }
  const indices = curr.highlights.indices;
  if (indices.length >= 1 && (curr.operation === "focus" || curr.operation === "compare" || curr.operation === "swap")) {
    const structure =
      curr.presentation?.primaryStructure === "heap" && curr.structures.heap
        ? "heap"
        : curr.structures.heap && !curr.structures.array
          ? "heap"
          : curr.structures.array
            ? "array"
            : curr.structures.heap
              ? "heap"
              : undefined;
    return { index: indices[0], structure };
  }
  if (typeof curr.variables.__focus === "string") {
    return { entity: curr.variables.__focus as string };
  }
  return null;
}

export function diffStates(
  prev: ExecutionState | null,
  curr: ExecutionState | null,
): StateDiff | null {
  if (!curr) return null;

  const previousHighlights = prev?.highlights ?? {
    nodes: [],
    edges: [],
    indices: [],
  };

  const variableChanges: string[] = [];
  const prevVars = prev?.variables ?? {};
  for (const key of new Set([
    ...Object.keys(prevVars),
    ...Object.keys(curr.variables),
  ])) {
    if (JSON.stringify(prevVars[key]) !== JSON.stringify(curr.variables[key])) {
      variableChanges.push(key);
    }
  }

  const structureKeysChanged = (
    Object.keys(curr.structures) as (keyof Structures)[]
  ).filter((key) => {
    return (
      JSON.stringify(prev?.structures[key]) !==
      JSON.stringify(curr.structures[key])
    );
  });

  const prevIds = entityIdsFromStructures(prev?.structures);
  const currIds = entityIdsFromStructures(curr.structures);
  const createdEntityIds: string[] = [];
  const deletedEntityIds: string[] = [];
  for (const id of currIds) {
    if (!prevIds.has(id)) createdEntityIds.push(id);
  }
  for (const id of prevIds) {
    if (!currIds.has(id)) deletedEntityIds.push(id);
  }

  return {
    stepFrom: prev?.step ?? -1,
    stepTo: curr.step,
    operation: curr.operation,
    description: curr.description,
    highlights: curr.highlights,
    previousHighlights,
    variableChanges,
    structureKeysChanged,
    arrayChanged:
      structureKeysChanged.includes("array") ||
      structureKeysChanged.includes("heap"),
    swappedIndices: vectorSwapHint(prev, curr),
    createdEntityIds,
    deletedEntityIds,
    focus: focusFromState(curr),
  };
}
