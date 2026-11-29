/**
 * Structure scene (M4): recognised structures (ADR-0016) drawn from REPLAYED
 * state, one step per recognised operation. Nothing here moves or highlights
 * an element unless an op's evidence names it, and every position comes from
 * the replayed object graph at that op's seq (deterministic layout, no
 * physics, no names). Variable names are used only as display captions.
 */
import type { IrStream } from "./stream";
import { apply, display, emptyState, numeric, type ObjState, type State } from "./replay";
import type { Value } from "./types";
import type { Recognition, SemanticOpV1, StructureKind, OpTarget } from "./recognize";

export type PanelKind = "array" | "stack" | "queue" | "heap" | "matrix" | "linked_list" | "tree";
export type Hl = "focus" | "swap" | "write" | "compare" | "link" | "visit";

export interface CellView { key: string; label: string; hl?: Hl }
export interface NodeView { id: number; label: string; x: number; y: number; hl?: Hl }
export interface EdgeView { from: number; to: number; slot: number; hl?: Hl }
export interface PanelView {
  oid: number; // panel identity (list oid, or first node oid for node structures)
  kind: PanelKind;
  title: string;
  cells?: CellView[];
  grid?: CellView[][];
  nodes?: NodeView[];
  edges?: EdgeView[];
  /** heap only: index of the root slot (0 or 1), chosen from replayed states */
  base?: 0 | 1;
  /** elements not drawn because the panel is capped */
  hidden?: number;
}
export interface StructView { panels: PanelView[] }

export interface OpRef {
  op: string; p: "inferred" | "annotated"; basis: "observed" | "reconstructed"; confidence: number;
  evidence: number[]; why: string; structure?: StructureKind;
}

const DRAWN: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix", "array"]);
const SPECIAL: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix"]);
const CAP_CELLS = 32, CAP_GRID = 14, CAP_NODES = 40;

export const opRef = (o: SemanticOpV1): OpRef => ({ op: o.op, p: o.p, basis: o.basis, confidence: o.confidence, evidence: o.evidence, why: o.why, structure: o.structure });

/**
 * True when the recognition has a structure the array/graph scenes cannot
 * show AND the drawable panels carry at least half of the recognised
 * non-read ops. Otherwise most of the program's activity would be off stage,
 * and the generic view (every object) is the more truthful picture.
 */
export function wantsStructureScene(rec: Recognition): boolean {
  if (!rec.structures.some((s) => SPECIAL.has(s.kind) && rec.ops.some((o) => o.op !== "read" && touches(o, s.oids)))) return false;
  // ops with no object target (e.g. a compare of two locals) are on no panel and in no other view
  const acting = rec.ops.filter((o) => o.op !== "read" && o.targets.length > 0);
  const panels = choosePanels(rec);
  const covered = acting.filter((o) => panels.some((p) => touches(o, p.oids))).length;
  return acting.length > 0 && covered / acting.length >= 0.5;
}

const touches = (o: SemanticOpV1, oids: number[]) => o.targets.some((t) => oids.includes(t.oid));

interface Panel { kind: PanelKind; oids: number[]; ops: number }

/** Choose up to three panels: special structures first, then arrays the ops act on. */
export function choosePanels(rec: Recognition): Panel[] {
  const used = new Set<number>();
  const out: Panel[] = [];
  const ranked = rec.structures
    .filter((s) => DRAWN.has(s.kind))
    .map((s) => ({ kind: s.kind as PanelKind, oids: s.oids, ops: rec.ops.filter((o) => o.op !== "read" && touches(o, s.oids)).length }))
    .filter((p) => p.ops > 0)
    .sort((a, b) => (Number(SPECIAL.has(b.kind)) - Number(SPECIAL.has(a.kind))) || b.ops - a.ops);
  for (const p of ranked) {
    // an array that is also a heap/stack/queue is drawn once, as the richer kind
    const oids = p.oids.filter((o) => !used.has(o));
    if (!oids.length) continue;
    if (p.kind === "array" || p.kind === "stack" || p.kind === "queue" || p.kind === "heap" || p.kind === "matrix") {
      for (const oid of oids) {
        if (out.length >= 3) break;
        out.push({ kind: p.kind, oids: [oid], ops: p.ops });
        used.add(oid);
      }
    } else if (out.length < 3) {
      out.push({ kind: p.kind, oids, ops: p.ops });
      oids.forEach((o) => used.add(o));
    }
  }
  return out;
}

