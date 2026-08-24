import type { ExecutionState, HighlightKind, Structures } from "@/core/types/execution";
import type { Frame, FrameStructures } from "@/core/trace";
import {
  adaptTraceGraph,
  adaptTraceList,
  adaptTraceTree,
} from "./trace-structure-adapters";

const KINDS = new Set<string>([
  "comparing",
  "swapped",
  "selected",
  "sorted",
  "pivot",
  "found",
  "current",
  "searching",
  "left",
  "right",
  "merged",
  "minimum",
  "active",
  "visited",
  "write",
  "focus",
]);

function asHighlightKind(v: string): HighlightKind {
  return (KINDS.has(v) ? v : "active") as HighlightKind;
}

/**
 * Map Trace Frame.structures → web Structures by key presence.
 * Adapters normalize Trace IR shapes (flat tree, value-labeled graph) to
 * Learn renderer contracts — never by algorithm name.
 */
function structuresFromFrame(s: FrameStructures): Structures {
  const out: Structures = {};
  if (Array.isArray(s.array)) {
    out.array = [...(s.array as (number | string)[])];
  }
  if ("tree" in s && s.tree !== undefined) {
    out.tree = adaptTraceTree(s.tree);
  }
  if (s.graph && typeof s.graph === "object") {
    out.graph = adaptTraceGraph(s.graph);
  }
  if (Array.isArray(s.queue)) {
    out.queue = [...(s.queue as (number | string)[])];
  }
  if (Array.isArray(s.stack)) {
    out.stack = [...(s.stack as (number | string)[])];
  }
  if (Array.isArray(s.heap)) {
    out.heap = [...(s.heap as (number | string)[])];
  }
  if (Array.isArray(s.output)) {
    out.output = [...(s.output as (number | string)[])];
  }
  if (s.linkedList && typeof s.linkedList === "object") {
    out.linkedList = adaptTraceList(s.linkedList) ?? (s.linkedList as Structures["linkedList"]);
  } else if (s.list && typeof s.list === "object") {
    out.linkedList = adaptTraceList(s.list);
  }
  if (Array.isArray(s.table)) {
    out.table = s.table as Structures["table"];
  }
  if (s.hashmap && typeof s.hashmap === "object" && !Array.isArray(s.hashmap)) {
    out.hashmap = { ...(s.hashmap as Record<string, number | string | null>) };
  } else if (s.map && typeof s.map === "object" && !Array.isArray(s.map)) {
    out.hashmap = { ...(s.map as Record<string, number | string | null>) };
  }
  if (s.trie && typeof s.trie === "object") {
    out.trie = s.trie as Structures["trie"];
  }
  return out;
}

/** Adapt a Trace Frame to the web ExecutionState renderer contract. */
export function frameToExecutionState(
  frame: Frame | null,
  presentation?: ExecutionState["presentation"],
): ExecutionState | null {
  if (!frame) return null;
  const kinds = frame.highlights.indexKinds ?? {};
  const indexKinds: Record<number, HighlightKind> = {};
  for (const [k, v] of Object.entries(kinds)) {
    indexKinds[Number(k)] = asHighlightKind(String(v));
  }

  return {
    step: frame.step,
    line: frame.line,
    algorithm: frame.algorithm,
    variables: { ...frame.variables },
    structures: structuresFromFrame(frame.structures),
    highlights: {
      nodes: [...frame.highlights.nodes],
      edges: [...frame.highlights.edges],
      indices: [...frame.highlights.indices],
      indexKinds,
      sorted: frame.highlights.sorted ? [...frame.highlights.sorted] : [],
    },
    operation: frame.operation,
    description: frame.description,
    callStack: frame.callStack ? [...frame.callStack] : [],
    presentation: presentation ?? null,
    focus: frame.focus
      ? {
          entity: frame.focus.entity,
          structure: frame.focus.structure,
          index: frame.focus.index,
        }
      : null,
    links: frame.links ? { ...frame.links } : undefined,
  };
}
