/**
 * Reduce a TraceDocument into absolute Frame snapshots (one frame per event).
 * Algorithm-agnostic — never branches on algorithm / language names.
 */

import type { TraceEvent } from "./events";
import type {
  Frame,
  FrameFocus,
  FrameHighlights,
  FrameStructures,
  TraceDocument,
  TraceGraphEdge,
  TraceGraphNode,
  TraceTreeNode,
} from "./schema";

export interface ExecutionStats {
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
  links: Record<string, { from?: string | null; to?: string | null }>;
  operation: string;
  description: string;
  callStack: string[];
}

function emptyHighlights(sorted: number[] = []): FrameHighlights {
  return {
    nodes: [],
    edges: [],
    indices: [],
    indexKinds: {},
    sorted: [...sorted],
  };
}

function cloneInitialStructures(
  initial: TraceDocument["metadata"]["initial"],
): FrameStructures {
  const out: FrameStructures = {};
  if (Array.isArray(initial.array)) out.array = [...initial.array];
  if (Array.isArray(initial.stack)) out.stack = [...initial.stack];
  if (Array.isArray(initial.queue)) out.queue = [...initial.queue];
  if (Array.isArray(initial.heap)) out.heap = [...initial.heap];
  if (Array.isArray(initial.output)) out.output = [...(initial.output as (number | string)[])];
  if (initial.map && typeof initial.map === "object") {
    out.map = { ...(initial.map as Record<string, unknown>) };
  }
  if (initial.table && Array.isArray(initial.table)) {
    out.table = (initial.table as unknown[][]).map((row) => [...row]);
  }
  if (initial.list && typeof initial.list === "object") {
    const list = initial.list as { nodes: TraceGraphNode[]; head?: string | null };
    out.list = {
      head: list.head ?? null,
      nodes: (list.nodes ?? []).map((n) => ({ ...n })),
    };
  }
  if (initial.tree && typeof initial.tree === "object") {
    const tree = initial.tree as { root?: string | null; nodes: TraceTreeNode[] };
    out.tree = {
      root: tree.root ?? null,
      nodes: (tree.nodes ?? []).map((n) => ({ ...n })),
    };
  }
  if (initial.trie && typeof initial.trie === "object") {
    const trie = initial.trie as { root?: string; nodes: TraceTreeNode[] };
    out.trie = {
      root: trie.root,
      nodes: (trie.nodes ?? []).map((n) => ({ ...n })),
    };
  }
  if (initial.graph && typeof initial.graph === "object") {
    const g = initial.graph as {
      nodes: TraceGraphNode[];
      edges: TraceGraphEdge[];
      directed?: boolean;
    };
    out.graph = {
      directed: g.directed,
      nodes: (g.nodes ?? []).map((n) => ({ ...n })),
      edges: (g.edges ?? []).map((e) => ({ ...e })),
    };
  }
  // v0.1 documents always have array; ensure empty array if somehow missing.
  if (!out.array && initial.array === undefined && Object.keys(out).length === 0) {
    out.array = [];
  }
  return out;
}

function createMutableFrame(doc: TraceDocument): MutableFrame {
  return {
    line: 0,
    variables: {},
    structures: cloneInitialStructures(doc.metadata.initial),
    highlights: emptyHighlights(),
    links: {},
    operation: "init",
    description: "",
    callStack: [],
  };
}

function cloneStructures(structures: FrameStructures): FrameStructures {
  const out: FrameStructures = { ...structures };
  if (structures.array) out.array = [...structures.array];
  if (structures.stack) out.stack = [...structures.stack];
  if (structures.queue) out.queue = [...structures.queue];
  if (structures.heap) out.heap = [...structures.heap];
  if (structures.map) out.map = { ...structures.map };
  if (structures.table) out.table = structures.table.map((r) => [...r]);
  if (structures.list) {
    out.list = {
      head: structures.list.head,
      nodes: structures.list.nodes.map((n) => ({ ...n })),
    };
  }
  if (structures.tree) {
    out.tree = {
      root: structures.tree.root,
      nodes: structures.tree.nodes.map((n) => ({ ...n })),
    };
  }
  if (structures.trie) {
    out.trie = {
      root: structures.trie.root,
      nodes: structures.trie.nodes.map((n) => ({ ...n })),
    };
  }
  if (structures.graph) {
    out.graph = {
      directed: structures.graph.directed,
      nodes: structures.graph.nodes.map((n) => ({ ...n })),
      edges: structures.graph.edges.map((e) => ({ ...e })),
    };
  }
  return out;
}

