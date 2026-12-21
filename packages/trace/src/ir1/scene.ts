/**
 * Animation compiler v0 (ADR-0006): semantic steps -> scene state per step,
 * with stable ids, deterministic layout and pure interpolation.
 *
 * - `Timeline.sceneAt(i)` is a pure function of (analysis, i). Array scenes
 *   are rebuilt from the nearest checkpoint (every K steps) by applying step
 *   deltas, so random seeks equal linear playback (property-tested).
 * - `frameAt(timeline, p)` renders a fractional position p in [0, n-1]:
 *   transition(i) = interpolate(sceneAt(i), sceneAt(i+1), ease(p - i)).
 *   Reverse playback is the same function with p decreasing (t 1 -> 0).
 * - No wall clock, no randomness, no animation library owns time.
 */
import type { Analysis, ArrayStep, GraphMeta, GraphStep, Step, StructureStep } from "./semantics";

// ------------------------------------------------------------------ scene states
export interface Bar { id: number; value: number; label: string }
export interface ArrayScene {
  kind: "array";
  step: number;
  bars: Bar[]; // in index order
  active: number[]; // bar ids
  arc: [number, number] | null; // bar ids (from, to)
  settled: number[]; // bar ids
  tone: Step["tone"];
  cursors?: Record<string, number>; // M9: evidence-derived index variables -> slot
  /** Evidence-backed windows (lo/hi) that are live at this step. */
  spans?: { from: number; to: number }[];
}
export type NodeRole = "idle" | "frontier" | "visited" | "current" | "path";
export interface GraphScene {
  kind: "graph";
  step: number;
  roles: Record<string, NodeRole>;
  queue: string[];
  tree: [string, string][];
  focus: string | null;
  focusEdge: [string, string] | null;
  /** Result order. Painted as a path only when consecutive keys are real edges. */
  order: string[];
  tone: Step["tone"];
}
export interface GenericScene {
  kind: "generic";
  step: number;
  tone: Step["tone"];
}
/** Structure scene (M5): the engine step to draw; marks are served by the engine on demand. */
export interface StructureScene {
  kind: "structures";
  step: number;
  es: number;
  tone: Step["tone"];
}
export type Scene = ArrayScene | GraphScene | StructureScene | GenericScene;

interface ArrayCore { bars: Bar[]; nextId: number }

function applyDelta(core: ArrayCore, step: ArrayStep): void {
  const d = step.delta;
  if (!d) return;
  const bars = core.bars;
  switch (d.type) {
    case "swap": {
      const t = bars[d.i];
      bars[d.i] = bars[d.j];
      bars[d.j] = t;
      break;
    }
    case "set":
      if (bars[d.index]) bars[d.index] = { id: bars[d.index].id, value: d.value, label: d.label };
      break;
    case "perm": {
      const old = bars.slice();
      for (let q = 0; q < d.perm.length; q++) bars[q] = old[d.perm[q]];
      break;
    }
    case "insert":
      bars.splice(d.index, 0, { id: core.nextId++, value: d.value, label: d.label });
      break;
    case "remove":
      bars.splice(d.index, 1);
      break;
    case "replace":
      core.bars = d.values.map((v, q) => ({ id: core.nextId++, value: v, label: d.labels[q] ?? String(v) }));
      break;
  }
}

export class Timeline {
  readonly steps: Step[];
  private checkpoints: ArrayCore[] = [];
  readonly every: number;
  readonly maxAbs: number;

  constructor(readonly analysis: Analysis, every = 64) {
    this.steps = analysis.steps;
    this.every = every;
    let maxAbs = 1;
    if (analysis.scene === "array" && analysis.array) {
      const core: ArrayCore = {
        bars: analysis.array.initial.map((v, q) => ({ id: q + 1, value: v, label: analysis.array!.labels[q] ?? String(v) })),
        nextId: analysis.array.initial.length + 1,
      };
      for (const b of core.bars) maxAbs = Math.max(maxAbs, Math.abs(b.value));
      for (let i = 0; i < this.steps.length; i++) {
        applyDelta(core, this.steps[i] as ArrayStep);
        if (i % every === 0) this.checkpoints.push({ bars: core.bars.slice(), nextId: core.nextId });
        for (const b of core.bars) maxAbs = Math.max(maxAbs, Math.abs(b.value));
      }
    }
    this.maxAbs = maxAbs;
  }

  get length(): number {
    return this.steps.length;
  }