// ------------------------------------------------------------------ helpers
function refOid(v: Value | undefined): number | undefined {
  return v && v.t === "ref" ? v.oid : undefined;
}
function short(state: State, v: Value | undefined): string {
  if (!v) return "?";
  if (v.t === "ref") {
    const o = state.objects.get(v.oid);
    if (!o) return "…";
    if (o.kind === "tuple" && o.items.length <= 3) return `(${o.items.map((x) => short(state, x)).join(", ")})`;
    if (o.kind === "object") return nodeLabel(state, o);
    return o.kind === "dict" ? "{…}" : "[…]";
  }
  const s = display(v);
  return s.length > 10 ? s.slice(0, 9) + "…" : s;
}
/** A node's caption: its first scalar field, in attribute order. */
function nodeLabel(state: State, o: ObjState): string {
  for (const [, v] of o.entries) if (v.t !== "ref" && v.t !== "none") return short(state, v);
  for (const [, v] of o.entries) if (v.t === "ref" && state.objects.get(v.oid)?.kind === "tuple") return short(state, v);
  return o.type.name;
}
const keyOf = (p: (number | Value) | undefined): string | undefined =>
  p === undefined ? undefined : typeof p === "number" ? String(p) : p.t === "int" && "v" in p ? String(p.v) : p.t === "str" ? `s:${p.v}` : undefined;

/** Highlight per (oid -> keys) for one op. */
function highlights(o: SemanticOpV1 | undefined): Map<number, Map<string, Hl>> {
  const m = new Map<number, Map<string, Hl>>();
  if (!o) return m;
  const hl: Hl = o.op === "swap" ? "swap" : o.op === "compare" || o.op === "read" ? "compare" : o.op === "link" || o.op === "unlink" ? "link" : o.op === "visit" ? "visit" : "write";
  for (const t of o.targets) {
    let k = keyOf(t.path?.[0]);
    if (t.path && t.path.length >= 2) k = `${keyOf(t.path[0])},${keyOf(t.path[1])}`;
    const inner = m.get(t.oid) ?? new Map<string, Hl>();
    inner.set(k ?? "*", hl);
    m.set(t.oid, inner);
  }
  return m;
}

// ------------------------------------------------------------------ node structures
/** Attributes that ever hold a reference to a node of the panel, in first-seen order. */
function nodeSlots(state: State, nodes: Set<number>): string[] {
  const slots: string[] = [];
  for (const oid of nodes) {
    const o = state.objects.get(oid);
    if (!o) continue;
    for (const [k, v] of o.entries) {
      if (k.t !== "str") continue;
      const r = refOid(v);
      if ((r !== undefined && nodes.has(r)) || (v.t === "none" && slots.includes(k.v))) {
        if (!slots.includes(k.v)) slots.push(k.v);
      }
    }
  }
  // a back-pointer slot (child.parent, node.prev) mirrors another slot: every
  // x.s = y has y.t = x for some other slot t. Layout follows forward slots only.
  const forward = slots.filter((sl) => {
    let pairs = 0, mirrored = 0;
    for (const oid of nodes) {
      const y = childList(state, oid, [sl], nodes)[0];
      if (y === null) continue;
      pairs++;
      if (slots.some((t) => t !== sl && childList(state, y, [t], nodes)[0] === oid)) mirrored++;
    }
    return !(pairs > 0 && mirrored === pairs && isBackOf(state, nodes, slots, sl));
  });
  return forward.length ? forward : slots;
}

/** Among two mutually mirrored slots, the back one is the slot whose targets have fewer distinct referrers (many children -> one parent). */
function isBackOf(state: State, nodes: Set<number>, slots: string[], sl: string): boolean {
  const fanIn = (slot: string) => {
    const targets = new Map<number, number>();
    for (const oid of nodes) { const y = childList(state, oid, [slot], nodes)[0]; if (y !== null) targets.set(y, (targets.get(y) ?? 0) + 1); }
    return targets.size ? Math.max(...targets.values()) : 0;
  };
  const mine = fanIn(sl);
  const other = Math.max(0, ...slots.filter((t) => t !== sl).map(fanIn));
  // child.parent: several children share one parent -> fan-in > 1. A list's prev/next pair has fan-in 1 on both
  // sides: keep the slot that appears first in attribute order as forward.
  return mine > other || (mine === other && slots.indexOf(sl) > 0);
}

function childList(state: State, oid: number, slots: string[], nodes: Set<number>): (number | null)[] {
  const o = state.objects.get(oid);
  return slots.map((s) => {
    const v = o?.entries.find(([k]) => k.t === "str" && k.v === s)?.[1];
    const r = refOid(v);
    return r !== undefined && nodes.has(r) ? r : null;
  });
}