function cloneFrame(frame: MutableFrame, step: number, algorithm: string): Frame {
  return {
    step,
    line: frame.line,
    algorithm,
    variables: { ...frame.variables },
    structures: cloneStructures(frame.structures),
    highlights: {
      nodes: [...frame.highlights.nodes],
      edges: [...frame.highlights.edges],
      indices: [...frame.highlights.indices],
      indexKinds: { ...(frame.highlights.indexKinds ?? {}) },
      sorted: [...(frame.highlights.sorted ?? [])],
    },
    focus: frame.focus ? { ...frame.focus } : undefined,
    links: { ...frame.links },
    operation: frame.operation,
    description: frame.description,
    callStack: [...frame.callStack],
  };
}

function parseKinds(
  kinds: Record<string, string> | undefined,
): Record<number, string> {
  const out: Record<number, string> = {};
  if (!kinds) return out;
  for (const [k, v] of Object.entries(kinds)) {
    const i = Number(k);
    if (!Number.isNaN(i)) out[i] = v;
  }
  return out;
}

function ensureGraph(frame: MutableFrame): NonNullable<FrameStructures["graph"]> {
  if (!frame.structures.graph) {
    frame.structures.graph = { nodes: [], edges: [], directed: false };
  }
  return frame.structures.graph;
}

function ensureTree(
  frame: MutableFrame,
  key: "tree" | "trie" = "tree",
): { root?: string | null; nodes: TraceTreeNode[] } {
  if (!frame.structures[key]) {
    frame.structures[key] = { root: undefined, nodes: [] };
  }
  return frame.structures[key] as { root?: string | null; nodes: TraceTreeNode[] };
}