  sceneAt(i: number): Scene {
    const n = this.steps.length;
    const idx = Math.max(0, Math.min(n - 1, Math.floor(i)));
    const step = this.steps[idx];
    if (!step) return { kind: "generic", step: 0, tone: "start" };
    if (step.scene === "array") return this.arrayAt(idx);
    if (step.scene === "graph") {
      const edges = this.analysis.graph?.edges ?? [];
      const done = this.steps[n - 1];
      const proven = done?.scene === "graph" && trailIsPath((done as GraphStep).trail, edges);
      return graphScene(step as GraphStep, idx, edges, proven);
    }
    if (step.scene === "structures") return { kind: "structures", step: idx, es: (step as StructureStep).es, tone: step.tone };
    return { kind: "generic", step: idx, tone: step.tone };
  }

  private arrayAt(idx: number): ArrayScene {
    const c = Math.floor(idx / this.every);
    const cp = this.checkpoints[c];
    const core: ArrayCore = { bars: cp.bars.slice(), nextId: cp.nextId };
    for (let i = c * this.every + 1; i <= idx; i++) applyDelta(core, this.steps[i] as ArrayStep);
    const step = this.steps[idx] as ArrayStep;
    const ids = core.bars.map((b) => b.id);
    const settledFrom = this.analysis.array?.settledFrom;
    const settled = settledFrom ? ids.filter((_, q) => settledFrom[q] !== undefined && settledFrom[q] <= idx) : [];
    return {
      kind: "array",
      step: idx,
      bars: core.bars,
      active: step.active.map((q) => ids[q]).filter((x) => x !== undefined),
      arc: step.arc ? [ids[step.arc[0]], ids[step.arc[1]]] : null,
      settled,
      tone: step.tone,
      cursors: step.cursors,
      spans: liveSpans(this.analysis.windows, step.cursors),
    };
  }
}

/** Window pairs whose both ends are currently in-bounds ints. */
export function liveSpans(
  windows: [string, string][] | undefined,
  cursors: Record<string, number> | undefined,
): { from: number; to: number }[] | undefined {
  if (!windows?.length || !cursors) return undefined;
  const out: { from: number; to: number }[] = [];
  for (const [a, b] of windows) {
    if (!(a in cursors) || !(b in cursors)) continue;
    const from = Math.min(cursors[a], cursors[b]);
    const to = Math.max(cursors[a], cursors[b]);
    if (to > from) out.push({ from, to });
  }
  return out.length ? out : undefined;
}