/** Roots: nodes no other node points to; prefer the ones the program can still reach. */
function roots(state: State, nodes: Set<number>, slots: string[]): number[] {
  const pointed = new Set<number>();
  for (const n of nodes) for (const c of childList(state, n, slots, nodes)) if (c !== null) pointed.add(c);
  const rs = [...nodes].filter((n) => !pointed.has(n) && state.objects.has(n));
  const reach = new Set<number>();
  for (const f of state.frames) for (const v of Object.values(f.locals)) {
    const r = refOid(v);
    if (r === undefined) continue;
    reach.add(r);
    const o = state.objects.get(r);
    if (o && o.kind === "object") for (const [, ev] of o.entries) { const q = refOid(ev); if (q !== undefined) reach.add(q); }
  }
  const live = rs.filter((r) => reach.has(r));
  return (live.length ? live : rs).sort((a, b) => a - b);
}

function layoutList(state: State, nodes: Set<number>, slots: string[], hl: Map<number, Map<string, Hl>>, link?: [number, number]): PanelView {
  // follow the slot that yields the longest chain (a doubly linked list has two)
  const rs = roots(state, nodes, slots.slice(0, 1));
  let best: number[] = [];
  let bestSlot = 0;
  for (let s = 0; s < Math.max(1, slots.length); s++) {
    for (const r of roots(state, nodes, [slots[s]])) {
      const chain: number[] = [];
      const seen = new Set<number>();
      let cur: number | null = r;
      while (cur !== null && !seen.has(cur) && chain.length < CAP_NODES) {
        chain.push(cur); seen.add(cur);
        cur = childList(state, cur, [slots[s]], nodes)[0];
      }
      if (chain.length > best.length) { best = chain; bestSlot = s; }
    }
  }
  if (!best.length && rs.length) best = [rs[0]];
  const nodesV: NodeView[] = best.map((id, q) => ({ id, label: nodeLabel(state, state.objects.get(id)!), x: q, y: 0, hl: hl.get(id)?.get("*") ?? firstHl(hl.get(id)) }));
  const edges: EdgeView[] = [];
  for (let q = 0; q + 1 < best.length; q++) {
    const e: EdgeView = { from: best[q], to: best[q + 1], slot: bestSlot };
    if (link && link[0] === best[q] && link[1] === best[q + 1]) e.hl = "link";
    edges.push(e);
  }
  const live = [...nodes].filter((n) => state.objects.has(n)).length;
  return { oid: Math.min(...nodes), kind: "linked_list", title: "", nodes: nodesV, edges, hidden: Math.max(0, live - best.length) || undefined };
}

function layoutTree(state: State, nodes: Set<number>, slots: string[], hl: Map<number, Map<string, Hl>>, link?: [number, number]): PanelView {
  const rs = roots(state, nodes, slots);
  const pos = new Map<number, { x: number; y: number }>();
  const edges: EdgeView[] = [];
  let next = 0;
  const binary = slots.length === 2;
  const seen = new Set<number>();
  const place = (n: number, d: number): number => {
    if (seen.has(n) || seen.size >= CAP_NODES) return next;
    seen.add(n);
    const kids = childList(state, n, slots, nodes);
    const xs: number[] = [];
    if (binary) {
      // slot order = attribute order: first child slot to the left, second to the right
      if (kids[0] !== null) { xs.push(place(kids[0], d + 1)); edges.push({ from: n, to: kids[0], slot: 0 }); }
      const me = next++;
      pos.set(n, { x: me, y: d });
      if (kids[1] !== null) { xs.push(place(kids[1], d + 1)); edges.push({ from: n, to: kids[1], slot: 1 }); }
      return me;
    }
    kids.forEach((k, s) => { if (k !== null) { xs.push(place(k, d + 1)); edges.push({ from: n, to: k, slot: s }); } });
    const me = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : next++;
    pos.set(n, { x: me, y: d });
    return me;
  };
  for (const r of rs) place(r, 0);
  const nodesV: NodeView[] = [...pos].map(([id, p]) => ({ id, label: nodeLabel(state, state.objects.get(id)!), x: p.x, y: p.y, hl: hl.get(id)?.get("*") ?? firstHl(hl.get(id)) }));
  for (const e of edges) if (link && link[0] === e.from && link[1] === e.to) e.hl = "link";
  const live = [...nodes].filter((n) => state.objects.has(n)).length;
  return { oid: Math.min(...nodes), kind: "tree", title: "", nodes: nodesV, edges, hidden: Math.max(0, live - nodesV.length) || undefined };
}
const firstHl = (m?: Map<string, Hl>) => (m && m.size ? [...m.values()][0] : undefined);