/** Apply one TraceEvent onto a mutable frame (in place). */
export function applyTraceEvent(frame: MutableFrame, event: TraceEvent): void {
  if (event.line !== undefined) frame.line = event.line;
  if (event.description !== undefined) frame.description = event.description;
  frame.operation = event.type;

  switch (event.type) {
    case "assign": {
      const { name, value } = event.data;
      frame.variables[name] = value;
      break;
    }
    case "write": {
      const { i, value } = event.data;
      const nextStructures = { ...frame.structures };
      // Index writes apply to every dense vector structure of equal length
      // (array storage + heap view, etc.) so dual views stay synchronized.
      for (const key of ["array", "heap"] as const) {
        const vec = nextStructures[key];
        if (Array.isArray(vec) && i >= 0 && i < vec.length) {
          const next = [...vec];
          next[i] = value as number | string;
          nextStructures[key] = next;
        }
      }
      frame.structures = nextStructures;
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: [i],
        indexKinds: { [i]: "write" },
      };
      if (!frame.description) frame.description = `Write ${String(value)} at index ${i}.`;
      break;
    }
    case "compare": {
      const { i, j, values, kinds: dataKinds } = event.data;
      frame.variables.__compare = { i, j, values };
      const indexKinds = dataKinds
        ? parseKinds(dataKinds)
        : { [i]: "comparing", [j]: "comparing" };
      const indices =
        Object.keys(indexKinds).map(Number).filter((n) => !Number.isNaN(n));
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: indices.length ? indices : [i, j],
        indexKinds,
      };
      if (!frame.description) {
        const source =
          frame.structures.heap ?? frame.structures.array;
        const left = values?.[0] ?? source?.[i];
        const right = values?.[1] ?? source?.[j];
        frame.description =
          `Compare indices ${i} and ${j}` +
          (left !== undefined && right !== undefined
            ? ` (${String(left)} vs ${String(right)})`
            : ".");
      }
      break;
    }
    case "swap": {
      const { i, j } = event.data;
      const nextStructures = { ...frame.structures };
      for (const key of ["array", "heap"] as const) {
        const vec = nextStructures[key];
        if (Array.isArray(vec) && i >= 0 && j >= 0 && i < vec.length && j < vec.length) {
          const next = [...vec];
          const tmp = next[i];
          next[i] = next[j];
          next[j] = tmp;
          nextStructures[key] = next;
        }
      }
      frame.structures = nextStructures;
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: [i, j],
        indexKinds: { [i]: "swapped", [j]: "swapped" },
      };
      if (!frame.description) frame.description = `Swap indices ${i} and ${j}.`;
      break;
    }
    case "call": {
      frame.callStack.push(event.data.frame);
      frame.variables.__callStack = [...frame.callStack];
      if (event.data.args) {
        for (const [k, v] of Object.entries(event.data.args)) {
          frame.variables[k] = v;
        }
      }
      if (!frame.description) frame.description = `Call ${event.data.frame}`;
      break;
    }
    case "return": {
      const idx = frame.callStack.lastIndexOf(event.data.frame);
      if (idx >= 0) frame.callStack.splice(idx, 1);
      else frame.callStack.pop();
      frame.variables.__callStack = [...frame.callStack];
      if (event.data.value !== undefined) {
        frame.variables.result = event.data.value;
        // Generic destination region: list/tuple returns populate `output`.
        if (Array.isArray(event.data.value)) {
          frame.structures = {
            ...frame.structures,
            output: [...(event.data.value as (number | string)[])],
          };
        }
      }
      if (!frame.description) {
        frame.description =
          event.data.value !== undefined
            ? `Return from ${event.data.frame}: ${JSON.stringify(event.data.value)}`
            : `Return from ${event.data.frame}`;
      }
      break;
    }
    case "line": {
      frame.line = event.data.line;
      break;
    }
    case "highlight": {
      const { indices, kinds, sorted, clear, nodes, edges } = event.data;
      if (clear) {
        frame.highlights = emptyHighlights(sorted ?? []);
      } else {
        const indexKinds = parseKinds(kinds);
        const idx =
          indices ??
          Object.keys(indexKinds).map(Number).filter((n) => !Number.isNaN(n));
        frame.highlights = {
          nodes: nodes ? [...nodes] : [],
          edges: edges ? [...edges] : [],
          indices: idx,
          indexKinds,
          sorted: sorted ?? frame.highlights.sorted ?? [],
        };
      }
      break;
    }
    case "node": {
      const { op, id, value, parent, structure } = event.data;
      const key = (structure === "trie" ? "trie" : "tree") as "tree" | "trie";
      const useGraph = structure === "graph" || structure === "list";
      if (useGraph || structure === "graph") {
        const g = ensureGraph(frame);
        if (op === "delete") {
          g.nodes = g.nodes.filter((n) => n.id !== id);
          g.edges = g.edges.filter((e) => e.from !== id && e.to !== id);
        } else {
          const existing = g.nodes.find((n) => n.id === id);
          if (existing) {
            if (value !== undefined) existing.value = value as number | string;
          } else {
            g.nodes.push({ id, value: value as number | string | undefined });
          }
        }
      } else {
        const t = ensureTree(frame, key);
        if (op === "delete") {
          t.nodes = t.nodes.filter((n) => n.id !== id);
          if (t.root === id) t.root = null;
        } else {
          const existing = t.nodes.find((n) => n.id === id);
          if (existing) {
            if (value !== undefined) existing.value = value as number | string;
            if (parent !== undefined) {
              /* parent wiring left to emitter via edge/left/right fields */
            }
          } else {
            t.nodes.push({
              id,
              value: value as number | string | undefined,
              left: null,
              right: null,
            });
            if (!t.root) t.root = id;
            if (parent) {
              const p = t.nodes.find((n) => n.id === parent);
              if (p) {
                if (!p.left) p.left = id;
                else if (!p.right) p.right = id;
                else {
                  p.children = [...(p.children ?? []), id];
                }
              }
            }
          }
        }
      }
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        nodes: [id],
      };
      if (!frame.description) frame.description = `${op} node ${id}`;
      break;
    }
    case "edge": {
      const { op, id, from, to, label, structure } = event.data;
      const g = ensureGraph(frame);
      if (op === "delete") {
        g.edges = g.edges.filter((e) => e.id !== id);
      } else {
        const existing = g.edges.find((e) => e.id === id);
        if (existing) {
          existing.from = from;
          existing.to = to;
          if (label !== undefined) existing.label = label;
        } else {
          g.edges.push({ id, from, to, label });
        }
      }
      if (structure === "tree" || structure === "trie") {
        const t = ensureTree(frame, structure === "trie" ? "trie" : "tree");
        const p = t.nodes.find((n) => n.id === from);
        if (p && op !== "delete") {
          if (!p.left) p.left = to;
          else if (!p.right) p.right = to;
        }
      }
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        edges: [id],
        nodes: [from, to],
      };
      if (!frame.description) frame.description = `${op} edge ${id}`;
      break;
    }
    case "link": {
      const { name, from, to } = event.data;
      frame.links[name] = { from: from ?? null, to: to ?? null };
      if (!frame.description) {
        frame.description = `Link ${name}: ${String(from)} → ${String(to)}`;
      }
      break;
    }
    case "focus": {
      frame.focus = {
        entity: event.data.entity,
        structure: event.data.structure,
        index: event.data.index,
      };
      if (typeof event.data.index === "number") {
        frame.highlights = {
          ...emptyHighlights(frame.highlights.sorted),
          indices: [event.data.index],
          indexKinds: { [event.data.index]: "focus" },
        };
      } else if (event.data.entity) {
        frame.highlights = {
          ...emptyHighlights(frame.highlights.sorted),
          nodes: [event.data.entity],
        };
      }
      if (!frame.description) frame.description = "Focus";
      break;
    }
    case "struct": {
      const { name, value } = event.data;
      frame.structures = { ...frame.structures, [name]: value };
      if (!frame.description) frame.description = `Update ${name}`;
      break;
    }
    default: {
      const _exhaustive: never = event;
      void _exhaustive;
    }
  }
}

