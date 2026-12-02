import type { ExecutionState, Highlights, Structures } from "../types/execution";
import { detectPairSwap } from "../swap";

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
  return detectPairSwap(prev, curr);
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
  if (s.tree) {
    const collect = (node: any) => {
      if (!node) return;
      ids.add(node.id);
      if (node.left) collect(node.left);
      if (node.right) collect(node.right);
      if (node.children) node.children.forEach(collect);
    };
    collect(s.tree);
  }
  if (s.trie) {
    const collect = (node: any) => {
      if (!node) return;
      ids.add(node.id);
      if (node.children) Object.values(node.children).forEach(collect);
    };
    collect(s.trie);
  }
  return ids;
}

/** Fast shallow equality check for primitive arrays/objects */
function shallowEqual<T>(a: T, b: T): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  
  if (!Array.isArray(a) && !Array.isArray(b)) {
    const keysA = Object.keys(a as object);
    const keysB = Object.keys(b as object);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!keysB.includes(key) || (a as any)[key] !== (b as any)[key]) {
        return false;
      }
    }
    return true;
  }
  
  return false;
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
  const currVars = curr.variables ?? {};
  const allVarKeys = new Set([...Object.keys(prevVars), ...Object.keys(currVars)]);
  for (const key of allVarKeys) {
    if (!shallowEqual(prevVars[key], currVars[key])) {
      variableChanges.push(key);
    }
  }

  const structureKeysChanged = (
    Object.keys(curr.structures) as (keyof Structures)[]
  ).filter((key) => {
    return !shallowEqual(prev?.structures[key], curr.structures[key]);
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