function trailIsPath(trail: string[], edges: [string, string, string?][]): boolean {
  if (trail.length < 2) return false;
  const touch = new Set(edges.flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`]));
  return trail.every((k, i) => i === 0 || touch.has(`${trail[i - 1]}>${k}`));
}

function graphScene(step: GraphStep, idx: number, edges: [string, string, string?][], proven: boolean): GraphScene {
  const roles: Record<string, NodeRole> = {};
  for (const k of step.visited) roles[k] = "visited";
  for (const k of step.frontier) roles[k] = "frontier";
  const trail = step.trail;
  // A visit-order prefix can be a path by accident. Paint it only when the
  // returned sequence itself is a path of observed edges.
  if (proven && trailIsPath(trail, edges)) for (const k of trail) roles[k] = "path";
  if (step.current) roles[step.current] = "current";
  return {
    kind: "graph", step: idx, roles, queue: step.frontier.slice(), tree: step.tree.slice(),
    focus: step.focus ?? null, focusEdge: step.focusEdge ?? null, order: trail.slice(), tone: step.tone,
  };
}

// ------------------------------------------------------------------ easing + interpolation
export function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export interface BarFrame { id: number; x: number; value: number; label: string; opacity: number; role: "idle" | "active" | "settled" }
export interface ArrayFrame {
  kind: "array";
  bars: BarFrame[]; // x in slot units (0..n-1, fractional while moving)
  slots: number;
  arc: { from: number; to: number; progress: number } | null; // slot x positions
  fromStep: number;
  toStep: number;
  t: number;
  /** slot position (fractional while gliding) and opacity per cursor name */
  cursors: { name: string; x: number; opacity: number }[];
  /** Live evidence-backed windows; empty when a bound leaves range (lifetime ended). */
  spans: { from: number; to: number }[];
}

export function interpolateArray(a: ArrayScene, b: ArrayScene, tRaw: number): ArrayFrame {
  const t = ease(tRaw);
  const posA = new Map(a.bars.map((bar, q) => [bar.id, { q, bar }]));
  const posB = new Map(b.bars.map((bar, q) => [bar.id, { q, bar }]));
  const out: BarFrame[] = [];
  const target = t >= 0.5 ? b : a;
  const activeSet = new Set(target.active);
  const settledSet = new Set(target.settled);
  for (const [id, pb] of posB) {
    const pa = posA.get(id);
    const x = pa ? pa.q + (pb.q - pa.q) * t : pb.q;
    const value = pa ? pa.bar.value + (pb.bar.value - pa.bar.value) * t : pb.bar.value;
    out.push({ id, x, value, label: t >= 0.5 || !pa ? pb.bar.label : pa.bar.label, opacity: pa ? 1 : t,
      role: activeSet.has(id) ? "active" : settledSet.has(id) ? "settled" : "idle" });
  }
  for (const [id, pa] of posA) {
    if (posB.has(id)) continue;
    out.push({ id, x: pa.q, value: pa.bar.value, label: pa.bar.label, opacity: 1 - t, role: "idle" });
  }
  out.sort((p, q) => p.id - q.id);
  const arcScene = b.arc ? b : null;
  let arc: ArrayFrame["arc"] = null;
  if (arcScene && arcScene.arc) {
    const fromA = posA.get(arcScene.arc[0])?.q ?? 0;
    const toA = posA.get(arcScene.arc[1])?.q ?? 0;
    arc = { from: fromA, to: toA, progress: t };
  }
  const cur: ArrayFrame["cursors"] = [];
  const ca = a.cursors ?? {}, cb = b.cursors ?? {};
  for (const name of new Set([...Object.keys(ca), ...Object.keys(cb)])) {
    if (name in ca && name in cb) cur.push({ name, x: ca[name] + (cb[name] - ca[name]) * t, opacity: 1 });
    else if (name in cb) cur.push({ name, x: cb[name], opacity: t });
    else cur.push({ name, x: ca[name], opacity: 1 - t });
  }
  // Prefer the destination step's spans (lifetime ends when a bound leaves).
  const spans = (t >= 0.5 ? b.spans : a.spans) ?? [];
  return { kind: "array", bars: out, slots: Math.max(a.bars.length, b.bars.length, 1), arc, fromStep: a.step, toStep: b.step, t: tRaw, cursors: cur, spans };
}

export interface GraphFrame {
  kind: "graph";
  from: GraphScene;
  to: GraphScene;
  t: number;
}

export interface StructureFrame {
  kind: "structures";
  from: StructureScene;
  to: StructureScene;
  t: number;
}

export type Frame = ArrayFrame | GraphFrame | StructureFrame | { kind: "generic"; step: number };

/** Render state for fractional position p (pure). */
export function frameAt(tl: Timeline, p: number): Frame {
  const n = tl.length;
  if (n === 0) return { kind: "generic", step: 0 };
  const pc = Math.max(0, Math.min(n - 1, p));
  const i = Math.floor(pc);
  const t = pc - i;
  // at an integer position we show the completed step i (transition (i-1 -> i) at t=1)
  const fromIdx = t === 0 ? Math.max(0, i - 1) : i;
  const toIdx = stepIndexAt(tl, pc);
  const tt = t === 0 ? 1 : t;
  const a = tl.sceneAt(fromIdx);
  const b = tl.sceneAt(toIdx);
  if (a.kind === "array" && b.kind === "array") return interpolateArray(a, b, tt);
  if (a.kind === "graph" && b.kind === "graph") return { kind: "graph", from: a, to: b, t: ease(tt) };
  if (a.kind === "structures" && b.kind === "structures") return { kind: "structures", from: a, to: b, t: ease(tt) };
  return { kind: "generic", step: toIdx };
}

/** Index of the step whose sentence/line is shown at position p. */
export function stepIndexAt(tl: Pick<Timeline, "length">, p: number): number {
  const n = tl.length;
  if (!n) return 0;
  const pc = Math.max(0, Math.min(n - 1, p));
  return Math.ceil(pc);
}

// ------------------------------------------------------------------ deterministic graph layout
export interface Point { x: number; y: number }

/**
 * Deterministic layout: if integer node keys and every edge joins k and k+1
 * (same row) or k and k+W for one W > 1, the graph is drawn as a lattice
 * (x = k mod W, y = k div W). Otherwise: classical MDS of hop distances
 * (power iteration from fixed vectors) refined by SMACOF stress majorisation.
 */
export function layoutGraph(meta: GraphMeta): Map<string, Point> {
  const lattice = latticeLayout(meta);
  if (lattice) return lattice;
  return stressLayout(meta);
}

function latticeLayout(meta: GraphMeta): Map<string, Point> | null {
  const ints = meta.nodes.map((n) => (n.key.startsWith("i:") ? Number(n.key.slice(2)) : NaN));
  if (ints.some((v) => !Number.isInteger(v) || v < 0)) return null;
  const diffs = new Set<number>();
  for (const [a, b] of meta.edges) diffs.add(Math.abs(Number(a.slice(2)) - Number(b.slice(2))));
  const big = [...diffs].filter((d) => d !== 1);
  if (big.length > 1 || meta.edges.length === 0) return null;
  const maxKey = Math.max(...ints);
  const W = big.length === 1 ? big[0] : maxKey + 1;
  if (W < 2) return null;
  for (const [a, b] of meta.edges) {
    const x = Number(a.slice(2));
    const y = Number(b.slice(2));
    if (Math.abs(x - y) === 1 && Math.floor(x / W) !== Math.floor(y / W)) return null;
  }
  const pos = new Map<string, Point>();
  meta.nodes.forEach((n, q) => pos.set(n.key, { x: ints[q] % W, y: Math.floor(ints[q] / W) }));
  return pos;
}

function hopDistances(meta: GraphMeta): number[][] {
  const n = meta.nodes.length;
  const index = new Map(meta.nodes.map((nd, q) => [nd.key, q]));
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of meta.edges) {
    const i = index.get(a)!;
    const j = index.get(b)!;
    adj[i].push(j);
    adj[j].push(i);
  }
  const D: number[][] = [];
  for (let s = 0; s < n; s++) {
    const d = new Array(n).fill(Infinity);
    d[s] = 0;
    const q = [s];
    for (let h = 0; h < q.length; h++) for (const v of adj[q[h]]) if (d[v] === Infinity) { d[v] = d[q[h]] + 1; q.push(v); }
    D.push(d);
  }
  let maxFinite = 1;
  for (const row of D) for (const v of row) if (v !== Infinity) maxFinite = Math.max(maxFinite, v);
  return D.map((row) => row.map((v) => (v === Infinity ? maxFinite + 1 : v)));
}

function stressLayout(meta: GraphMeta): Map<string, Point> {
  const n = meta.nodes.length;
  const pos = new Map<string, Point>();
  if (n === 0) return pos;
  if (n === 1) {
    pos.set(meta.nodes[0].key, { x: 0, y: 0 });
    return pos;
  }
  const D = hopDistances(meta);
  // classical MDS: B = -1/2 J D^2 J, top-2 eigenvectors by power iteration (fixed start vectors)
  const D2 = D.map((r) => r.map((v) => v * v));
  const rowMean = D2.map((r) => r.reduce((s, v) => s + v, 0) / n);
  const total = rowMean.reduce((s, v) => s + v, 0) / n;
  const B = D2.map((r, i) => r.map((v, j) => -0.5 * (v - rowMean[i] - rowMean[j] + total)));
  const eig = (deflate?: { v: number[]; l: number }) => {
    let v = Array.from({ length: n }, (_, i) => Math.cos(i * 1.7 + (deflate ? 1.3 : 0.4)) + 0.01 * i);
    let l = 0;
    for (let it = 0; it < 200; it++) {
      const w = B.map((r) => r.reduce((s, x, j) => s + x * v[j], 0));
      if (deflate) {
        const dot = deflate.v.reduce((s, x, j) => s + x * v[j], 0);
        for (let i = 0; i < n; i++) w[i] -= deflate.l * deflate.v[i] * dot;
      }
      const norm = Math.hypot(...w) || 1;
      l = norm;
      v = w.map((x) => x / norm);
    }
    return { v, l };
  };
  const e1 = eig();
  const e2 = eig(e1);
  let X = Array.from({ length: n }, (_, i) => [e1.v[i] * Math.sqrt(e1.l), e2.v[i] * Math.sqrt(e2.l)]);
  // SMACOF refinement with weights 1/d^2
  for (let it = 0; it < 120; it++) {
    const next = Array.from({ length: n }, () => [0, 0]);
    for (let i = 0; i < n; i++) {
      let wsum = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const dij = D[i][j];
        const w = 1 / (dij * dij);
        const dx = X[i][0] - X[j][0];
        const dy = X[i][1] - X[j][1];
        const cur = Math.hypot(dx, dy) || 1e-9;
        next[i][0] += w * (X[j][0] + (dij * dx) / cur);
        next[i][1] += w * (X[j][1] + (dij * dy) / cur);
        wsum += w;
      }
      next[i][0] /= wsum;
      next[i][1] /= wsum;
    }
    X = next;
  }
  meta.nodes.forEach((nd, i) => pos.set(nd.key, { x: X[i][0], y: X[i][1] }));
  return pos;
}
