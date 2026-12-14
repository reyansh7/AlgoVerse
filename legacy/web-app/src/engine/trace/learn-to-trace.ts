/**
 * Learn → Trace adapter (skeleton).
 *
 * Converts curated Learn `ExecutionEvent[]` into a TraceDocument so the
 * website can migrate toward Trace as the single source of truth.
 *
 * Freeze: do not expand ExecutionEvent; add capability on Trace instead.
 */

import type { ExecutionEvent } from "@/core/events/types";
import type { Structures } from "@/core/types/execution";
import {
  TraceRecorder,
  type TraceDocument,
  type TraceVersion,
} from "@/core/trace";

export interface LearnToTraceOptions {
  algorithm: string;
  language?: string;
  version?: TraceVersion;
  /** Initial structures when the first setStructure is missing. */
  initial?: Structures;
}

function bootstrapFromStructures(structures: Structures): TraceDocument["metadata"]["initial"] {
  const initial: TraceDocument["metadata"]["initial"] = {};
  if (structures.array) initial.array = [...structures.array];
  if (structures.stack) initial.stack = [...structures.stack];
  if (structures.queue) initial.queue = [...structures.queue];
  if (structures.hashmap) initial.map = { ...structures.hashmap };
  if (structures.table) initial.table = structures.table.map((r) => [...r]);
  if (structures.graph) {
    initial.graph = {
      directed: structures.graph.edges.some((e) => e.directed),
      nodes: structures.graph.nodes.map((n) => ({
        id: n.id,
        value: typeof n.label === "number" || typeof n.label === "string" ? n.label : n.id,
        x: n.x,
        y: n.y,
      })),
      edges: structures.graph.edges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.weight !== undefined ? String(e.weight) : undefined,
      })),
    };
  }
  if (!initial.array && !initial.graph && !initial.stack && !initial.queue) {
    initial.array = [];
  }
  return initial;
}

/**
 * Best-effort conversion of Learn events → TraceDocument.
 * Unsupported Learn ops are skipped with an assign marker for debugging.
 */
export function learnEventsToTrace(
  events: ExecutionEvent[],
  opts: LearnToTraceOptions,
): TraceDocument {
  let initial = opts.initial
    ? bootstrapFromStructures(opts.initial)
    : ({ array: [] } as TraceDocument["metadata"]["initial"]);

  const firstStruct = events.find((e) => e.type === "setStructure");
  if (firstStruct && firstStruct.type === "setStructure") {
    initial = bootstrapFromStructures(firstStruct.structures);
  }

  const needsV02 = Boolean(
    initial.graph || initial.tree || initial.map || initial.list || initial.heap,
  );
  const tr = new TraceRecorder({
    algorithm: opts.algorithm,
    language: opts.language ?? "learn",
    version: opts.version ?? (needsV02 ? "0.2" : "0.1"),
    metadata: { initial },
  });
  tr.call("main");

  for (const e of events) {
    const line = e.line;
    const description = e.description;
    switch (e.type) {
      case "setStructure": {
        if (e.structures.array) {
          tr.struct("array", e.structures.array, { line, description });
        }
        if (e.structures.stack) {
          tr.struct("stack", e.structures.stack, { line, description });
        }
        if (e.structures.queue) {
          tr.struct("queue", e.structures.queue, { line, description });
        }
        if (e.structures.hashmap) {
          tr.struct("map", e.structures.hashmap, { line, description });
        }
        if (e.structures.graph) {
          tr.struct("graph", e.structures.graph, { line, description });
        }
        break;
      }
      case "compare": {
        const [i, j] = e.indices ?? [];
        if (typeof i === "number" && typeof j === "number") {
          tr.compare(i, j, { values: e.values, line, description });
        } else if (e.nodes?.length) {
          tr.highlight({
            nodes: e.nodes,
            line,
            description: description ?? "Compare nodes",
          });
        }
        break;
      }
      case "swap":
        tr.swap(e.i, e.j, { line, description });
        break;
      case "highlight": {
        const kinds: Record<string, string> = {};
        if (e.kinds) {
          for (const [k, v] of Object.entries(e.kinds)) kinds[String(k)] = v;
        }
        tr.highlight({
          indices: e.indices,
          kinds,
          sorted: e.sorted,
          clear: e.clear,
          nodes: e.nodes,
          edges: e.edges,
          line,
          description,
        });
        break;
      }
      case "movePointer":
        tr.assign(e.name, e.index, { line, description });
        if (typeof e.index === "number") {
          tr.focus({ index: e.index, line, description });
        }
        break;
      case "visitNode":
        tr.highlight({
          nodes: [e.nodeId],
          edges: e.edgeId ? [e.edgeId] : undefined,
          line,
          description: description ?? `Visit ${e.nodeId}`,
        });
        tr.focus({ entity: e.nodeId, structure: "graph", line });
        break;
      case "enqueue":
        tr.assign("__enqueue", e.value, { line, description });
        break;
      case "dequeue":
        tr.assign("__dequeue", e.value ?? null, { line, description });
        break;
      case "push":
        tr.assign("__push", e.value, { line, description });
        break;
      case "pop":
        tr.assign("__pop", e.value ?? null, { line, description });
        break;
      case "insertNode":
        tr.node({
          op: "create",
          id: e.nodeId,
          parent: e.parentId,
          value: e.value,
          structure: "tree",
          line,
          description,
        });
        break;
      case "deleteNode":
        tr.node({
          op: "delete",
          id: e.nodeId,
          structure: "tree",
          line,
          description,
        });
        break;
      case "updateVariable":
        tr.assign(e.name, e.value, { line, description });
        break;
      case "returnValue":
        tr.return("main", { value: e.value, line, description });
        break;
      case "setLine":
        tr.line(e.line, { description });
        break;
      case "describe":
        tr.assign("__note", e.description, { description: e.description });
        break;
      case "done":
        tr.return("main", { value: e.value, description: description ?? "Done" });
        break;
      default:
        break;
    }
  }

  return tr.toDocument();
}
