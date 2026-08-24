// src/indexLayout.ts
function parentIndex(i) {
  return i <= 0 ? null : Math.floor((i - 1) / 2);
}
function leftChildIndex(i, n) {
  const c = 2 * i + 1;
  return c < n ? c : null;
}
function rightChildIndex(i, n) {
  const c = 2 * i + 2;
  return c < n ? c : null;
}
function indexTreeFromVector(values) {
  const n = values.length;
  return values.map((value, index) => ({
    index,
    value,
    depth: index === 0 ? 0 : Math.floor(Math.log2(index + 1)),
    parentIndex: parentIndex(index),
    leftIndex: leftChildIndex(index, n),
    rightIndex: rightChildIndex(index, n)
  }));
}
function layoutIndexTree(values, viewW = 640, viewH = 360, padX = 40, padY = 36) {
  const nodes = indexTreeFromVector(values);
  const positions = /* @__PURE__ */ new Map();
  if (!nodes.length) return { nodes, positions };
  const maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
  const usableW = viewW - padX * 2;
  const usableH = viewH - padY * 2;
  const byDepth = /* @__PURE__ */ new Map();
  for (const node of nodes) {
    const row = byDepth.get(node.depth) ?? [];
    row.push(node);
    byDepth.set(node.depth, row);
  }
  for (const [depth, row] of byDepth) {
    row.forEach((node, col) => {
      const cx = row.length <= 1 ? viewW / 2 : padX + col / Math.max(row.length - 1, 1) * usableW;
      const cy = maxDepth === 0 ? padY + usableH * 0.2 : padY + depth / maxDepth * usableH;
      positions.set(node.index, { cx, cy });
    });
  }
  return { nodes, positions };
}

// src/projectGraph.ts
function projectGraph(nodes, viewW = 560, viewH = 380, pad = 56) {
  const xs = nodes.map((n) => n.x ?? 0);
  const ys = nodes.map((n) => n.y ?? 0);
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 1);
  const minY = Math.min(...ys, 0);
  const maxY = Math.max(...ys, 1);
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  return {
    sx: (x) => pad + (x - minX) / spanX * (viewW - pad * 2),
    sy: (y) => pad + (y - minY) / spanY * (viewH - pad * 2)
  };
}

// src/fromExecution.ts
var BAR_W = 42;
var GAP = 6;
var SLOT = BAR_W + GAP;
function sceneFromExecution(state, viewW = 640, viewH = 360) {
  const primary = state.presentation?.primaryStructure ?? (state.structures.graph ? "graph" : state.structures.heap ? "heap" : state.structures.array ? "array" : "array");
  if (primary === "graph" && state.structures.graph) {
    const proj = projectGraph(state.structures.graph.nodes, viewW, viewH);
    const nodes2 = state.structures.graph.nodes.map((n) => ({
      id: n.id,
      kind: "node",
      value: n.label,
      label: String(n.label),
      visualState: state.highlights.nodes.includes(n.id) ? "active" : void 0,
      x: proj.sx(n.x ?? 0) - 22,
      y: proj.sy(n.y ?? 0) - 22,
      w: 44,
      h: 44
    }));
    const edges = state.structures.graph.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      visualState: state.highlights.edges.includes(e.id) ? "active" : void 0
    }));
    return { nodes: nodes2, edges, width: viewW, height: viewH, structure: "graph" };
  }
  if (primary === "heap" && (state.structures.heap || state.structures.array)) {
    const vec = state.structures.heap ?? state.structures.array ?? [];
    const { nodes: laid, positions } = layoutIndexTree(vec, viewW, viewH);
    const nodes2 = laid.map((n) => {
      const p = positions.get(n.index);
      return {
        id: `heap-${n.index}`,
        kind: "node",
        value: n.value,
        label: String(n.value),
        visualState: state.highlights.indexKinds?.[n.index],
        x: p.cx - 22,
        y: p.cy - 22,
        w: 44,
        h: 44
      };
    });
    return { nodes: nodes2, edges: [], width: viewW, height: viewH, structure: "heap" };
  }
  const arr = state.structures.array ?? [];
  const nodes = arr.map((value, i) => ({
    id: `bar-${i}`,
    kind: "bar",
    value,
    label: String(value),
    visualState: state.highlights.indexKinds?.[i],
    x: i * SLOT,
    y: 0,
    w: BAR_W,
    h: 120
  }));
  return {
    nodes,
    edges: [],
    width: Math.max(viewW, arr.length * SLOT),
    height: viewH,
    structure: "array"
  };
}

// src/fromPlan.ts
function timelineFromPlan(plan, stepBudgetSec = 0.65) {
  const tracks = [];
  let t = 0;
  const total = plan.phases.reduce((s, p) => s + p.weight, 0) || 1;
  for (const phase of plan.phases) {
    const duration = phase.weight / total * stepBudgetSec;
    if (plan.swap && phase.id === "action") {
      const [a, b] = plan.swap;
      tracks.push({
        target: `bar-${a}`,
        property: "x",
        from: a,
        to: b,
        phase: phase.id,
        duration,
        delay: t,
        easing: "power2.inOut"
      });
      tracks.push({
        target: `bar-${b}`,
        property: "x",
        from: b,
        to: a,
        phase: phase.id,
        duration,
        delay: t,
        easing: "power2.inOut"
      });
    }
    t += duration;
  }
  return { tracks, duration: t || stepBudgetSec };
}
export {
  indexTreeFromVector,
  layoutIndexTree,
  leftChildIndex,
  parentIndex,
  projectGraph,
  rightChildIndex,
  sceneFromExecution,
  timelineFromPlan
};
//# sourceMappingURL=index.js.map