/**
 * Materialize one absolute Frame per event.
 * Structures seed only from metadata.initial (+ structure events).
 */
export function reduceTrace(doc: TraceDocument): Frame[] {
  return reduceTraceDetailed(doc).frames;
}

/** Reduce plus observed runtime stats (not declared complexity). */
export function reduceTraceDetailed(doc: TraceDocument): {
  frames: Frame[];
  stats: ExecutionStats;
} {
  const frame = createMutableFrame(doc);
  const frames: Frame[] = [];
  const stats: ExecutionStats = {
    comparisons: 0,
    swaps: 0,
    assignments: 0,
    accesses: 0,
    calls: 0,
    returns: 0,
    maxDepth: 0,
    duration: 0,
    eventCount: doc.events.length,
  };

  for (let i = 0; i < doc.events.length; i++) {
    const event = doc.events[i]!;
    applyTraceEvent(frame, event);
    frames.push(cloneFrame(frame, i, doc.algorithm));
    switch (event.type) {
      case "compare":
        stats.comparisons += 1;
        break;
      case "swap":
        stats.swaps += 1;
        break;
      case "assign":
        stats.assignments += 1;
        break;
      case "write":
        stats.accesses += 1;
        break;
      case "call":
        stats.calls += 1;
        break;
      case "return":
        stats.returns += 1;
        break;
      default:
        break;
    }
    stats.maxDepth = Math.max(stats.maxDepth, frame.callStack.length);
  }

  const firstTs = doc.events[0]?.timestamp;
  const lastTs = doc.events[doc.events.length - 1]?.timestamp;
  if (typeof firstTs === "number" && typeof lastTs === "number") {
    stats.duration = Math.max(0, lastTs - firstTs);
  }

  return { frames, stats };
}