// ------------------------------------------------------------------ heap base
function heapOk(vals: (number | null)[], base: 0 | 1): boolean {
  const n = vals.length;
  let min = true, max = true;
  for (let i = base; i < n; i++) {
    const v = vals[i];
    for (const c of base === 0 ? [2 * i + 1, 2 * i + 2] : [2 * i, 2 * i + 1]) {
      if (c >= n) continue;
      const w = vals[c];
      if (v === null || w === null) return false;
      if (w < v) min = false;
      if (w > v) max = false;
    }
  }
  return min || max;
}
function heapKey(state: State, v: Value): number | null {
  const n = numeric(v);
  if (n !== null) return n;
  const r = refOid(v);
  const o = r !== undefined ? state.objects.get(r) : undefined;
  return o && o.kind === "tuple" && o.items.length ? numeric(o.items[0]) : null;
}

// ------------------------------------------------------------------ public: views per op
export interface BuiltStep { op: SemanticOpV1; view: StructView; sentence: string; label: string }

export function buildStructureSteps(stream: IrStream, rec: Recognition, maxSteps = 6000): { steps: BuiltStep[]; panels: Panel[]; omitted: number } {
  const panels = choosePanels(rec);
  const ops = rec.ops
    // compares narrate the decisions that drive the structure even when their operands are locals
    .filter((o) => o.op !== "read" && (touchesPanel(o, panels) || o.op === "compare"))
    .sort((a, b) => Math.max(...a.evidence) - Math.max(...b.evidence));
  const omitted = Math.max(0, ops.length - maxSteps);
  const chosen = ops.slice(0, maxSteps);
  const state = emptyState();
  const events = stream.events;
  let ei = 0;
  const heapVotes = new Map<number, [number, number]>();
  const slotsCache = new Map<number, string[]>();
  const steps: BuiltStep[] = [];
  const before = emptyState();
  let bi = 0;
  for (const o of chosen) {
    const upto = Math.max(...o.evidence);
    const first = Math.min(...o.evidence);
    while (bi < events.length && events[bi].seq < first) apply(before, events[bi++]);
    while (ei < events.length && events[ei].seq <= upto) apply(state, events[ei++]);
    const hl = highlights(o);
    const link = (o.op === "link" || o.op === "unlink") && o.targets.length >= 2 ? [o.targets[0].oid, o.targets[1].oid] as [number, number] : undefined;
    const view: StructView = { panels: [] };
    for (const p of panels) {
      if (p.kind === "linked_list" || p.kind === "tree") {
        const nodes = new Set(p.oids.filter((x) => state.objects.has(x)));
        if (!nodes.size) continue;
        const key = Math.min(...p.oids);
        const slots = nodeSlots(state, nodes);
        if (slots.length >= (slotsCache.get(key)?.length ?? 0)) slotsCache.set(key, slots);
        const pv = p.kind === "linked_list" ? layoutList(state, nodes, slotsCache.get(key)!, hl, link) : layoutTree(state, nodes, slotsCache.get(key)!, hl, link);
        pv.oid = key;
        pv.title = p.kind === "tree" ? "Tree" : "Linked list";
        view.panels.push(pv);
        continue;
      }
      const oid = p.oids[0];
      const ob = state.objects.get(oid);
      if (!ob) continue;
      const h = hl.get(oid);
      if (p.kind === "matrix") {
        const rows = ob.items.slice(0, CAP_GRID).map((r, ri) => {
          const ro = state.objects.get(refOid(r) ?? -1);
          const rh = hl.get(refOid(r) ?? -1);
          return (ro?.items ?? []).slice(0, CAP_GRID).map((v, ci) => ({ key: `${ri},${ci}`, label: short(state, v), hl: rh?.get(String(ci)) ?? h?.get(`${ri},${ci}`) }));
        });
        view.panels.push({ oid, kind: "matrix", title: "Table", grid: rows, hidden: Math.max(0, ob.items.length - CAP_GRID) || undefined });
        continue;
      }
      const cells = ob.items.slice(0, CAP_CELLS).map((v, q) => ({ key: String(q), label: short(state, v), hl: h?.get(String(q)) ?? (h?.has("*") && q === ob.items.length - 1 ? h.get("*") : undefined) }));
      const pv: PanelView = { oid, kind: p.kind, title: { array: "List", stack: "Stack", queue: "Queue", heap: "Heap" }[p.kind] ?? "List", cells, hidden: Math.max(0, ob.items.length - CAP_CELLS) || undefined };
      if (p.kind === "heap") {
        const vals = ob.items.map((v) => heapKey(state, v));
        const votes = heapVotes.get(oid) ?? [0, 0];
        if (vals.length >= 3) { if (heapOk(vals, 0)) votes[0]++; if (heapOk(vals, 1)) votes[1]++; }
        heapVotes.set(oid, votes);
      }
      view.panels.push(pv);
    }
    const { sentence, label } = describe(o, state, before);
    steps.push({ op: o, view, sentence, label });
  }
  // the heap's root slot is a property of the whole run: decide once, from every replayed state
  for (const s of steps) for (const pv of s.view.panels) if (pv.kind === "heap") {
    const [b0, b1] = heapVotes.get(pv.oid) ?? [0, 0];
    pv.base = b1 > b0 ? 1 : 0;
  }
  return { steps, panels, omitted };
}

