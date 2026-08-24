import type { ExecutionState } from "@algoverse/core";
import type { SceneGraph, SceneNode, SceneEdge } from "./types";
import { layoutIndexTree } from "./indexLayout";
import { projectGraph } from "./projectGraph";

const BAR_W = 42;
const GAP = 6;
const SLOT = BAR_W + GAP;

/** Build a serializable SceneGraph from execution state. Layout lives here, not in React. */
export function sceneFromExecution(
  state: ExecutionState,
  viewW = 640,
  viewH = 360,
): SceneGraph {
  const primary =
    state.presentation?.primaryStructure ??
    (state.structures.graph
      ? "graph"
      : state.structures.heap
        ? "heap"
        : state.structures.array
          ? "array"
          : "array");

  if (primary === "graph" && state.structures.graph) {
    const proj = projectGraph(state.structures.graph.nodes, viewW, viewH);
    const nodes: SceneNode[] = state.structures.graph.nodes.map((n) => ({
      id: n.id,
      kind: "node",
      value: n.label,
      label: String(n.label),
      visualState: state.highlights.nodes.includes(n.id) ? "active" : undefined,
      x: proj.sx(n.x ?? 0) - 22,
      y: proj.sy(n.y ?? 0) - 22,
      w: 44,
      h: 44,
    }));
    const edges: SceneEdge[] = state.structures.graph.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      visualState: state.highlights.edges.includes(e.id) ? "active" : undefined,
    }));
    return { nodes, edges, width: viewW, height: viewH, structure: "graph" };
  }

  if (primary === "heap" && (state.structures.heap || state.structures.array)) {
    const vec = state.structures.heap ?? state.structures.array ?? [];
    const { nodes: laid, positions } = layoutIndexTree(vec, viewW, viewH);
    const nodes: SceneNode[] = laid.map((n) => {
      const p = positions.get(n.index)!;
      return {
        id: `heap-${n.index}`,
        kind: "node",
        value: n.value,
        label: String(n.value),
        visualState: state.highlights.indexKinds?.[n.index],
        x: p.cx - 22,
        y: p.cy - 22,
        w: 44,
        h: 44,
      };
    });
    return { nodes, edges: [], width: viewW, height: viewH, structure: "heap" };
  }

  const arr = state.structures.array ?? [];
  const nodes: SceneNode[] = arr.map((value, i) => ({
    id: `bar-${i}`,
    kind: "bar",
    value,
    label: String(value),
    visualState: state.highlights.indexKinds?.[i],
    x: i * SLOT,
    y: 0,
    w: BAR_W,
    h: 120,
  }));
  return {
    nodes,
    edges: [],
    width: Math.max(viewW, arr.length * SLOT),
    height: viewH,
    structure: "array",
  };
}