function touchesPanel(o: SemanticOpV1, panels: Panel[]): boolean {
  return panels.some((p) => touches(o, p.oids));
}

// ------------------------------------------------------------------ narration
const LABEL: Record<string, string> = {
  swap: "Swap", compare: "Compare", write: "Write", push: "Push", pop: "Pop", enqueue: "Enqueue", dequeue: "Dequeue",
  insert: "Insert", delete: "Delete", link: "Link", unlink: "Unlink", visit: "Visit", relax: "Relax", cell_update: "Fill cell",
};

function describe(o: SemanticOpV1, s: State, before: State): { sentence: string; label: string } {
  const label = LABEL[o.op] ?? o.op;
  const t0: OpTarget | undefined = o.targets[0];
  const t1: OpTarget | undefined = o.targets[1];
  const obj = t0 ? s.objects.get(t0.oid) : undefined;
  const k0 = t0?.path?.[0];
  const idx = typeof k0 === "number" ? k0 : undefined;
  const at = (st: State, oid: number, q: number | undefined) => (q === undefined ? undefined : st.objects.get(oid)?.items[q]);
  switch (o.op) {
    case "swap": {
      const i = idx, j = typeof t1?.path?.[0] === "number" ? (t1.path[0] as number) : undefined;
      if (t0 && i !== undefined && j !== undefined) return { label, sentence: `Swap positions ${i} and ${j} (${short(s, at(s, t0.oid, j))} ↔ ${short(s, at(s, t0.oid, i))})` };
      return { label, sentence: "Swap two values" };
    }
    case "compare": {
      const m = /agrees with (.*) evaluated/.exec(o.why);
      return { label, sentence: m ? `Compare ${m[1]}` : "Compare two values" };
    }
    case "push": case "enqueue": case "insert": {
      const n = obj?.items.length ?? 0;
      const v = idx !== undefined ? at(s, t0!.oid, idx) : obj?.kind === "list" ? obj.items[n - 1] : undefined;
      const where = o.op === "push" ? "onto the top" : o.op === "enqueue" ? "at the back" : idx !== undefined ? `at position ${idx}` : "";
      return { label, sentence: `${label} ${v ? short(s, v) : "a value"}${where ? " " + where : ""}` };
    }
    case "pop": case "dequeue": case "delete": {
      const prev = t0 ? before.objects.get(t0.oid) : undefined;
      const v = idx !== undefined ? prev?.items[idx] : o.op === "pop" ? prev?.items[prev.items.length - 1] : o.op === "dequeue" ? prev?.items[0] : undefined;
      const where = o.op === "pop" ? " from the top" : o.op === "dequeue" ? " from the front" : "";
      return { label, sentence: `${label} ${v ? short(before, v) : "a value"}${where}` };
    }
    case "cell_update": {
      const r = t0?.path?.[0], c = t0?.path?.[1];
      if (t0 && typeof r === "number" && typeof c === "number") {
        const row = s.objects.get(refOid(s.objects.get(t0.oid)?.items[r]) ?? -1);
        return { label, sentence: `Fill cell [${r}][${c}] with ${short(s, row?.items[c])}` };
      }
      return { label, sentence: "Fill a table cell" };
    }
    case "write": case "relax": {
      const v = idx !== undefined ? at(s, t0!.oid, idx) : undefined;
      const verb = o.op === "relax" ? "Lower" : "Set";
      return { label, sentence: idx !== undefined ? `${verb} slot ${idx} to ${short(s, v)}` : `${verb} a value` };
    }
    case "link": case "unlink": {
      const a = t0 ? s.objects.get(t0.oid) : undefined;
      const b = t1 ? s.objects.get(t1.oid) : undefined;
      const an = a ? nodeLabel(s, a) : "a node";
      const bn = b ? nodeLabel(s, b) : "another node";
      return { label, sentence: o.op === "link" ? `Link node ${an} → node ${bn}` : `Unlink node ${an} from node ${bn}` };
    }
    default:
      return { label, sentence: label };
  }
}
