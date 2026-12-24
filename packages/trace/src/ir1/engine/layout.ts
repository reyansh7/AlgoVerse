/**
 * Deterministic layouts (M5, ADR-0006 decision 5): same state + same ids ->
 * same coordinates. No randomness, no physics, no names (variable names are
 * only captions). Each layout draws one panel into a box.
 */
import { undirectedId } from "./graphModel";
import { display, numeric, valueKey, type ObjState, type State } from "../replay";
import type { Value } from "../types";
import { isActiveRole, type Mark, type Role } from "./marks";
import type { IndexTree } from "../index-tree";

export type PanelKind = "array" | "stack" | "queue" | "heap" | "matrix" | "linked_list" | "tree" | "graph" | "callstack" | "calltree" | "string" | "set" | "map";
export interface Box { x: number; y: number; w: number; h: number }
export interface Ctx {
  state: State;
  /** element ids per tracked list oid (follow swaps/pushes/pops) */
  ids: Map<number, string[]>;
  /** role per highlight key */
  hl: Map<string, Role>;
  panel: string;
}

export const CAP_CELLS = 64, CAP_BARS = 2000, CAP_GRID = 24, CAP_NODES = 64, CAP_FRAMES = 12;

// ------------------------------------------------------------------ value text
/** An int as a number; a big one recorded as text may lose precision, which is enough for a position. */
export const intValue = (v: { v: number } | { s: string }): number => ("v" in v ? v.v : Number(v.s));
export const refOid = (v: Value | undefined): number | undefined => (v && v.t === "ref" ? v.oid : undefined);
export function short(state: State, v: Value | undefined, max = 10, seen?: Set<number>): string {
  if (!v) return "?";
  // Only Python spells these this way.
  if (!state.wraps && v.t === "bool") return v.v ? "true" : "false";
  if (!state.wraps && v.t === "none") return "null";
  if (v.t === "ref") {
    const o = state.objects.get(v.oid);
    if (!o) return "…";
    const visiting = seen ?? new Set<number>();
    if (visiting.size >= 5 || o.trunc) return "…";
    if (visiting.has(v.oid)) return o.kind === "dict" ? "{…}" : "[…]";
    visiting.add(v.oid);
    let text: string | undefined;
    if (o.kind === "tuple" && o.items.length <= 3) text = `(${o.items.map((x) => short(state, x, 6, visiting)).join(", ")})`;
    else if (o.kind === "list" && o.items.length <= 4) text = `[${o.items.map((x) => short(state, x, max >= 48 ? 24 : 6, visiting)).join(", ")}]`;
    else if (o.kind === "dict" && o.entries.length === 1) {
      const [k, val] = o.entries[0];
      text = `{${short(state, k, 6, visiting)}: ${short(state, val, 8, visiting)}}`;
    }
    visiting.delete(v.oid);
    if (o.kind === "tuple" && text !== undefined) return text;
    if (text !== undefined && text.length <= Math.max(max, 12)) return text;
    if (o.kind === "object") return nodeLabel(state, o);
    return o.kind === "dict" ? "{…}" : o.kind === "set" ? "{…}" : "[…]";
  }
  if (v.t === "int" || v.t === "float") {
    const n = numeric(v);
    if (v.t === "int" && n !== null && Math.abs(n) >= 1e6) {
      // An exact integer is not rounded: its digits if they fit, else the limit it equals.
      const digits = String(n);
      if (digits.length <= max) return digits;
      const limit = n === 2147483647 ? "INT_MAX" : n === -2147483648 ? "INT_MIN" : undefined;
      if (limit && limit.length <= Math.max(max, 8)) return limit;
    }
    if (n !== null && Math.abs(n) >= 1e6) {
      const exp = n.toExponential(2).replace("e+", "e");
      if (exp.length <= Math.max(max, 8)) return exp;
    }
  }
  const s = display(v);
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
/** The exact value, when the cell's label shows a shortened form of it. */
export function exactTip(_state: State, v: Value | undefined, label: string | undefined): string | undefined {
  // A long word is cut in its cell; a number can be spelled as a limit. A flag or a null says all it has.
  if (v?.t === "str") return label !== undefined && v.v.trim() !== "" && label !== v.v && v.v.length <= 80 ? v.v : undefined;
  if (!v || (v.t !== "int" && v.t !== "float")) return undefined;
  const full = display(v);
  return label !== undefined && full !== label && full.length <= 80 ? full : undefined;
}
/** What a container's cell says. The cell is already a value's place, so a string
 *  needs no quotes unless it would otherwise look empty. */
export function cellText(state: State, v: Value | undefined, max: number): string {
  // A cell too narrow for "false" says T or F rather than half a word.
  if (v?.t === "bool" && max < 5) return v.v ? "T" : "F";
  if (v?.t !== "str" || !v.v.trim()) return short(state, v, max);
  const text = v.v.replace(/\s+/g, " ") + (v.trunc ? "…" : "");
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}
/** A node's caption: its first scalar field, in attribute order. */
export function nodeLabel(state: State, o: ObjState): string {
  const several = state.plain?.get(o.oid);
  if (several === undefined) return scalarLabel(state, o);
  const own = several ? scalarLabel(state, o) : o.type.name;
  return own === o.type.name ? own : `${o.type.name} ${own}`;
}
/** A key or value of a map as written there: a node is called one, so `3` and the node keyed 3 differ. */
export function entryText(state: State, v: Value, max: number): string {
  const o = v.t === "ref" ? state.objects.get(v.oid) : undefined;
  const text = cellText(state, v, max);
  return o?.kind === "object" && state.plain && !state.plain.has(o.oid) && text !== o.type.name ? `node ${text}` : text;
}
function scalarLabel(state: State, o: ObjState): string {
  // A flag says little about which node this is, so it never names one.
  for (const [, v] of o.entries) if (v.t !== "ref" && v.t !== "none" && v.t !== "bool") return short(state, v);
  for (const [, v] of o.entries) if (v.t === "ref" && state.objects.get(v.oid)?.kind === "tuple") return short(state, v);
  return o.type.name;
}

/** What a drawn node says: nodeLabel, except that a node whose only scalar is an empty string is left blank
 *  rather than captioned with the two quote marks of its empty text (a trie's `word`). */
export function nodeCaption(state: State, o: ObjState): string {
  const scalars = o.entries.filter(([, v]) => v.t !== "ref" && v.t !== "none" && v.t !== "bool");
  if (scalars.length && scalars.every(([, v]) => v.t === "str" && !v.v.trim())) return "";
  return nodeLabel(state, o);
}

/** ids for a list's current items: tracked ids reconciled with the replayed length (pure). */
export function itemIds(ctx: Ctx, oid: number, n: number): string[] {
  const got = (ctx.ids.get(oid) ?? []).slice(0, n);
  for (let k = got.length; k < n; k++) got.push(`${oid}:s${k}`);
  return got;
}

const roleOf = (ctx: Ctx, key: string, fallback: Role = "idle"): Role => ctx.hl.get(key) ?? fallback;

/** A bracket between two cells: both operands, the connection, and the verdict. */
function comparisonBracket(panel: string, a: Mark, b: Mark, role: Role, id: string, ceiling: number): Mark[] {
  const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2;
  const lift = Math.min(28, Math.max(14, Math.abs(x2 - x1) * 0.22));
  const y2 = Math.max(ceiling, Math.min(a.y, b.y) - 8 - lift);
  const out: Mark[] = [];
  if (Math.abs(x1 - x2) < 1) {
    out.push({ id: `${id}:u`, kind: "edge", panel, x: x1 - 12, y: y2, x2: x1 + 12, y2, w: 0, h: 0, role });
    out.push({ id: `${id}:s`, kind: "edge", panel, x: x1, y: a.y, x2: x1, y2, w: 0, h: 0, role });
  } else {
    out.push({ id: `${id}:l`, kind: "edge", panel, x: x1, y: a.y, x2: x1, y2, w: 0, h: 0, role });
    out.push({ id: `${id}:r`, kind: "edge", panel, x: x2, y: b.y, x2: x2, y2, w: 0, h: 0, role });
    out.push({ id: `${id}:t`, kind: "edge", panel, x: Math.min(x1, x2), y: y2, x2: Math.max(x1, x2), y2, w: 0, h: 0, role });
  }
  const glyph = role === "match" ? "✓" : role === "differ" ? "✗" : "?";
  out.push({ id: `${id}:v`, kind: "text", panel, x: (x1 + x2) / 2, y: y2 - 11, w: 0, h: 0, label: glyph, role: role === "differ" ? "differ" : "current", fs: 14, anchor: "middle" });
  return out;
}
function linkCompared(ctx: Ctx, cells: Mark[], prefix: string, ceiling: number): Mark[] {
  const out: Mark[] = [];
  for (const [k, role] of ctx.hl) {
    if (!k.startsWith(prefix)) continue;
    const m = /^(\d+)>(\d+)$/.exec(k.slice(prefix.length));
    if (!m) continue;
    const a = cells[Number(m[1])], b = cells[Number(m[2])];
    if (!a || !b) continue;
    out.push(...comparisonBracket(ctx.panel, a, b, role, `link:${k}`, ceiling));
  }
  return out;
}

// ------------------------------------------------------------------ lists
export function layoutRow(ctx: Ctx, oid: number, box: Box, opt: { ends?: [string, string]; count?: number } = {}): Mark[] {
  const ends = opt.ends;
  const o = ctx.state.objects.get(oid);
  // `count` draws only the first slots: the caller says what it left out.
  const all = o?.items ?? [];
  const items = opt.count === undefined ? all : all.slice(0, opt.count);
  const ids = itemIds(ctx, oid, items.length);
  const out: Mark[] = [];
  if (!Math.min(items.length, CAP_CELLS)) {
    out.push({ id: `empty:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0, label: "empty", role: "muted", fs: 13, anchor: "middle" });
    return out;
  }
  // A row is a window on the list: as many cells as stay readable in this panel, around the first one
  // that is active, with the count of what is out of view at either end. Never cells over a neighbour.
  const upTo = Math.min(items.length, CAP_CELLS);
  // The narrowest cell that still shows its value: about eight pixels a character of the longest label.
  // One pass, and one spelling per distinct integer: a scrub redraws a long list at every step.
  let widest = 1;
  const intWidth = new Map<number, number>();
  for (let k = 0; k < upTo; k++) {
    const v = items[k];
    const small = v.t === "int" && "v" in v ? v.v : undefined; // an integer too large for a number carries its digits instead
    let len: number | undefined = small === undefined ? undefined : intWidth.get(small);
    if (len === undefined) {
      len = cellText(ctx.state, v, 5).length;
      if (small !== undefined) intWidth.set(small, len);
    }
    if (len > widest) widest = len;
  }
  const MIN_CELL = Math.max(14, Math.min(48, widest * 8 + 6));
  const gapFor = (count: number) => (count > 24 ? 4 : 10);
  const room = box.w - 28 - 2 * 34; // the two "+k" markers
  // The gap depends on how many cells are drawn, and how many fit depends on the gap: a row that only fits
  // 24 or fewer cells is drawn with the wider gap, so the room is counted with that one.
  let capacity = Math.floor((room + gapFor(upTo)) / (MIN_CELL + gapFor(upTo)));
  if (capacity <= 24) capacity = Math.floor((room + gapFor(24)) / (MIN_CELL + gapFor(24)));
  capacity = Math.max(1, capacity); // a narrow panel shows fewer and counts the rest; it never draws past its edge
  const n = Math.min(upTo, capacity);
  let start = 0;
  if (n < upTo) {
    let focus = 0;
    // The first active cell: the highlight map is small, the list may not be.
    const prefix = `o:${oid}:`;
    focus = upTo;
    for (const [key, role] of ctx.hl) {
      if (!isActiveRole(role) || !key.startsWith(prefix)) continue;
      const k = Number(key.slice(prefix.length));
      if (Number.isInteger(k) && k >= 0 && k < focus) focus = k;
    }
    if (focus === upTo) focus = 0;
    start = Math.max(0, Math.min(upTo - n, focus - Math.floor(n / 2)));
  }
  const gap = gapFor(n);
  const fit = (box.w - 28 - (n < upTo || items.length > upTo ? 2 * 34 : 0) - gap * Math.max(0, n - 1)) / Math.max(1, n);
  const nested = items.slice(start, start + n).some((v) => v.t === "ref" && ctx.state.objects.get(v.oid)?.kind === "list");
  const w = Math.min(nested ? 196 : 86, Math.max(MIN_CELL, fit));
  const h = Math.min(72, Math.max(32, Math.min(box.h - 36, w * 0.9)));
  const total = n * w + (n - 1) * gap;
  const x0 = box.x + (box.w - total) / 2;
  const y = box.y + (box.h - h) / 2 - 8;
  const fs = Math.max(10, Math.min(22, Math.min(w * 0.36, h * 0.42)));
  for (let q = 0; q < n; q++) {
    const k = start + q;
    out.push({ id: ids[k], kind: "rect", panel: ctx.panel, x: x0 + q * (w + gap), y, w, h, label: cellText(ctx.state, items[k], w > 40 ? 10 : 5), tip: exactTip(ctx.state, items[k], cellText(ctx.state, items[k], w > 40 ? 10 : 5)), role: roleOf(ctx, `o:${oid}:${k}`), fs });
    if (w >= 18) out.push({ id: `ix:${oid}:${k}`, kind: "text", panel: ctx.panel, x: x0 + q * (w + gap) + w / 2, y: y + h + 16, w: 0, h: 0, label: String(k), role: "index", fs: 11, anchor: "middle" });
  }
  if (start > 0) out.push({ id: `before:${oid}`, kind: "text", panel: ctx.panel, x: x0 - 8, y: y + h / 2, w: 0, h: 0, label: `+${start}`, role: "muted", fs: 12, anchor: "end" });
  if (items.length > start + n) out.push({ id: `more:${oid}`, kind: "text", panel: ctx.panel, x: x0 + total + 10, y: y + h / 2, w: 0, h: 0, label: `+${items.length - start - n}`, role: "muted", fs: 12, anchor: "start" });
  if (ends) {
    out.push({ id: `end0:${oid}`, kind: "text", panel: ctx.panel, x: x0 - (start > 0 ? 40 : 12), y: y + h / 2, w: 0, h: 0, label: ends[0], role: "muted", fs: 12, anchor: "end" });
    out.push({ id: `end1:${oid}`, kind: "text", panel: ctx.panel, x: x0 + total + (items.length > start + n ? 40 : 12), y: y + h / 2, w: 0, h: 0, label: ends[1], role: "muted", fs: 12, anchor: "start" });
  }
  out.push(...linkCompared(ctx, out.filter((m) => m.kind === "rect"), `arc:${oid}:`, box.y + 8));
  return out;
}

/** Where the lowest bar of a list ends, whatever it holds at this step. */
export const barBottom = (box: Box, lowest: number): number => box.y + box.h - 18 - (lowest < 0 ? 16 : 0);

/** Numeric lists too long for cells: bars from a zero line, scaled by the run-wide lowest and highest
 * value (stable under seek). A negative value hangs below the line. */
export function layoutBars(ctx: Ctx, oid: number, box: Box, lowest: number, highest: number): Mark[] {
  const o = ctx.state.objects.get(oid);
  const items = (o?.items ?? []).slice(0, CAP_BARS);
  const ids = itemIds(ctx, oid, items.length);
  const n = Math.max(1, items.length);
  const slot = box.w / n;
  const bw = Math.max(1, slot * 0.72);
  const low = Math.min(0, lowest), high = Math.max(0, highest);
  const below = low < 0 ? 16 : 0; // room for the labels of hanging bars
  const usable = box.h - 40 - below;
  const scale = usable / (high - low || 1);
  const zero = barBottom(box, low) + low * scale;
  const fs = Math.max(9, Math.min(16, slot * 0.34));
  const bars = items.map((v, k) => {
    const val = numeric(v) ?? 0;
    const bh = Math.max(3, Math.abs(val) * scale);
    const label = slot >= 22 ? cellText(ctx.state, v, 5) : undefined;
    return { id: ids[k], kind: "bar", panel: ctx.panel, x: box.x + k * slot + (slot - bw) / 2, y: val < 0 ? zero : zero - bh, w: bw, h: bh, label, ...(val < 0 ? { labelY: zero + bh + fs + 3 } : {}), tip: exactTip(ctx.state, v, label), role: roleOf(ctx, `o:${oid}:${k}`), fs } as Mark;
  });
  const line: Mark[] = low < 0 ? [{ id: `zero:${oid}`, kind: "edge", panel: ctx.panel, x: box.x, y: zero, x2: box.x + box.w, y2: zero, w: 0, h: 0, role: "muted" }] : [];
  return [...line, ...bars, ...linkCompared(ctx, bars, `arc:${oid}:`, box.y + 8)];
}

export function layoutStack(ctx: Ctx, oid: number, box: Box, topIsFirst = false): Mark[] {
  const o = ctx.state.objects.get(oid);
  // Drawn bottom to top; a stack kept at the front of a deque is stored the other way round.
  const stored = o?.items ?? [];
  const items = topIsFirst ? [...stored].reverse() : stored;
  const slot = (k: number) => (topIsFirst ? stored.length - 1 - k : k);
  const show = Math.min(items.length, 14);
  const ids = itemIds(ctx, oid, items.length);
  const w = Math.min(170, box.w * 0.5);
  const h = Math.max(18, Math.min(40, (box.h - 16) / Math.max(1, show) - 6));
  const x = box.x + (box.w - w) / 2;
  const bottom = box.y + box.h - 6;
  const out: Mark[] = [
    { id: `well:${oid}:l`, kind: "edge", panel: ctx.panel, x: x - 12, y: box.y + 4, x2: x - 12, y2: bottom + 4, w: 0, h: 0, role: "muted" },
    { id: `well:${oid}:b`, kind: "edge", panel: ctx.panel, x: x - 12, y: bottom + 4, x2: x + w + 12, y2: bottom + 4, w: 0, h: 0, role: "muted" },
    { id: `well:${oid}:r`, kind: "edge", panel: ctx.panel, x: x + w + 12, y: box.y + 4, x2: x + w + 12, y2: bottom + 4, w: 0, h: 0, role: "muted" },
  ];
  // the top `show` items; deeper ones are summarised (never silently dropped)
  const first = items.length - show;
  for (let k = first; k < items.length; k++) {
    const q = k - first;
    out.push({ id: ids[slot(k)], kind: "rect", panel: ctx.panel, x, y: bottom - (q + 1) * (h + 6), w, h, label: cellText(ctx.state, items[k], 14), tip: exactTip(ctx.state, items[k], cellText(ctx.state, items[k], 14)), role: roleOf(ctx, `o:${oid}:${slot(k)}`), fs: Math.max(11, Math.min(18, h * 0.45)) });
  }
  if (first > 0) out.push({ id: `deeper:${oid}`, kind: "text", panel: ctx.panel, x: x + w + 24, y: bottom - 10, w: 0, h: 0, label: `+${first} below`, role: "muted", fs: 12, anchor: "start" });
  if (items.length) out.push({ id: `top:${oid}`, kind: "text", panel: ctx.panel, x: x + w + 24, y: bottom - show * (h + 6) + h / 2, w: 0, h: 0, label: "top", role: "muted", fs: 12, anchor: "start" });
  else out.push({ id: `empty:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: bottom - 16, w: 0, h: 0, label: "empty", role: "muted", fs: 13, anchor: "middle" });
  return out;
}

// ------------------------------------------------------------------ heap
export function heapKey(state: State, v: Value): number | null {
  const n = numeric(v);
  if (n !== null) return n;
  const o = state.objects.get(refOid(v) ?? -1);
  return o && o.kind === "tuple" && o.items.length ? numeric(o.items[0]) : null;
}
export function heapOk(vals: (number | null)[], base: 0 | 1): boolean {
  let min = true, max = true;
  for (let i = base; i < vals.length; i++) {
    for (const c of base === 0 ? [2 * i + 1, 2 * i + 2] : [2 * i, 2 * i + 1]) {
      if (c >= vals.length) continue;
      const v = vals[i], w = vals[c];
      if (v === null || w === null) return false;
      if (w < v) min = false;
      if (w > v) max = false;
    }
  }
  return min || max;
}

export function layoutHeap(ctx: Ctx, oid: number, box: Box, base: 0 | 1): Mark[] {
  const o = ctx.state.objects.get(oid);
  const all = o?.items ?? [];
  const ids = itemIds(ctx, oid, all.length);
  // The tree is as deep as its widest level can hold readable nodes; the rest of the heap is in the list under it.
  const levels = Math.max(2, Math.min(6, Math.floor(Math.log2(Math.max(1, box.w / 26))) + 1));
  const items = all.slice(base, base + Math.min(63, 2 ** levels - 1));
  const deeper = Math.max(0, all.length - base - items.length);
  const out: Mark[] = [];
  if (!items.length) {
    out.push({ id: `empty:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + 24, w: 0, h: 0, label: "empty", role: "muted", fs: 13, anchor: "middle" });
    return out;
  }
  const depth = Math.floor(Math.log2(items.length)) + 1;
  const rowH = Math.min(72, (box.h - 86) / depth);
  const r = Math.max(12, Math.min(24, rowH * 0.36, box.w / Math.pow(2, depth - 1) / 2.6));
  const pos = items.map((_, k) => {
    const d = Math.floor(Math.log2(k + 1));
    const at = k + 1 - Math.pow(2, d);
    return { x: box.x + ((at + 0.5) / Math.pow(2, d)) * box.w, y: box.y + r + 2 + d * rowH };
  });
  for (let k = 1; k < items.length; k++) {
    const p = pos[Math.floor((k - 1) / 2)];
    out.push({ id: `he:${oid}:${k}`, kind: "edge", panel: ctx.panel, x: p.x, y: p.y, x2: pos[k].x, y2: pos[k].y, w: 0, h: 0, role: "muted" });
  }
  items.forEach((v, k) => {
    out.push({ id: ids[k + base], kind: "circle", panel: ctx.panel, x: pos[k].x - r, y: pos[k].y - r, w: 2 * r, h: 2 * r, label: cellText(ctx.state, v, 6), tip: exactTip(ctx.state, v, cellText(ctx.state, v, 6)), role: roleOf(ctx, `o:${oid}:${k + base}`), fs: Math.max(10, Math.min(18, r * 0.8)) });
  });
  if (deeper) out.push({ id: `deeper:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w - 6, y: box.y + box.h - 4, w: 0, h: 0, label: `+${deeper} deeper, in the list`, role: "muted", fs: 11, anchor: "end" });
  // the backing list sits right under the tree: the heap IS this list
  const rowY = Math.min(box.y + box.h - 56, box.y + 2 * r + (depth - 1) * rowH + 24);
  const row = layoutRow({ ...ctx, ids: new Map([[oid, ids.map((id) => `${id}#row`)]]) }, oid, { x: box.x, y: rowY, w: box.w, h: 60 }, {});
  return out.concat(row);
}

/**
 * A list whose entries are positions in itself, drawn as the forest those links make:
 * entry i names the node i points to, and a node that names itself (or nothing) is a root.
 * The list stays under the forest, as it does under a heap.
 */
export function layoutForest(ctx: Ctx, oid: number, box: Box): Mark[] {
  const o = ctx.state.objects.get(oid);
  const all = o?.items ?? [];
  const n = Math.min(all.length, CAP_NODES);
  const ids = itemIds(ctx, oid, all.length);
  const up = all.slice(0, n).map((v, i) => {
    const p = v.t === "int" ? intValue(v) : NaN;
    return Number.isInteger(p) && p >= 0 && p < n && p !== i ? p : -1;
  });
  const kids: number[][] = Array.from({ length: n }, () => []);
  up.forEach((p, i) => { if (p >= 0) kids[p].push(i); });
  const pos = new Map<number, { slot: number; depth: number }>();
  let slots = 0, deepest = 0;
  const place = (root: number) => {
    // A cycle is cut where it closes. Depth is at most CAP_NODES, so recursion is safe.
    const seen = new Set<number>();
    const visit = (node: number, depth: number): number => {
      if (seen.has(node)) return slots;
      seen.add(node);
      deepest = Math.max(deepest, depth);
      const below = kids[node].filter((k) => !seen.has(k)).map((k) => visit(k, depth + 1));
      const slot = below.length ? below.reduce((a, b) => a + b, 0) / below.length : slots++;
      pos.set(node, { slot, depth });
      return slot;
    };
    visit(root, 0);
  };
  for (let i = 0; i < n; i++) if (up[i] < 0) place(i);
  for (let i = 0; i < n; i++) if (!pos.has(i)) place(i); // a cycle with no root of its own
  // Between the lowest nodes and the list: room for a pointer's name.
  const under = 44;
  const rowH = Math.max(18, Math.min(64, (box.h - 66 - under) / (deepest + 1)));
  // Nodes shrink with the width they get, so a list of 64 roots does not overlap.
  const r = Math.max(4, Math.min(20, rowH * 0.36, box.w / Math.max(1, slots) / 2.4));
  const at = (i: number) => {
    const p = pos.get(i)!;
    return { x: box.x + ((p.slot + 0.5) / Math.max(1, slots)) * box.w, y: box.y + r + 2 + p.depth * rowH };
  };
  const out: Mark[] = [];
  for (let i = 0; i < n; i++) {
    if (up[i] < 0 || !pos.has(i) || !pos.has(up[i])) continue;
    const a = at(up[i]), b = at(i);
    out.push({ id: `fe:${oid}:${i}`, kind: "edge", panel: ctx.panel, x: a.x, y: a.y, x2: b.x, y2: b.y, w: 0, h: 0, role: "muted" });
  }
  for (let i = 0; i < n; i++) {
    const p = at(i);
    out.push({ id: ids[i], kind: "circle", panel: ctx.panel, x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r, label: String(i), role: roleOf(ctx, `o:${oid}:${i}`), fs: Math.max(10, Math.min(18, r * 0.8)) });
  }
  const rowY = Math.min(box.y + box.h - 56, box.y + 2 * r + deepest * rowH + under);
  return out.concat(layoutRow({ ...ctx, ids: new Map([[oid, ids.map((id) => `${id}#row`)]]) }, oid, { x: box.x, y: rowY, w: box.w, h: 60 }, {}));
}

/** What a slot holds before anything is put in it. */
export const emptySlot = (v: Value): boolean => v.t === "none" || (v.t === "bool" && !v.v) || numeric(v) === 0;

/**
 * A tree the run kept in a list: each node is a slot of the list, holding that slot's value, and a link
 * appears once the run has computed the parent from its children. Under a node is its span, where the
 * recursion stated one, or else its slot number. The list stays underneath.
 */
export function layoutIndexTree(ctx: Ctx, oid: number, box: Box, tree: IndexTree, seq: number, changed = -1): Mark[] {
  const o = ctx.state.objects.get(oid);
  const all = o?.items ?? [];
  const ids = itemIds(ctx, oid, all.length);
  const up = new Map<number, number>();
  for (const [k, pair] of tree.children) for (const c of pair) up.set(c, k);
  const roots = [...tree.children.keys()].filter((k) => !up.has(k)).sort((a, b) => a - b);
  // Slots the tree reaches that this list still has.
  const below = (k: number) => (tree.children.get(k) ?? []).filter((c) => c < all.length);
  // The last line of the panel is for what the list and the tree leave out: it is kept free.
  const foot = 16;
  // Between the lowest nodes and the list: their names, and a pointer's (`▲ node`).
  const under = 40;
  const fitWide = Math.max(2, Math.floor(box.w / 34)), fitDeep = Math.max(2, Math.floor((box.h - 82 - under - foot) / 40) + 1);
  const span = (k: number, levels: number): { wide: number; deep: number } => {
    const kids = levels > 1 ? below(k) : [];
    if (!kids.length) return { wide: 1, deep: 1 };
    const each = kids.map((c) => span(c, levels - 1));
    return { wide: each.reduce((a, b) => a + b.wide, 0), deep: 1 + Math.max(...each.map((e) => e.deep)) };
  };
  // Everything, when it fits. Otherwise a window: down from the root towards the slot in use until the
  // part under it is small enough, and no deeper than the panel can show.
  let shown = roots.filter((k) => k < all.length);
  let levels = 64;
  const whole = shown.map((k) => span(k, levels));
  const fits = whole.reduce((a, b) => a + b.wide, 0) <= fitWide && whole.every((s) => s.deep <= fitDeep);
  let from: number | undefined;
  if (!fits) {
    let active: number | undefined;
    for (const [key, role] of ctx.hl) {
      const at = key.startsWith(`o:${oid}:`) ? Number(key.slice(`o:${oid}:`.length)) : NaN;
      if (isActiveRole(role) && (tree.children.has(at) || up.has(at))) { active = at; break; }
    }
    const path: number[] = [];
    for (let k = active; k !== undefined; k = up.get(k)) path.unshift(k);
    let top = path[0] ?? shown[0];
    for (let i = 1; i < path.length; i++) {
      const s = span(top, 64);
      if (s.wide <= fitWide && s.deep <= fitDeep) break;
      top = path[i];
    }
    levels = fitDeep;
    while (levels > 2 && span(top, levels).wide > fitWide) levels--;
    shown = [top];
    from = top;
  }
  const pos = new Map<number, { slot: number; depth: number }>();
  let slots = 0, deepest = 0, cut = 0;
  const place = (k: number, depth: number): number => {
    deepest = Math.max(deepest, depth);
    const kids = depth + 1 < levels ? below(k) : [];
    if (!kids.length) cut += below(k).length;
    const under = kids.map((c) => place(c, depth + 1));
    const slot = under.length ? under.reduce((a, b) => a + b, 0) / under.length : slots++;
    pos.set(k, { slot, depth });
    return slot;
  };
  for (const k of shown) place(k, 0);
  const rowH = Math.max(36, Math.min(72, (box.h - 82 - under - foot) / Math.max(1, deepest)));
  const wide = box.w / Math.max(1, slots);
  const r = Math.max(9, Math.min(20, rowH * 0.3, wide / 2.4));
  const at = (k: number) => {
    const p = pos.get(k)!;
    return { x: box.x + (p.slot + 0.5) * wide, y: box.y + r + 2 + p.depth * rowH };
  };
  const out: Mark[] = [];
  for (const k of pos.keys()) {
    const parent = up.get(k);
    if (parent === undefined || !pos.has(parent) || seq < tree.since.get(parent)!) continue;
    const a = at(parent), b = at(k);
    out.push({ id: `it:${oid}:${k}`, kind: "edge", panel: ctx.panel, x: a.x, y: a.y, x2: b.x, y2: b.y, w: 0, h: 0, role: "muted" });
  }
  // A span is stated once the run has combined that node or its parent.
  const stated = (k: number) => {
    const range = tree.ranges.get(k);
    const when = Math.min(tree.since.get(k) ?? Infinity, tree.since.get(up.get(k) ?? -1) ?? Infinity);
    if (!range || seq < when) return undefined;
    return tree.halfOpen ? `[${range[0]}, ${range[1]})` : range[0] === range[1] ? `${range[0]}` : `${range[0]}–${range[1]}`;
  };
  for (const [k] of pos) {
    const p = at(k);
    const v = all[k];
    const label = cellText(ctx.state, v, 6);
    const range = stated(k);
    const tip = [`slot ${k}`, range && `covers ${range}`, exactTip(ctx.state, v, label)].filter(Boolean).join(" · ");
    out.push({ id: ids[k], kind: "circle", panel: ctx.panel, x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r, label, tip, role: roleOf(ctx, `o:${oid}:${k}`), fs: Math.max(10, Math.min(18, r * 0.8)) });
    if (wide >= 30) out.push({ id: `itl:${oid}:${k}`, kind: "text", panel: ctx.panel, x: p.x, y: p.y + r + 11, w: 0, h: 0, label: range ?? `#${k}`, role: "muted", fs: 10, anchor: "middle" });
  }
  if (from !== undefined && (up.has(from) || cut || roots.length > 1)) out.push({ id: `deeper:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w - 6, y: box.y + box.h - 4, w: 0, h: 0, label: `the part under slot ${from}; the rest is in the list`, role: "muted", fs: 11, anchor: "end" });
  const rowY = Math.min(box.y + box.h - 56 - foot, box.y + 2 * r + deepest * rowH + under + 2);
  // The list stops after the last slot that is in the tree, was ever changed, or holds something.
  let count = all.length;
  let last = changed;
  for (const slots of [tree.children.keys(), up.keys()]) for (const k of slots) if (k > last) last = k;
  while (count > last + 1 && emptySlot(all[count - 1])) count--;
  if (all.length - count < 4) count = all.length;
  else out.push({ id: `unused:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + 6, y: box.y + box.h - 4, w: 0, h: 0, label: `+${all.length - count} more slots, never changed`, role: "muted", fs: 11, anchor: "start" });
  return out.concat(layoutRow({ ...ctx, ids: new Map([[oid, ids.map((id) => `${id}#row`)]]) }, oid, { x: box.x, y: rowY, w: box.w, h: 60 }, { count }));
}

// ------------------------------------------------------------------ table
export function layoutMatrix(ctx: Ctx, oid: number, box: Box): Mark[] {
  const o = ctx.state.objects.get(oid);
  const allRows = (o?.items ?? []).slice(0, CAP_GRID).map((r) => ctx.state.objects.get(refOid(r) ?? -1));
  const totalC = Math.max(1, ...allRows.map((r) => Math.min(CAP_GRID, r?.items.length ?? 0)));
  // A grid is a window on the table: as many rows and columns as stay readable in this panel, around the
  // first active cell, and a note of which part is shown. Cells never spill over a neighbouring panel.
  const SMIN = 10;
  const fitC = Math.max(1, Math.floor((box.w - 56) / (SMIN + 4))), fitR = Math.max(1, Math.floor((box.h - 40) / (SMIN + 4)));
  const nr = Math.max(1, Math.min(allRows.length, fitR)), nc = Math.min(totalC, fitC);
  let r0 = 0, c0 = 0;
  if (nr < allRows.length || nc < totalC) {
    for (const [key, role] of ctx.hl) {
      const at = key.startsWith(`o:${oid}:`) ? /^(\d+),(\d+)$/.exec(key.slice(`o:${oid}:`.length)) : null;
      if (!at || !isActiveRole(role)) continue;
      r0 = Math.max(0, Math.min(allRows.length - nr, Number(at[1]) - Math.floor(nr / 2)));
      c0 = Math.max(0, Math.min(totalC - nc, Number(at[2]) - Math.floor(nc / 2)));
      break;
    }
  }
  const rows = allRows.slice(r0, r0 + nr);
  const s = Math.max(SMIN, Math.min(100, (box.w - 56) / nc - 4, (box.h - 40) / nr - 4));
  const x0 = box.x + (box.w - nc * (s + 4)) / 2 + 10;
  const y0 = box.y + (box.h - nr * (s + 4)) / 2 + 10;
  const out: Mark[] = [];
  const axis = (id: string, x: number, y: number, label: string, active = false) => {
    out.push({ id: `axis:${oid}:${id}`, kind: "text", panel: ctx.panel, x, y, w: 0, h: 0, label,
      role: active ? "current" : "index", fs: active ? 16 : 13, anchor: "middle" });
  };
  if (s >= 20 && rows.length) {
    for (let ci = 0; ci < nc; ci++) axis(`col:${c0 + ci}`, x0 + ci * (s + 4) + s / 2, y0 - 13, String(c0 + ci));
    for (let ri = 0; ri < rows.length; ri++) axis(`row:${r0 + ri}`, x0 - 16, y0 + ri * (s + 4) + s / 2, String(r0 + ri));
  }
  let pointed = false;
  rows.forEach((row, rq) => {
    const ri = r0 + rq;
    (row?.items ?? []).slice(0, CAP_GRID).forEach((v, ci) => {
      if (ci < c0 || ci >= c0 + nc) return;
      const x = x0 + (ci - c0) * (s + 4), y = y0 + rq * (s + 4);
      const role = roleOf(ctx, `o:${oid}:${ri},${ci}`, roleOf(ctx, `o:${oid}:${ri}`));
      out.push({ id: `m:${oid}:${ri},${ci}`, kind: "rect", panel: ctx.panel, x, y, w: s, h: s, label: s >= 16 ? cellText(ctx.state, v, 4) : undefined, tip: exactTip(ctx.state, v, s >= 16 ? cellText(ctx.state, v, 4) : undefined), role, fs: Math.max(9, Math.min(30, s * 0.4)) });
      if (!pointed && s >= 20 && role !== "idle" && role !== "visited" && ctx.hl.has(`o:${oid}:${ri},${ci}`)) {
        // Stable IDs let the two axis markers travel between accessed cells.
        axis("col", x + s / 2, y0 + nr * (s + 4) + 8, "▲", true);
        axis("row", x0 + nc * (s + 4) + 10, y + s / 2, "◀", true);
        pointed = true;
      }
    });
  });
  const hidden = Math.max(0, (o?.items.length ?? 0) - CAP_GRID);
  const total = o?.items.length ?? 0;
  if (nr < allRows.length || nc < totalC) out.push({ id: `more:${oid}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h - 4, w: 0, h: 0, label: `rows ${r0}–${r0 + nr - 1} and columns ${c0}–${c0 + nc - 1} of ${total} × ${totalC}`, role: "muted", fs: 12, anchor: "middle" });
  else if (hidden) out.push({ id: `more:${oid}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h - 4, w: 0, h: 0, label: `+${hidden} rows not drawn`, role: "muted", fs: 12, anchor: "middle" });
  return out;
}

// ------------------------------------------------------------------ linked nodes
/**
 * The nodes each link attribute leads to, with the name of the link: the
 * attribute itself, or the key inside a child dict. A missing direct child is
 * ``null`` so that left and right stay apart.
 */
function links(state: State, oid: number, slots: string[], nodes: Set<number>): { to: number | null; name: string; keyed?: boolean }[] {
  const o = state.objects.get(oid);
  return slots.flatMap<{ to: number | null; name: string; keyed?: boolean }>((s) => {
    const r = refOid(o?.entries.find(([k]) => k.t === "str" && k.v === s)?.[1]);
    if (r === undefined) return [{ to: null, name: s }];
    if (nodes.has(r)) return [{ to: r, name: s }];
    const held = state.objects.get(r);
    const children = !held ? [] : held.kind === "dict"
      ? held.entries.map(([k, v]) => ({ to: refOid(v), name: k.t === "str" ? k.v : short(state, k, 4), keyed: true }))
      : held.items.map((v) => ({ to: refOid(v), name: "" }));
    const got = children.filter((c): c is { to: number; name: string; keyed?: boolean } => c.to !== undefined && nodes.has(c.to));
    return got.length ? got : [{ to: null, name: s }];
  });
}

const childList = (state: State, oid: number, slots: string[], nodes: Set<number>): (number | null)[] => links(state, oid, slots, nodes).map((c) => c.to);

/** Every attribute that holds a node reference, directly or inside a list or map, first-seen order. */
export function pointerSlots(state: State, nodes: Set<number>): string[] {
  const slots: string[] = [];
  for (const oid of nodes) {
    for (const [k, v] of state.objects.get(oid)?.entries ?? []) {
      if (k.t !== "str") continue;
      const r = refOid(v);
      if (r === undefined || slots.includes(k.v)) continue;
      const held = nodes.has(r) ? undefined : state.objects.get(r);
      const inside = held ? (held.kind === "dict" ? held.entries.map((e) => e[1]) : held.items) : [];
      if (nodes.has(r) || inside.some((x) => nodes.has(refOid(x) ?? -1))) slots.push(k.v);
    }
  }
  return slots;
}

/** Whether some node's `a` leads to a node whose `b` leads back: the two fields of a doubly linked list. */
export function mutualSlots(state: State, nodes: Set<number>, a: string, b: string): boolean {
  return [...nodes].some((oid) => {
    const y = childList(state, oid, [a], nodes)[0];
    return y !== null && y !== oid && childList(state, y, [b], nodes).includes(oid);
  });
}

/** Attributes that hold node references, first-seen order; back-pointers (child.parent) removed. */
export function nodeSlots(state: State, nodes: Set<number>): string[] {
  const slots = pointerSlots(state, nodes);
  const fanIn = (slot: string) => {
    const c = new Map<number, number>();
    for (const oid of nodes) { const y = childList(state, oid, [slot], nodes)[0]; if (y !== null) c.set(y, (c.get(y) ?? 0) + 1); }
    return c.size ? Math.max(...c.values()) : 0;
  };
  const back = (sl: string) => {
    let pairs = 0, mirrored = 0;
    for (const oid of nodes) {
      const y = childList(state, oid, [sl], nodes)[0];
      if (y === null) continue;
      pairs++;
      if (slots.some((t) => t !== sl && childList(state, y, [t], nodes).includes(oid))) mirrored++;
    }
    if (!pairs || mirrored !== pairs) return false;
    const mine = fanIn(sl), other = Math.max(0, ...slots.filter((t) => t !== sl).map(fanIn));
    return mine > other || (mine === other && slots.indexOf(sl) > 0);
  };
  const forward = slots.filter((s) => !back(s));
  return forward.length ? forward : slots;
}

function roots(state: State, nodes: Set<number>, slots: string[]): number[] {
  const pointed = new Set<number>();
  for (const n of nodes) for (const c of childList(state, n, slots, nodes)) if (c !== null) pointed.add(c);
  const rs = [...nodes].filter((n) => !pointed.has(n));
  const reach = new Set<number>();
  for (const f of state.frames) for (const v of Object.values(f.locals)) {
    const r = refOid(v);
    if (r === undefined) continue;
    reach.add(r);
    const o = state.objects.get(r);
    if (o && o.kind === "object") for (const [, ev] of o.entries) { const q = refOid(ev); if (q !== undefined) reach.add(q); }
    // A list, tuple or set the program holds keeps what is in it: a second tree kept in one is not gone.
    else if (o) for (const item of o.items) { const q = refOid(item); if (q !== undefined) reach.add(q); }
  }
  const live = rs.filter((r) => reach.has(r));
  return (live.length ? live : rs).sort((a, b) => a - b);
}

/**
 * Without the nodes a list has let go of: nothing outside the list leads to
 * them, and their stale pointers still lead into it. A separate list, or a
 * state where nothing holds any node, is kept whole.
 */
export function liveNodes(state: State, nodes: Set<number>): Set<number> {
  const slots = nodeSlots(state, nodes);
  const reach = new Set<number>();
  const hold = (v: Value) => { const r = refOid(v); if (r !== undefined && nodes.has(r)) reach.add(r); };
  for (const f of state.frames) for (const v of Object.values(f.locals)) hold(v);
  for (const [oid, o] of state.objects) if (!nodes.has(oid)) { o.items.forEach(hold); o.entries.forEach(([, v]) => hold(v)); }
  // a set iterates what is added while it is walked
  for (const n of reach) for (const c of childList(state, n, slots, nodes)) if (c !== null) reach.add(c);
  if (!reach.size) return nodes;
  const gone = new Set<number>();
  for (let grew = true; grew;) {
    grew = false;
    for (const n of nodes) {
      if (reach.has(n) || gone.has(n) || !childList(state, n, slots, nodes).some((c) => c !== null && (reach.has(c) || gone.has(c)))) continue;
      gone.add(n); grew = true;
    }
  }
  return new Set([...nodes].filter((n) => !gone.has(n)));
}

const nodeRole = (ctx: Ctx, oid: number): Role => {
  for (const [k, r] of ctx.hl) if (k === `n:${oid}` || k.startsWith(`o:${oid}:`)) return r;
  return "idle";
};

/** `twoWay`: nothing says which of a doubly linked list's two fields leads forward, so both are
 * drawn as recorded and neither end is called the start. */
export function layoutList(ctx: Ctx, oids: number[], box: Box, slotsHint: string[], twoWay = false): Mark[] {
  const state = ctx.state;
  const nodes = liveNodes(state, new Set(oids.filter((x) => state.objects.has(x))));
  const out: Mark[] = [];
  if (!nodes.size) return out;
  const slots = slotsHint.length ? slotsHint : nodeSlots(state, nodes);
  let best: number[] = [];
  for (const sl of slots.length ? slots : [""]) {
    for (const r of roots(state, nodes, [sl])) {
      const chain: number[] = [];
      const seen = new Set<number>();
      let cur: number | null = r;
      while (cur !== null && !seen.has(cur) && chain.length < CAP_NODES) {
        chain.push(cur); seen.add(cur);
        cur = sl ? childList(state, cur, [sl], nodes)[0] : null;
      }
      if (chain.length > best.length) best = chain;
    }
  }
  // Everything the longest chain misses is still on the heap: other lists, and
  // nodes being rewired. Follow their links and pack them below it.
  const placed = new Set(best);
  const held = (id: number) => state.frames.some((f) => Object.values(f.locals).some((v) => refOid(v) === id))
    || [...state.objects].some(([oid, o]) => oid !== id && (o.items.some((v) => refOid(v) === id) || o.entries.some(([, v]) => refOid(v) === id)));
  let rest: number[][] = [];
  const left = () => [...nodes].filter((n) => !placed.has(n)).sort((a, b) => a - b);
  for (let open = left(); open.length && placed.size < CAP_NODES; open = left()) {
    const linked = new Set(open.flatMap((n) => childList(state, n, slots, nodes)));
    let cur: number | null = open.find((n) => !linked.has(n)) ?? open[0];
    const chain: number[] = [];
    while (cur !== null && !placed.has(cur) && placed.size < CAP_NODES) {
      chain.push(cur); placed.add(cur);
      cur = childList(state, cur, slots, nodes).find((c) => c !== null && !placed.has(c)) ?? null;
    }
    // A node with no link either way that nothing refers to has left the program.
    const gone = chain.length === 1 && !held(chain[0]) && childList(state, chain[0], slots, nodes).every((c) => c === null)
      && ![...nodes].some((n) => childList(state, n, slots, nodes).includes(chain[0]));
    if (!gone) rest.push(chain);
  }
  const foot = 16;
  const usable = Math.max(40, box.h - foot);
  // As many nodes as stay readable in this panel: a long chain is a window around the active node, and
  // chains below it only while rows are left.
  const per = Math.max(1, Math.min(Math.max(best.length, ...rest.map((c) => c.length), 1), 9, Math.floor((box.w - 40) / 44)));
  const rowsCap = Math.max(1, Math.floor(usable / 44));
  let shown = best, before = 0, dropped = 0;
  if (best.length > per * rowsCap) {
    const at0 = Math.max(0, best.findIndex((id) => isActiveRole(nodeRole(ctx, id))));
    before = Math.max(0, Math.min(best.length - per * rowsCap, at0 - Math.floor((per * rowsCap) / 2)));
    shown = best.slice(before, before + per * rowsCap);
    dropped = rest.reduce((a, c) => a + c.length, 0);
    rest = [];
  } else {
    let used = Math.ceil(best.length / per) || 1;
    const all = rest;
    rest = rest.filter((chain) => (used += Math.ceil(chain.length / per) || 1) <= rowsCap);
    dropped = all.filter((c) => !rest.includes(c)).reduce((a, c) => a + c.length, 0);
  }
  const mainRows = Math.ceil(shown.length / per) || 1;
  const cells = new Map<number, [row: number, col: number]>();
  let row = mainRows, col = 0;
  for (const chain of rest) {
    if (col > 0 && col + chain.length > per) { row++; col = 0; }
    for (const id of chain) {
      if (col >= per) { row++; col = 0; }
      cells.set(id, [row, col++]);
    }
    col++; // a gap, so two chains do not read as one
  }
  const rowsN = rest.length ? row + 1 : mainRows;
  const w = Math.max(14, Math.min(64, (box.w - 40) / per - 26)), h = Math.max(14, Math.min(46, usable / rowsN - 26));
  const sx = per > 1 ? (box.w - w - 40) / (per - 1) : 0;
  const at = (q: number) => {
    const row = Math.floor(q / per), col = row % 2 === 0 ? q % per : per - 1 - (q % per); // wrap like a snake: arrows stay short
    return { x: box.x + 20 + col * sx + (per === 1 ? (box.w - w) / 2 - 20 : 0), y: box.y + (usable / (rowsN + 1)) * (row + 1) - h / 2 };
  };
  const cellAt = ([r, c]: [number, number]) => ({ x: box.x + 20 + c * sx, y: box.y + (usable / (rowsN + 1)) * (r + 1) - h / 2 });
  /** The arrow for one recorded link from node `a` drawn at `from` to node `b` drawn at `to`. */
  const link = (a: number, b: number, from: { x: number; y: number }, to: { x: number; y: number }, shift: number): Mark => {
    const base = { id: `ne:${a}>${b}`, kind: "edge" as const, panel: ctx.panel, w: 0, h: 0, role: roleOf(ctx, `e:${a}>${b}`, "muted"), arrow: true };
    if (Math.abs(from.y - to.y) < 1) {
      const right = to.x >= from.x;
      return { ...base, x: right ? from.x + w : from.x, y: from.y + h / 2 + shift, x2: right ? to.x - 4 : to.x + w + 4, y2: to.y + h / 2 + shift };
    }
    const down = to.y > from.y;
    return { ...base, x: from.x + w / 2 + shift, y: down ? from.y + h : from.y, x2: to.x + w / 2 + shift, y2: down ? to.y - 4 : to.y + h + 4 };
  };
  /** Neighbours in a chain: the link that ordered them, or with no known direction each link either holds. */
  const links2 = (a: number, b: number, pa: { x: number; y: number }, pb: { x: number; y: number }): Mark[] => {
    if (!twoWay) return [link(a, b, pa, pb, 0)];
    const points = (x: number, y: number) => childList(state, x, slots, nodes).includes(y);
    return [...(points(a, b) ? [link(a, b, pa, pb, -5)] : []), ...(points(b, a) ? [link(b, a, pb, pa, 5)] : [])];
  };
  for (const chain of rest) {
    chain.forEach((id, q) => {
      const p = cellAt(cells.get(id)!);
      out.push({ id: `n:${id}`, kind: "rect", panel: ctx.panel, x: p.x, y: p.y, w, h, label: nodeCaption(state, state.objects.get(id)!), role: nodeRole(ctx, id), fs: Math.max(11, Math.min(18, h * 0.42)) });
      const next = chain[q + 1];
      if (next === undefined || cells.get(next)![0] !== cells.get(id)![0]) return;
      out.push(...links2(id, next, p, cellAt(cells.get(next)!)));
    });
  }
  shown.forEach((id, q) => {
    const p = at(q);
    out.push({ id: `n:${id}`, kind: "rect", panel: ctx.panel, x: p.x, y: p.y, w, h, label: nodeCaption(state, state.objects.get(id)!), role: nodeRole(ctx, id), fs: Math.max(11, Math.min(18, h * 0.42)) });
  });
  for (let q = 0; q + 1 < shown.length; q++) out.push(...links2(shown[q], shown[q + 1], at(q), at(q + 1)));
  // The links that do not join neighbours: a tail that loops back, one list running into another.
  const spot = new Map<number, { x: number; y: number }>();
  for (const chain of rest) for (const id of chain) spot.set(id, cellAt(cells.get(id)!));
  shown.forEach((id, q) => spot.set(id, at(q)));
  const joined = new Set(out.filter((m) => m.kind === "edge").map((m) => m.id.slice(3)));
  const under = Math.max(5, Math.min(12, (usable / (rowsN + 1) - h) / 2));
  for (const [a, from] of spot) {
    for (const b of new Set(childList(state, a, slots, nodes))) {
      const to = b === null ? undefined : spot.get(b);
      if (b === null || !to || joined.has(`${a}>${b}`)) continue;
      if (Math.abs(from.y - to.y) >= 1) { out.push(link(a, b, from, to, 0)); continue; }
      // Along a row a straight arrow would run through the nodes between, so it goes underneath.
      const x1 = from.x + w * (a === b ? 0.75 : 0.5), x2 = to.x + w * (a === b ? 0.25 : 0.5);
      const low = from.y + h + under + (joined.has(`${b}>${a}`) ? 3 : 0);
      const piece = { kind: "edge" as const, panel: ctx.panel, w: 0, h: 0, role: roleOf(ctx, `e:${a}>${b}`, "muted"), logical: `ne:${a}>${b}` };
      out.push({ ...piece, id: `ne:${a}>${b}:a`, x: x1, y: from.y + h, x2: x1, y2: low });
      out.push({ ...piece, id: `ne:${a}>${b}:b`, x: x1, y: low, x2, y2: low });
      out.push({ ...piece, id: `ne:${a}>${b}:c`, x: x2, y: low, x2, y2: to.y + h + 3, arrow: true });
      joined.add(`${a}>${b}`);
    }
  }
  if (best.length && !twoWay) out.push({ id: `head:${ctx.panel}`, kind: "text", panel: ctx.panel, x: at(0).x + w / 2, y: at(0).y - 10, w: 0, h: 0, label: "start", role: "muted", fs: 11, anchor: "middle" });
  const hidden = nodes.size - placed.size + dropped;
  if (best.length > shown.length) out.push({ id: `view:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + 8, y: box.y + box.h - 8, w: 0, h: 0, label: `${shown.length} of ${best.length} nodes, around the active one`, role: "muted", fs: 11, anchor: "start" });
  // Bottom-right inside the card (baseline needs ~12px clearance).
  if (hidden > 0) out.push({ id: `more:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w - 8, y: box.y + box.h - 14, w: 0, h: 0, label: `${hidden} more node${hidden > 1 ? "s" : ""} not drawn`, role: "muted", fs: 12, anchor: "end" });
  return out;
}

export function layoutTree(ctx: Ctx, oids: number[], box: Box, slotsHint: string[]): Mark[] {
  const state = ctx.state;
  const nodes = new Set(oids.filter((x) => state.objects.has(x)));
  const out: Mark[] = [];
  if (!nodes.size) return out;
  const slots = slotsHint.length ? slotsHint : nodeSlots(state, nodes);
  let pos = new Map<number, { x: number; y: number }>();
  let edges: [number, number, string][] = [];
  let next = 0;
  const binary = slots.length === 2;
  let seen = new Set<number>();
  let limitD = Infinity;
  let focus = "from the top";
  const place = (n: number, d: number): number => {
    if (seen.has(n) || seen.size >= CAP_NODES || d > limitD) return next;
    seen.add(n);
    const found = links(state, n, slots, nodes);
    const kids = found.map((c) => c.to);
    // Two direct link attributes are a binary shape; a child container is not.
    if (binary && kids.length === 2 && found.every((c, i) => c.name === slots[i])) {
      // slot order = attribute order: first child slot left, second right
      if (kids[0] !== null) { place(kids[0], d + 1); edges.push([n, kids[0], slots[0] ?? ""]); }
      const me = next++;
      pos.set(n, { x: me, y: d });
      if (kids[1] !== null) { place(kids[1], d + 1); edges.push([n, kids[1], slots[1] ?? ""]); }
      return me;
    }
    const xs: number[] = [];
    found.forEach(({ to, name }) => { if (to !== null) { xs.push(place(to, d + 1)); edges.push([n, to, name]); } });
    const me = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : next++;
    pos.set(n, { x: me, y: d });
    return me;
  };
  const build = (starts: number[], depth: number) => {
    pos = new Map(); edges = []; next = 0; seen = new Set(); limitD = depth;
    for (const r of starts) place(r, 0);
    edges = edges.filter(([a, b]) => pos.has(a) && pos.has(b));
  };
  const extent = () => ({ cols: Math.max(0, ...[...pos.values()].map((p) => p.x)) + 1, rows: Math.max(0, ...[...pos.values()].map((p) => p.y)) + 1 });
  // What the roots reach, however many: the drawing is capped, the count and the way to the active node are not.
  const starts = roots(state, nodes, slots);
  const parent = new Map<number, number>();
  const reached = new Set(starts);
  for (const n of reached) for (const { to } of links(state, n, slots, nodes)) { // a Set also visits what is added
    if (to !== null && !reached.has(to)) { reached.add(to); parent.set(to, n); }
  }
  const reachable = reached.size;
  build(starts, Infinity);
  // A tree is drawn whole when no two circles of the smallest radius (12) would touch. Rows are far enough
  // apart, so only neighbours in one row decide: in a binary tree they are two columns apart or more, and
  // the columns may be narrower than a circle. Otherwise it is the largest subtree that fits around the
  // active node (as deep as the panel allows), and the rest is counted.
  const maxRows = Math.max(2, Math.floor((box.h - 38) / 36));
  const fitsAcross = () => {
    const rows = new Map<number, number[]>();
    for (const p of pos.values()) rows.set(p.y, [...(rows.get(p.y) ?? []), p.x]);
    let gap = Infinity;
    for (const xs of rows.values()) xs.sort((a, b) => a - b).forEach((x, i) => { if (i) gap = Math.min(gap, x - xs[i - 1]); });
    const cols = extent().cols;
    if (cols <= 1) return true;
    const step = (box.w - 24) / (cols - 1);
    return step >= 12 && gap * step >= 25;
  };
  if (pos.size < reachable || !fitsAcross() || extent().rows > maxRows) {
    // With nothing being worked on, the part in view is the top: not whichever leaf happens to be placed first.
    const working = [...reached].find((id) => isActiveRole(nodeRole(ctx, id)));
    const active = working ?? starts[0] ?? [...pos.keys()][0];
    focus = working === undefined ? "from the top" : "around the active one";
    const chain: number[] = [];
    for (let cur: number | undefined = active; cur !== undefined && !chain.includes(cur); cur = parent.get(cur)) chain.unshift(cur);
    let fitted = false;
    for (const top of chain) {
      for (let depth = maxRows - 1; depth >= 1 && !fitted; depth--) {
        build([top], depth);
        fitted = pos.has(active) && fitsAcross();
      }
      if (fitted) break;
    }
    if (!fitted) build([active], 1);
  }
  const maxX = Math.max(0, ...[...pos.values()].map((p) => p.x));
  const maxY = Math.max(0, ...[...pos.values()].map((p) => p.y));
  const r = Math.max(12, Math.min(25, box.w / ((maxX + 1) * 2.5), box.h / ((maxY + 1) * 2.6)));
  // Reserve a bottom band for the detached-node footnote (text baseline + ascent).
  const foot = 28;
  // Each column is centred in its share of the width; narrower than a circle, the outer ones keep inside.
  const pad = Math.max(r, box.w / (maxX + 1) / 2);
  const xy = (p: { x: number; y: number }) => ({
    x: box.x + (maxX ? pad + (p.x / maxX) * (box.w - 2 * pad) : box.w / 2),
    y: box.y + r + 4 + (maxY ? (p.y / maxY) * Math.max(0, box.h - 2 * r - 10 - foot) : 0),
  });
  const named: { a: number; b: number; slot: string }[] = [];
  for (const [a, b, slot] of edges) {
    const p = xy(pos.get(a)!), q = xy(pos.get(b)!);
    const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    out.push({ id: `ne:${a}>${b}`, kind: "edge", panel: ctx.panel, x: p.x + ((q.x - p.x) / d) * r, y: p.y + ((q.y - p.y) / d) * r, x2: q.x - ((q.x - p.x) / d) * r, y2: q.y - ((q.y - p.y) / d) * r, w: 0, h: 0, role: roleOf(ctx, `e:${a}>${b}`, "muted") });
    if (slot) named.push({ a, b, slot });
  }
  // A link's name goes beside it, a little toward the child and to the side away from its parent's other link,
  // where it covers neither a node nor another name. With no such place a two-link tree goes without it (the
  // side the child hangs on says which link it is); names that are keys stay where they first stood.
  const taken = [...pos.values()].map((p) => { const c = xy(p); return { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r }; });
  const nameSize = Math.max(11, Math.min(15, r * 0.6));
  for (const { a, b, slot } of named) {
    const p = xy(pos.get(a)!), q = xy(pos.get(b)!);
    const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const nx = -(q.y - p.y) / d, ny = (q.x - p.x) / d; // unit normal of the link
    const side = q.x >= p.x ? 1 : -1;
    const off = Math.max(8, Math.min(14, r * 0.5));
    const at = (t: number, way: number) => ({ x: p.x + (q.x - p.x) * t + nx * off * side * way * (Math.abs(q.x - p.x) < 4 ? 1.4 : 1), y: p.y + (q.y - p.y) * t + ny * off * side * way });
    const half = (slot.length * nameSize * 0.6) / 2;
    const boxOf = (c: { x: number; y: number }) => ({ x0: c.x - half, y0: c.y - nameSize * 0.8, x1: c.x + half, y1: c.y + nameSize * 0.25 });
    const free = [at(0.55, 1), at(0.4, 1), at(0.7, 1), at(0.55, -1), at(0.4, -1), at(0.7, -1)].find((c) => {
      const n = boxOf(c);
      return n.x0 >= box.x && n.x1 <= box.x + box.w && taken.every((o) => n.x1 <= o.x0 || o.x1 <= n.x0 || n.y1 <= o.y0 || o.y1 <= n.y0);
    });
    if (!free && binary) continue;
    const spot = free ?? at(0.55, 1);
    taken.push(boxOf(spot));
    out.push({ id: `nl:${a}>${b}`, kind: "text", panel: ctx.panel, x: spot.x, y: spot.y, w: 0, h: 0, label: slot, role: "muted", fs: nameSize, anchor: "middle" });
  }
  // Nodes with no value of their own would all read the same type name; the
  // names on the links tell them apart, so the circles stay empty.
  const labelled = [...pos.keys()].map((id) => [id, nodeCaption(state, state.objects.get(id)!)] as const);
  const keyed = [...pos.keys()].some((id) => links(state, id, slots, nodes).some((c) => c.keyed));
  const typed = ([id, l]: readonly [number, string]) => l === state.objects.get(id)!.type.name;
  const blank = keyed || labelled.every(typed);
  const names = new Map(labelled.map((n) => [n[0], blank && typed(n) ? "" : n[1]] as const));
  for (const [id, p] of pos) {
    const c = xy(p);
    out.push({ id: `n:${id}`, kind: "circle", panel: ctx.panel, x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r, label: names.get(id), role: nodeRole(ctx, id), fs: Math.max(10, Math.min(17, r * 0.72)) });
    // Flags that are set on this node (end of a word, visited) are named under it.
    const on = (state.objects.get(id)?.entries ?? []).flatMap(([k, v]) => (k.t === "str" && v.t === "bool" && v.v ? [k.v] : []));
    if (on.length) out.push({ id: `nf:${id}`, kind: "text", panel: ctx.panel, x: c.x, y: c.y + r + 11, w: 0, h: 0, label: on.join(" "), role: "muted", fs: 10, anchor: "middle" });
  }
  const outOfView = reachable - pos.size;
  if (outOfView > 0) out.push({ id: `view:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + 8, y: box.y + box.h - 8, w: 0, h: 0, label: `${pos.size} of ${reachable} nodes, ${focus}`, role: "muted", fs: 11, anchor: "start" });
  const hidden = nodes.size - reachable;
  if (hidden > 0) out.push({ id: `more:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w - 8, y: box.y + box.h - (outOfView > 0 ? 22 : 14), w: 0, h: 0, label: `${hidden} detached node${hidden > 1 ? "s" : ""} not drawn`, role: "muted", fs: 12, anchor: "end" });
  return out;
}

/**
 * Where a variable's name goes beside the round node it points at: right of it
 * when that is free, else wherever it covers the least of the other nodes and
 * text, never outside the panel. The label comes back with its arrow turned to
 * face the node.
 */
export function pointerSpot(node: Mark, name: string, panel: Box | undefined, marks: readonly Mark[], row = 0): { x: number; y: number; anchor: "start" | "middle" | "end"; label: string } {
  const cx = node.x + node.w / 2, cy = node.y + node.h / 2, dy = row * 14;
  const spots = [
    { x: node.x + node.w + 3, y: cy - 2 + dy, anchor: "start" as const, label: `◂ ${name}` },
    { x: node.x - 3, y: cy - 2 + dy, anchor: "end" as const, label: `${name} ▸` },
    { x: cx, y: node.y - 9 - dy, anchor: "middle" as const, label: `▼ ${name}` },
    { x: cx, y: node.y + node.h + 9 + dy, anchor: "middle" as const, label: `▲ ${name}` },
    { x: node.x + node.w - 2, y: node.y - 5 - dy, anchor: "start" as const, label: `↙ ${name}` },
    { x: node.x + 2, y: node.y - 5 - dy, anchor: "end" as const, label: `${name} ↘` },
    { x: node.x + node.w - 2, y: node.y + node.h + 5 + dy, anchor: "start" as const, label: `↖ ${name}` },
    { x: node.x + 2, y: node.y + node.h + 5 + dy, anchor: "end" as const, label: `${name} ↗` },
  ];
  const spanOf = (x: number, label: string, fs: number, anchor: string | undefined) => {
    const w = label.length * fs * 0.6;
    const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    return [x0, x0 + w] as const;
  };
  const solid = marks.flatMap((m): { x0: number; y0: number; x1: number; y1: number }[] => {
    if (m.panel !== node.panel || m.kind === "edge") return [];
    if (m.kind !== "text") return [{ x0: m.x, y0: m.y, x1: m.x + m.w, y1: m.y + m.h }];
    const fs = m.fs ?? 12, [x0, x1] = spanOf(m.x, m.label ?? "", fs, m.anchor);
    return [{ x0, y0: m.y - fs * 0.5, x1, y1: m.y + fs * 0.5 }];
  });
  let best = spots[0], least = Infinity;
  for (const s of spots) {
    const [x0, x1] = spanOf(s.x, s.label, 12, s.anchor);
    const b = { x0, y0: s.y - 6, x1, y1: s.y + 6 };
    const outside = panel ? Math.max(0, panel.x - b.x0) + Math.max(0, b.x1 - panel.x - panel.w) + Math.max(0, panel.y - b.y0) + Math.max(0, b.y1 - panel.y - panel.h) : 0;
    let cost = outside * 1000;
    for (const o of solid) cost += Math.max(0, Math.min(b.x1, o.x1) - Math.max(b.x0, o.x0)) * Math.max(0, Math.min(b.y1, o.y1) - Math.max(b.y0, o.y0));
    if (cost < least) { least = cost; best = s; }
    if (cost === 0) break;
  }
  return best;
}

// ------------------------------------------------------------------ graph (layered, force-free)
export interface GraphLayout { keys: string[]; labels: Map<string, string>; pos: Map<string, { x: number; y: number }>; edges: [string, string, string?][]; directed: boolean }

/** Adjacency (dict of lists/sets of keys, or of (key, weight) tuples) at a state. */
function pairEnds(state: State, v: Value): number[] | null {
  if (v.t === "int") { const n = numeric(v); return n === null || !Number.isInteger(n) ? null : [n]; }
  if (v.t === "str") {
    const m = /^(-?\d+)\s*,\s*(-?\d+)$/.exec(v.v.trim());
    return m ? [Number(m[1]), Number(m[2])] : null;
  }
  const tup = state.objects.get(refOid(v) ?? -1);
  if (!tup || (tup.kind !== "tuple" && tup.kind !== "list") || tup.items.length < 2) return null;
  const nums = tup.items.slice(0, 2).map((x) => numeric(x));
  return nums.every((n) => n !== null && Number.isInteger(n)) ? (nums as number[]) : null;
}

/** Neighbour rows, one record per edge, or a square table of cells. */
export type GraphForm = "rows" | "records" | "cells";

/**
 * Which half of a two-element neighbour entry names the neighbour. It is one
 * position for the whole graph: chosen per edge, a weight that happens to equal
 * a node id re-targets that edge. ``assumed`` marks a tie, read as (neighbour, weight).
 */
export function endpointPosition(state: State, oid: number): { at: 0 | 1; assumed: boolean } {
  const o = state.objects.get(oid);
  const known = new Set<string>();
  const lists: Value[] = [];
  if (o?.kind === "list") {
    o.items.forEach((row, i) => { known.add(valueKey({ t: "int", v: i } as Value)); lists.push(row); });
  } else {
    for (const [k, v] of o?.entries ?? []) { known.add(valueKey(k)); lists.push(v); }
    // Other node-keyed maps (distance, visited) name nodes the graph has no key for.
    for (const [other, map] of state.objects) if (other !== oid && map.kind === "dict") for (const [k] of map.entries) if (k.t !== "ref") known.add(valueKey(k));
  }
  const hits = [0, 0];
  for (const list of lists) {
    for (const item of state.objects.get(refOid(list) ?? -1)?.items ?? []) {
      const pair = state.objects.get(refOid(item) ?? -1);
      if (!pair || (pair.kind !== "tuple" && pair.kind !== "list") || pair.items.length !== 2) continue;
      pair.items.forEach((x, i) => { if (known.has(valueKey(x))) hits[i]++; });
    }
  }
  return { at: hits[1] > hits[0] ? 1 : 0, assumed: hits[0] === hits[1] && hits[0] > 0 };
}

export function adjacency(state: State, oid: number, form: GraphForm = "rows", end: 0 | 1 = 0, zeroUsed?: boolean): { keys: string[]; labels: Map<string, string>; edges: [string, string, string?][]; omitted?: string[] } {
  const o = state.objects.get(oid);
  const keys: string[] = [];
  const labels = new Map<string, string>();
  const edges: [string, string, string?][] = [];
  // Edge list: every record is one edge. Only the nodes it names exist.
  if (form === "records") {
    const seen = new Set<number>();
    for (const item of o?.items ?? []) {
      const record = state.objects.get(refOid(item) ?? -1);
      if (!record) continue;
      const fields = record.kind === "dict" ? record.entries.map((e) => e[1]) : record.items;
      const [a, b] = fields.slice(0, 2).map((x) => numeric(x));
      if (a === null || b === null || a === undefined || b === undefined) continue;
      seen.add(a); seen.add(b);
      edges.push([`i:${a}`, `i:${b}`, fields[2] ? short(state, fields[2], 5) : undefined]);
    }
    for (const n of [...seen].sort((x, y) => x - y)) { keys.push(`i:${n}`); labels.set(`i:${n}`, String(n)); }
    return { keys, labels, edges };
  }
  // Adjacency matrix: cell (i, j) is the edge from i to j, absent when zero.
  if (form === "cells") {
    const rows = (o?.items ?? []).map((v) => state.objects.get(refOid(v) ?? -1)?.items ?? []);
    rows.forEach((_, i) => { keys.push(`i:${i}`); labels.set(`i:${i}`, String(i)); });
    rows.forEach((row, i) => row.forEach((cell, j) => {
      const w = numeric(cell);
      if (w === null || w === 0 || j >= rows.length) return;
      edges.push([`i:${i}`, `i:${j}`, w === 1 ? undefined : short(state, cell, 5)]);
    }));
    return { keys, labels, edges };
  }
  // Array of rows: the index is the source. A row holds neighbour ids or pairs.
  if (o?.kind === "list" && o.items.some((v) => v.t === "ref")) {
    const n = o.items.length;
    for (let i = 0; i < n; i++) { const kk = `i:${i}`; keys.push(kk); labels.set(kk, String(i)); }
    const known = new Set(keys);
    for (let i = 0; i < n; i++) {
      const row = state.objects.get(refOid(o.items[i]) ?? -1);
      if (!row) continue;
      for (const item of row.items) {
        const ends = pairEnds(state, item);
        if (!ends) continue;
        let id = ends[0];
        let weight: string | undefined;
        if (ends.length === 2) {
          if (ends[end] < 0 || ends[end] >= n) continue;
          id = ends[end];
          weight = String(ends[1 - end]);
        }
        const to = `i:${id}`;
        if (!known.has(to)) { known.add(to); keys.push(to); labels.set(to, String(id)); }
        edges.push([`i:${i}`, to, weight]);
      }
    }
    // Keep row-index vertices even before the first edge so seeking early does
    // not draw an empty panel for a known list-backed graph. Slot 0 of a table that
    // is filled from 1 is probably padding, but nothing proves it, so the call is made
    // on evidence and said out loud: it is left out only when no edge ever named it
    // (``zeroUsed`` is the run's whole history; without it, this state's edges) while
    // some other vertex has one, and the omission is reported, never silent.
    const touched = new Set(edges.flatMap(([a, b]) => [a, b]));
    const named = zeroUsed || touched.has("i:0");
    if (n > 2 && !named && keys.slice(1).some((k) => touched.has(k))) {
      keys.shift();
      labels.delete("i:0");
      return { keys, labels, edges, omitted: ["slot 0 has no edge and is not drawn: an unused slot, or an isolated vertex 0"] };
    }
    return { keys, labels, edges };
  }
  for (const [k] of o?.entries ?? []) { const kk = valueKey(k); keys.push(kk); labels.set(kk, short(state, k, 6)); }
  const known = new Set(keys);
  for (const [k, v] of o?.entries ?? []) {
    const from = valueKey(k);
    const lst = state.objects.get(refOid(v) ?? -1);
    for (const item of lst?.kind === "dict" ? lst.entries.map(([a, w]) => [a, w] as [Value, Value?]) : (lst?.items ?? []).map((x) => [x] as [Value, Value?])) {
      let target: Value | undefined = item[0];
      let weight: string | undefined = item[1] ? short(state, item[1], 5) : undefined;
      const tup = state.objects.get(refOid(target) ?? -1);
      // A (neighbour, weight) pair: a tuple, or a two-slot array written the same way (Java's int[]{v, w}).
      if (tup && (tup.kind === "tuple" ? tup.items.length >= 2 : tup.kind === "list" && tup.items.length === 2 && tup.items.every((x) => numeric(x) !== null))) {
        target = tup.items[end];
        weight = short(state, tup.items[1 - end], 5);
      }
      const to = valueKey(target);
      if (!known.has(to)) { known.add(to); keys.push(to); labels.set(to, short(state, target, 6)); }
      edges.push([from, to, weight]);
    }
  }
  return { keys, labels, edges };
}

/** Layered layout: BFS layers from the first key, barycentre ordering sweeps. Deterministic, no forces. */
export function layoutGraphLayers(keys: string[], edges: [string, string, string?][]): Map<string, { x: number; y: number }> {
  const adj = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const [a, b] of edges) { adj.get(a)?.push(b); adj.get(b)?.push(a); }
  // Vertices with no edge say nothing about shape: as layers they would string a drawing out into one
  // long chain, so a handful or more wait in rows of their own under the linked part.
  const lone = keys.filter((k) => !adj.get(k)!.length);
  const spare = lone.length >= 4 ? new Set(lone) : new Set<string>();
  const layer = new Map<string, number>();
  for (const s of keys) {
    if (layer.has(s) || spare.has(s)) continue;
    const base = layer.size ? Math.max(...layer.values()) + 1 : 0;
    layer.set(s, base);
    const q = [s];
    for (let h = 0; h < q.length; h++) for (const n of adj.get(q[h]) ?? []) if (!layer.has(n)) { layer.set(n, layer.get(q[h])! + 1); q.push(n); }
  }
  const L = layer.size ? Math.max(...layer.values()) + 1 : 0;
  const rows: string[][] = Array.from({ length: L }, () => []);
  for (const k of keys) if (layer.has(k)) rows[layer.get(k)!].push(k);
  const order = new Map<string, number>();
  rows.forEach((r) => r.forEach((k, i) => order.set(k, i)));
  for (let sweep = 0; sweep < 4; sweep++) {
    const range = sweep % 2 === 0 ? rows.map((_, i) => i).slice(1) : rows.map((_, i) => i).reverse().slice(1);
    for (const li of range) {
      const ref = sweep % 2 === 0 ? li - 1 : li + 1;
      if (ref < 0 || ref >= L) continue;
      const bary = (k: string) => {
        const ns = (adj.get(k) ?? []).filter((n) => layer.get(n) === ref);
        return ns.length ? ns.reduce((s, n) => s + order.get(n)! / Math.max(1, rows[ref].length - 1 || 1), 0) / ns.length : order.get(k)! / Math.max(1, rows[li].length);
      };
      rows[li] = rows[li].map((k) => [k, bary(k)] as const).sort((a, b) => a[1] - b[1] || keys.indexOf(a[0]) - keys.indexOf(b[0])).map(([k]) => k);
      rows[li].forEach((k, i) => order.set(k, i));
    }
  }
  const spares = keys.filter((k) => spare.has(k));
  const across = Math.max(1, ...rows.map((r) => r.length), Math.ceil(Math.sqrt(spares.length * 2.5)));
  const linked = rows.length;
  for (let i = 0; i < spares.length; i += across) rows.push(spares.slice(i, i + across));
  const pos = new Map<string, { x: number; y: number }>();
  const total = rows.length;
  // A short last row of spare vertices keeps the column width of the rows above it.
  rows.forEach((r, li) => r.forEach((k, i) => pos.set(k, { x: (i + 0.5) / (li < linked ? r.length : across), y: total > 1 ? li / (total - 1) : 0.5 })));
  return pos;
}

export function layoutGraph(ctx: Ctx, oid: number, g: GraphLayout, roles: Map<string, Role>, box: Box, order?: Map<string, number>): Mark[] {
  const out: Mark[] = [];
  const n = g.keys.length;
  const rowsN = new Set([...g.pos.values()].map((p) => p.y)).size;
  const widest = Math.max(1, ...[...new Set([...g.pos.values()].map((p) => p.y))].map((y) => [...g.pos.values()].filter((p) => p.y === y).length));
  // Layers run down the panel, or across it when that leaves the nodes more room.
  const radius = (across: number, down: number) => Math.min(36, box.w / (across * 2.35), box.h / (down * 2.5));
  const sideways = radius(rowsN, widest) > radius(widest, rowsN);
  let r = Math.max(16, sideways ? radius(rowsN, widest) : radius(widest, rowsN));
  const xy = (k: string) => {
    const p = g.pos.get(k)!;
    const [u, v] = sideways ? [p.y, p.x] : [p.x, p.y];
    // Inset from the lane border: a node flush against it reads as clipped.
    const m = 10;
    // The visit-order number sits under its vertex: leave it room above the panel's lower edge.
    const below = order && order.size ? 20 : m;
    return { x: box.x + r + m + u * Math.max(0, box.w - 2 * r - 2 * m), y: box.y + r + m + v * Math.max(0, box.h - 2 * r - m - below) };
  };
  // In a crowded panel that floor would draw one vertex over another: shrink to what the closest pair leaves.
  const centres = g.keys.slice(0, 200).filter((k) => g.pos.has(k)).map(xy);
  const closest = centres.reduce((least, a, i) => centres.slice(i + 1).reduce((m, b) => Math.min(m, Math.hypot(a.x - b.x, a.y - b.y)), least), Infinity);
  if (closest < 2 * r + 2) r = Math.max(4, (closest - 2) / 2);
  const pair = new Set(g.edges.map(([a, b]) => `${a}>${b}`));
  // Direction is decided once, by the graph model, and only read here: an undirected graph
  // is one line and no heads whatever the shape of its loops; a directed one is arrows, and
  // a pair of opposite links is two arrows side by side.
  const drawn = new Set<string>();
  // The same link written twice is two edges: one line carries the count rather than hiding the second.
  const times = new Map<string, number>();
  const weights = new Map<string, string[]>();
  for (const [a, b, w] of g.edges) {
    times.set(`${a}>${b}`, (times.get(`${a}>${b}`) ?? 0) + 1);
    if (w !== undefined) weights.set(`${a}>${b}`, [...(weights.get(`${a}>${b}`) ?? []), w]);
  }
  const repeated = (key: string, w: string | undefined): string | undefined => {
    const n = times.get(key) ?? 1;
    return n > 1 ? `×${n}${weights.has(key) ? ` (${weights.get(key)!.join(", ")})` : ""}` : w;
  };
  // Weight labels never sit over a vertex or over each other: each takes the first spot along its edge,
  // then on the other side of it, that is free; a graph too dense for any spot keeps the least crowded one.
  // Among the free spots beside its edge, it takes one that no line runs through.
  type Spot = { x0: number; y0: number; x1: number; y1: number; wt?: number };
  const taken: Spot[] = g.keys.slice(0, 200).filter((k) => g.pos.has(k)).map((k) => {
    const c = xy(k);
    return { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r + (order?.get(k) ? 18 : 0), wt: 8 }; // a vertex is worse to cover than a label
  });
  const crowd = (q: Spot) => taken.reduce((sum, t) => sum + (t.wt ?? 1) * Math.max(0, Math.min(q.x1, t.x1) - Math.max(q.x0, t.x0)) * Math.max(0, Math.min(q.y1, t.y1) - Math.max(q.y0, t.y0)), 0);
  let lines: Mark[] | undefined;
  const struck = (q: Spot) => {
    lines ??= out.length > 400 ? [] : out.filter((m) => m.kind === "edge"); // every edge is pushed before the first label
    return lines.reduce((sum, e) => sum + lengthInside(e, q), 0);
  };
  const settle = (spots: { x: number; y: number }[], text: string, fs: number): { x: number; y: number } => {
    const hw = (text.length * fs * 0.6 + 4) / 2;
    // A label is text, not a point: every spot it may take keeps the whole of it inside the panel.
    const inside = (s: { x: number; y: number }) => ({ x: Math.min(Math.max(s.x, box.x + hw), box.x + box.w - hw), y: Math.min(Math.max(s.y, box.y + fs), box.y + box.h - 3) });
    // A graph with this many marks is too dense for a search that grows with them: first spot, no scan.
    if (taken.length > 160) return inside(spots[0]);
    let best = inside(spots[0]), least = Infinity, fewest = Infinity, held: Spot = { x0: 0, y0: 0, x1: 0, y1: 0 };
    // ``far`` spots are too far from their edge to be taken only for being clear of lines.
    const tryAt = (raw: { x: number; y: number }, far = false) => {
      const s = inside(raw);
      const q = { x0: s.x - hw, y0: s.y - fs, x1: s.x + hw, y1: s.y + 3 };
      const c = crowd(q);
      if (c > least) return false;
      const through = far ? Infinity : struck(q);
      if (c < least || through < fewest) { least = c; fewest = through; best = s; held = q; }
      return c === 0 && through === 0;
    };
    if (!spots.some((spot, i) => tryAt(spot, i >= NEAR_SPOTS)) && least > 0) {
      // Nothing free beside the edge itself (it runs along the panel's side): the nearest free place around it.
      const at = spots[0];
      for (let d = 14; d <= 98 && least > 0; d += 12) {
        for (let a = 0; a < 16 && least > 0; a++) tryAt({ x: at.x + d * Math.cos((a * Math.PI) / 8), y: at.y + d * Math.sin((a * Math.PI) / 8) }, true);
      }
    }
    taken.push(held);
    return best;
  };
  // Labels are placed once every edge is known, the longest first: a long one has the fewest places it can go,
  // and a one-character weight fits into what is left.
  const waiting: { mark: Mark; spots: { x: number; y: number }[] }[] = [];
  const place = (id: string, spots: { x: number; y: number }[], whole: string, fs: number) => {
    const room = Math.max(3, Math.floor((box.w - 8) / (fs * 0.6)));
    const label = whole.length <= room ? whole : `${whole.slice(0, room - 1)}…`;
    const mark: Mark = { id, kind: "text", panel: ctx.panel, x: spots[0].x, y: spots[0].y, w: 0, h: 0, label, role: "index", fs, anchor: "middle" };
    waiting.push({ mark, spots }); // added after the last edge, so that no line is painted over it
  };
  for (const [a, b, w] of g.edges) {
    if (!g.pos.has(a) || !g.pos.has(b)) continue;
    if (a === b) {
      // A vertex that links to itself: a loop standing on the node, three segments, the last with the head.
      const key = `${a}>${a}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      const c = xy(a), x1 = c.x - r * 0.45, x2 = c.x + r * 0.45, top = c.y - r * 0.9, lift = c.y - r * 1.9;
      const role = roles.get(`e:${a}>${a}`) ?? "muted";
      const logical = `${a}>${a}`;
      out.push({ id: `ge:${oid}:${key}:a`, kind: "edge", panel: ctx.panel, x: x1, y: top, x2: x1, y2: lift, w: 0, h: 0, role, logical });
      out.push({ id: `ge:${oid}:${key}:b`, kind: "edge", panel: ctx.panel, x: x1, y: lift, x2: x2, y2: lift, w: 0, h: 0, role, logical });
      out.push({ id: `ge:${oid}:${key}:c`, kind: "edge", panel: ctx.panel, x: x2, y: lift, x2: x2, y2: top, w: 0, h: 0, role, arrow: g.directed, logical });
      const label = repeated(key, w);
      if (label !== undefined) {
        place(`gw:${oid}:${key}`, [0, 1, 2, 3].flatMap((up) => [0, 1, -1, 2, -2].map((side) => ({ x: c.x + side * 2 * r, y: lift - 6 - up * 15 }))), label, 12);
      }
      continue;
    }
    const both = pair.has(`${b}>${a}`);
    const und = !g.directed;
    const key = und ? [a, b].sort().join("~") : `${a}>${b}`;
    const logical = und ? undirectedId(a, b) : `${a}>${b}`;
    if (drawn.has(key)) continue;
    drawn.add(key);
    let p = xy(a), q = xy(b);
    const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const ux = (q.x - p.x) / d, uy = (q.y - p.y) / d;
    if (both && g.directed) {
      const side = a < b ? 8 : -8; // the two arrows of a pair run side by side, far enough apart for both heads
      p = { x: p.x - uy * side, y: p.y + ux * side };
      q = { x: q.x - uy * side, y: q.y + ux * side };
    }
    const role = roles.get(`e:${a}>${b}`) ?? roles.get(`e:${b}>${a}`) ?? "muted";
    out.push({ id: `ge:${oid}:${key}`, kind: "edge", panel: ctx.panel, x: p.x + ux * r, y: p.y + uy * r, x2: q.x - ux * (r + (und ? 0 : 3)), y2: q.y - uy * (r + (und ? 0 : 3)), w: 0, h: 0, role, arrow: g.directed, logical });
    const text = repeated(`${a}>${b}`, w);
    if (text !== undefined) {
      const spots: { x: number; y: number }[] = [];
      for (const off of [12, 24, 36, 48]) for (const t of [0.5, 0.36, 0.64, 0.25, 0.75, 0.15, 0.85]) for (const side of [1, -1]) spots.push({ x: p.x + (q.x - p.x) * t - uy * off * side, y: p.y + (q.y - p.y) * t + ux * off * side });
      place(`gw:${oid}:${key}`, spots, text, 13);
    }
  }
  for (const { mark, spots } of [...waiting].sort((a, b) => (b.mark.label ?? "").length - (a.mark.label ?? "").length)) {
    const at = settle(spots, mark.label ?? "", mark.fs ?? 13);
    mark.x = at.x;
    mark.y = at.y;
  }
  out.push(...waiting.map(({ mark }) => mark));
  for (const k of g.keys.slice(0, 200)) {
    const c = xy(k);
    out.push({ id: `g:${oid}:${k}`, kind: "circle", panel: ctx.panel, x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r, label: g.labels.get(k), role: roles.get(k) ?? "idle", fs: Math.max(Math.min(10, r), Math.min(16, r * 0.7)) });
    const nOrd = order?.get(k);
    if (nOrd) out.push({ id: `go:${oid}:${k}`, kind: "text", panel: ctx.panel, x: c.x, y: c.y + r + 14, w: 0, h: 0, label: String(nOrd), role: "index", fs: 11, anchor: "middle" });
  }
  void n;
  return out;
}

/** The spots up to this index stand within 24px of their edge (two offsets, seven places, two sides). */
const NEAR_SPOTS = 28;

/** How much of an edge's line runs inside a box. */
function lengthInside(e: Mark, b: { x0: number; y0: number; x1: number; y1: number }): number {
  const dx = e.x2! - e.x, dy = e.y2! - e.y;
  let lo = 0, hi = 1;
  for (const [p, q] of [[-dx, e.x - b.x0], [dx, b.x1 - e.x], [-dy, e.y - b.y0], [dy, b.y1 - e.y]]) {
    if (p === 0) { if (q < 0) return 0; continue; }
    if (p < 0) lo = Math.max(lo, q / p); else hi = Math.min(hi, q / p);
  }
  return hi > lo ? (hi - lo) * Math.hypot(dx, dy) : 0;
}

// ------------------------------------------------------------------ call stack
/** What a scope holds that is code, not a value of the run: imports, functions, classes. */
const CODE_TYPES = new Set(["module", "function", "type", "builtin_function_or_method", "method"]);

export function layoutCallStack(ctx: Ctx, box: Box): Mark[] {
  // implicit scopes (<genexpr>, <listcomp>, <module>) are plumbing, not calls the reader made
  const all = ctx.state.frames;
  const frames = all.some((f) => !f.implicit) ? all.filter((f) => !f.implicit) : all;
  const out: Mark[] = [];
  // As many frames as the panel holds at a readable height, newest first; the rest are counted.
  const fits = Math.max(2, Math.floor((box.h - 28) / 32));
  const show = frames.slice(-Math.min(CAP_FRAMES, fits));
  const foot = frames.length > show.length ? 16 : 0;
  const h = Math.max(26, Math.min(44, (box.h - 20 - foot) / Math.max(1, show.length) - 6));
  show.slice().reverse().forEach((f, q) => {
    // newest frame on top; arguments are the first locals that say something on their own, shown as
    // recorded: a scalar, or the node a call is working on. The object a method belongs to is not one.
    const says = ([k, v]: [string, Value]) => !f.receivers?.includes(k) && (v.t !== "ref" || ctx.state.objects.get(v.oid)?.kind === "object")
      && !(v.t === "opaque" && CODE_TYPES.has(v.type ?? ""));
    const args = Object.entries(f.locals).filter(says).slice(0, 2).map(([k, v]) => `${k}=${v.t === "ref" ? entryText(ctx.state, v, 6) : short(ctx.state, v, 6)}`);
    // The name comes first; the arguments take what it leaves (monospaced, 0.6 of the size per character).
    const clip = (text: string, most: number) => (text.length <= most ? text : most > 0 ? `${text.slice(0, most - 1)}…` : "");
    const room = box.w - 12 - 20;
    const name = clip(f.name, Math.floor(room / 7.8));
    const sub = clip(args.join(" "), Math.floor((room - name.length * 7.8) / 6.6));
    const cut = name !== f.name || sub !== args.join(" ");
    out.push({ id: `f:${f.fr}`, kind: "rect", panel: ctx.panel, x: box.x + 6, y: box.y + 4 + q * (h + 6), w: box.w - 12, h, label: name, sub, ...(cut ? { tip: `${f.name}(${args.join(", ")})` } : {}), role: q === 0 ? "frame-top" : "frame", fs: 13, anchor: "start" });
  });
  if (frames.length > show.length) out.push({ id: `fmore:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h - 4, w: 0, h: 0, label: `+${frames.length - show.length} deeper frames`, role: "muted", fs: 12, anchor: "middle" });
  if (!frames.length) out.push({ id: `empty:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + 24, w: 0, h: 0, label: "returned", role: "muted", fs: 13, anchor: "middle" });
  return out;
}

/** Characters of a text value, left to right. `hl` keys are `s:<index>`. */
export function layoutString(ctx: Ctx, text: string, box: Box, focus?: number): Mark[] {
  const out: Mark[] = [];
  if (!text) {
    out.push({ id: `empty:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0, label: "empty", role: "muted", fs: 13, anchor: "middle" });
    return out;
  }
  const upTo = Math.min(text.length, CAP_CELLS);
  const gapOf = (c: number) => (c > 40 ? 2 : 6);
  const need = (c: number) => c * 14 + (c - 1) * gapOf(c);
  // A string that does not fit is a window on it, around the first active character, with the count of what
  // is out of view at either end; the cells keep their own index.
  let n = upTo;
  if (need(n) > box.w - 20 || text.length > n) {
    n = Math.min(upTo, 3);
    for (let c = upTo; c >= 3; c--) if (need(c) <= box.w - 20 - 68) { n = c; break; }
  }
  let start = 0;
  if (n < text.length) {
    let first = focus ?? 0;
    let active = Infinity;
    for (const [key, role] of ctx.hl) {
      if (!isActiveRole(role) || !key.startsWith("s:")) continue;
      const k = Number(key.slice(2));
      if (Number.isInteger(k) && k >= 0 && k < active) active = k;
    }
    if (active !== Infinity) first = active;
    start = Math.max(0, Math.min(text.length - n, first - Math.floor(n / 2)));
  }
  const gap = gapOf(n);
  const marked_ends = n < text.length ? 68 : 0;
  // Extra bottom room for index labels and evidence-backed window spans.
  const top = 40, bottom = 36;
  const w = Math.max(14, Math.min(52, (box.w - 20 - marked_ends - (n - 1) * gap) / Math.max(1, n)));
  const h = Math.max(24, Math.min(56, box.h - top - bottom));
  const total = n * w + (n - 1) * gap;
  const x0 = box.x + Math.max(8, (box.w - total) / 2);
  const y = box.y + top + Math.max(0, (box.h - top - bottom - h) / 2);
  const cells: Mark[] = [];
  for (let q = 0; q < n; q++) {
    const k = start + q;
    const marked = ctx.hl.get(`s:${k}`);
    const role = marked ?? (focus === k ? "focus" : "idle");
    const ch = text[k] === " " ? "␣" : text[k];
    const cell: Mark = { id: `s:${k}`, kind: "rect", panel: ctx.panel, x: x0 + q * (w + gap), y, w, h, label: ch, role, fs: Math.max(11, Math.min(20, w * 0.55)) };
    cells.push(cell);
    out.push(cell);
    if (w >= 16) out.push({ id: `si:${k}`, kind: "text", panel: ctx.panel, x: x0 + q * (w + gap) + w / 2, y: y + h + 14, w: 0, h: 0, label: String(k), role: "index", fs: 11, anchor: "middle" });
  }
  if (start > 0) out.push({ id: `sbefore`, kind: "text", panel: ctx.panel, x: x0 - 8, y: y + h / 2, w: 0, h: 0, label: `+${start}`, role: "muted", fs: 12, anchor: "end" });
  if (text.length > start + n) out.push({ id: `smore`, kind: "text", panel: ctx.panel, x: x0 + total + 10, y: y + h / 2, w: 0, h: 0, label: `+${text.length - start - n}`, role: "muted", fs: 12, anchor: "start" });
  out.push(...linkCompared(ctx, cells, "cmp:", box.y + 12));
  return out;
}

/** Unordered members of a set, wrapped into rows. */
export function layoutSet(ctx: Ctx, oid: number, box: Box): Mark[] {
  const o = ctx.state.objects.get(oid);
  const items = o?.items ?? [];
  const out: Mark[] = [];
  if (!items.length) {
    out.push({
      id: `empty:${ctx.panel}`, kind: "rect", panel: ctx.panel,
      x: box.x + 6, y: box.y + 6, w: Math.max(24, box.w - 12), h: Math.min(40, Math.max(24, box.h - 12)),
      label: "empty", role: "muted", fs: 13, anchor: "start",
    });
    return out;
  }
  const show = items.slice(0, CAP_CELLS);
  const gap = 8, h = 32, maxW = Math.max(48, Math.min(120, box.w / 4));
  // Chips flow in rows. Only as many rows as the panel holds are drawn, starting at the row of the first
  // active chip; what is out of view is counted rather than drawn over the next panel.
  const placed = show.map((v, k) => ({ v, k, label: short(ctx.state, v, 10), key: valueKey(v), x: 0, w: 0, row: 0 }));
  let cx = box.x + 8, row = 0;
  for (const c of placed) {
    c.w = Math.max(36, Math.min(maxW, 16 + c.label.length * 8));
    if (cx + c.w > box.x + box.w - 8 && cx > box.x + 8) { cx = box.x + 8; row++; }
    c.x = cx; c.row = row;
    cx += c.w + gap;
  }
  const totalRows = row + 1;
  const holds = Math.max(1, Math.floor((box.h - 16 + gap) / (h + gap)));
  const roomRows = totalRows > holds ? Math.max(1, Math.floor((box.h - 16 - 18 + gap) / (h + gap))) : holds;
  let first = 0;
  if (totalRows > roomRows) {
    const active = placed.find((c) => { const r = ctx.hl.get(`o:${oid}:${c.key}`) ?? ctx.hl.get(`o:${oid}:${c.k}`); return r !== undefined && r !== "idle"; });
    first = Math.max(0, Math.min(totalRows - roomRows, (active?.row ?? 0) - Math.floor(roomRows / 2)));
  }
  let drawn = 0;
  for (const c of placed) {
    if (c.row < first || c.row >= first + roomRows) continue;
    drawn++;
    out.push({ id: `o:${oid}:${c.key}`, kind: "rect", panel: ctx.panel, x: c.x, y: box.y + 8 + (c.row - first) * (h + gap), w: c.w, h, label: c.label, role: ctx.hl.get(`o:${oid}:${c.key}`) ?? ctx.hl.get(`o:${oid}:${c.k}`) ?? "idle", fs: 13 });
  }
  const out_of_view = items.length - drawn;
  if (out_of_view > 0) out.push({ id: `more:${oid}`, kind: "text", panel: ctx.panel, x: box.x + 8, y: box.y + box.h - 6, w: 0, h: 0, label: `+${out_of_view} more`, role: "muted", fs: 12, anchor: "start" });
  return out;
}

/** Key-value rows of a dict. */
export function layoutMap(ctx: Ctx, oid: number, box: Box): Mark[] {
  const o = ctx.state.objects.get(oid);
  const entries = o?.entries ?? [];
  const out: Mark[] = [];
  if (!entries.length) {
    // A real empty card body (not text-only) so first frames are not a blank stage
    // while streaming — latency e2e and seek both need drawable marks immediately.
    out.push({
      id: `empty:${ctx.panel}`, kind: "rect", panel: ctx.panel,
      x: box.x + 6, y: box.y + 6, w: Math.max(24, box.w - 12), h: Math.min(40, Math.max(24, box.h - 12)),
      label: "empty", role: "muted", fs: 13, anchor: "start",
    });
    return out;
  }
  const capped = entries.slice(0, CAP_GRID * 2);
  // As many rows as the panel holds at a readable height, from the first active entry's neighbourhood.
  const holds = Math.max(1, Math.floor((box.h - 8 - (entries.length > capped.length || (box.h - 8) / 28 < capped.length ? 16 : 0)) / 28));
  let from = 0;
  if (capped.length > holds) {
    const active = capped.findIndex(([k], i) => { const r = ctx.hl.get(`o:${oid}:${valueKey(k)}`) ?? ctx.hl.get(`o:${oid}:${i}`); return r !== undefined && r !== "idle"; });
    from = Math.max(0, Math.min(capped.length - holds, (active < 0 ? 0 : active) - Math.floor(holds / 2)));
  }
  const show = capped.slice(from, from + holds);
  const rowH = Math.max(24, Math.min(32, (box.h - 8) / Math.max(1, show.length) - 4));
  const kw = Math.min(box.w * 0.4, 220);
  show.forEach(([k, v], q) => {
    const i = from + q;
    const key = valueKey(k);
    const y = box.y + 6 + q * (rowH + 4);
    const role = ctx.hl.get(`o:${oid}:${key}`) ?? ctx.hl.get(`o:${oid}:${i}`) ?? "idle";
    out.push({ id: `mk:${oid}:${key}`, kind: "rect", panel: ctx.panel, x: box.x + 6, y, w: kw, h: rowH, label: short(ctx.state, k, 14), role, fs: 13, anchor: "start" });
    out.push({ id: `mv:${oid}:${key}`, kind: "rect", panel: ctx.panel, x: box.x + 14 + kw, y, w: box.w - 20 - kw, h: rowH, label: entryText(ctx.state, v, 16), role, fs: 13, anchor: "start" });
  });
  if (entries.length > show.length) out.push({ id: `more:${oid}`, kind: "text", panel: ctx.panel, x: box.x + 8, y: box.y + box.h - 6, w: 0, h: 0, label: `+${entries.length - show.length} more`, role: "muted", fs: 12, anchor: "start" });
  return out;
}



// ------------------------------------------------------------------ call tree (M9)
/** One observed call. Positions are run-wide (final tree geometry), so a node never jumps when a sibling appears. */
export interface CallNode { fr: number; parent?: number; label: string; enter: number; exit?: number; ret?: string; unwound?: boolean; col: number; depth: number }

export function layoutCallTree(ctx: Ctx, nodes: CallNode[], leaves: number, maxDepth: number, seq: number, box: Box): Mark[] {
  const out: Mark[] = [];
  const live = new Set(ctx.state.frames.map((f) => f.fr));
  const topVisible = [...ctx.state.frames].reverse().find((f) => !f.implicit)?.fr;
  const top = topVisible;
  // The tree is as deep and as wide as the panel holds at a readable size; past that it is a window that
  // follows the running call, with a count of what is out of view.
  const rows = Math.max(1, Math.floor((box.h - 12 - 16) / 34)), cols = Math.max(1, Math.floor((box.w - 24) / 8));
  const current = nodes.find((n) => n.fr === topVisible);
  const d0 = maxDepth + 1 > rows ? Math.max(0, Math.min(maxDepth + 1 - rows, (current?.depth ?? 0) - rows + 2)) : 0;
  const c0 = leaves > cols ? Math.max(0, Math.min(leaves - cols, Math.round(current?.col ?? 0) - Math.floor(cols / 2))) : 0;
  const slot = Math.max(8, (box.w - 24) / Math.max(1, Math.min(leaves, cols)));
  const rowH = Math.max(34, Math.min(74, (box.h - 12 - (maxDepth + 1 > rows ? 16 : 0)) / Math.min(maxDepth + 1, rows)));
  const visible = (n: CallNode) => n.depth >= d0 && n.depth < d0 + rows && n.col >= c0 - 0.5 && n.col < c0 + cols - 0.5;
  const w = Math.max(6, Math.min(96, slot - 6));
  const h = Math.max(14, Math.min(32, rowH * 0.56));
  const wide = w >= 52;
  const pos = (n: CallNode) => ({ x: box.x + 12 + (n.col - c0 + 0.5) * slot - w / 2, y: box.y + 6 + (n.depth - d0) * rowH });
  const by = new Map(nodes.map((n) => [n.fr, n]));
  for (const n of nodes) {
    if (n.enter > seq || !visible(n)) continue;
    const p = pos(n);
    const par = n.parent !== undefined ? by.get(n.parent) : undefined;
    if (par && visible(par)) {
      const q = pos(par);
      out.push({ id: `cte:${n.fr}`, kind: "edge", panel: ctx.panel, x: q.x + w / 2, y: q.y + h, x2: p.x + w / 2, y2: p.y, w: 0, h: 0, role: n.fr === top ? "current" : "muted" });
    }
  }
  const shown: { n: CallNode; x: number; y: number; w: number; h: number; mark: Mark; gave?: string }[] = [];
  for (const n of nodes) {
    if (n.enter > seq || !visible(n)) continue;
    const p = pos(n);
    const done = n.exit !== undefined && n.exit <= seq;
    const role: Role = n.fr === topVisible ? "current" : done ? "visited" : live.has(n.fr) ? "frontier" : "idle"; // NodeRole vocabulary: written, never matched
    const nodeW = wide ? w : Math.min(w, h);
    const nodeH = wide ? h : Math.min(w, h);
    const nx = wide ? p.x : p.x + w / 2 - nodeW / 2;
    const gave = done && n.ret !== undefined ? (n.unwound ? "raised" : n.ret ? `→ ${n.ret}` : "done") : undefined;
    const mark: Mark = { id: `ct:${n.fr}`, kind: wide ? "rect" : "circle", panel: ctx.panel, x: nx, y: p.y, w: nodeW, h: nodeH, role, fs: 12, tip: gave ? `${n.label} ${gave}` : n.label };
    out.push(mark);
    shown.push({ n, x: nx, y: p.y, w: nodeW, h: nodeH, mark, gave });
  }
  // A wide node holds its name (the renderer shrinks or shortens a long one; the tip has it whole). Beside a
  // round one, and for what did not fit inside, text is written only where it covers no node and no other
  // text: the running call first, then the calls still open (the innermost first), then the latest others.
  const taken = shown.map((s) => ({ x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h }));
  const rank = (n: CallNode) => (n.fr === topVisible ? 0 : live.has(n.fr) ? 1 : 2);
  const write = (id: string, s: (typeof shown)[number], dy: number, label: string, fs: number, role: Role, anyway = false): boolean => {
    const width = label.length * fs * 0.62, y = s.y + s.h / 2 + dy;
    // Beside the node on the right; the running call's name may stand on the left instead.
    const places = [{ x: s.x + s.w + 6, anchor: "start" as const, x0: s.x + s.w + 6 }, ...(s.n.fr === topVisible ? [{ x: s.x - 6, anchor: "end" as const, x0: s.x - 6 - width }] : [])];
    for (const at of places) {
      const q = { x0: at.x0, y0: y - fs * 0.75, x1: at.x0 + width, y1: y + fs * 0.25 };
      if (q.x0 < box.x || q.x1 > box.x + box.w || taken.some((t) => q.x0 < t.x1 && t.x0 < q.x1 && q.y0 < t.y1 && t.y0 < q.y1)) continue;
      taken.push(q);
      out.push({ id, kind: "text", panel: ctx.panel, x: at.x, y, w: 0, h: 0, label, role, fs, anchor: at.anchor });
      return true;
    }
    if (!anyway) return false;
    // The running call is named even in a crowd: written first, it may lie over a neighbouring node, never over a name.
    const left = s.x + s.w + 6 + width > box.x + box.w, x = left ? s.x - 6 : s.x + s.w + 6;
    taken.push({ x0: left ? x - width : x, y0: y - fs * 0.75, x1: left ? x : x + width, y1: y + fs * 0.25 });
    out.push({ id, kind: "text", panel: ctx.panel, x, y, w: 0, h: 0, label, role, fs, anchor: left ? "end" : "start" });
    return true;
  };
  for (const s of [...shown].sort((a, b) => rank(a.n) - rank(b.n) || b.n.enter - a.n.enter)) {
    if (wide) {
      const both = s.gave ? `${s.n.label} ${s.gave}` : s.n.label;
      s.mark.label = both.length * 12 * 0.62 <= s.w - 12 ? both : s.n.label;
      if (s.gave && s.mark.label !== both) write(`ctr:${s.n.fr}`, s, 14, s.gave, 11, "muted");
      continue;
    }
    const named = write(`ctl:${s.n.fr}`, s, 0, s.n.label, 12, s.n.fr === top ? "current" : "muted", s.n.fr === topVisible);
    if (named && s.gave) write(`ctr:${s.n.fr}`, s, 14, s.gave, 11, "muted");
  }
  const seen = nodes.filter((n) => n.enter <= seq);
  const hidden = seen.filter((n) => !visible(n)).length;
  if (hidden) out.push({ id: `ctmore:${ctx.panel}`, kind: "text", panel: ctx.panel, x: box.x + box.w / 2, y: box.y + box.h - 5, w: 0, h: 0, label: `${hidden} more calls out of view`, role: "muted", fs: 11, anchor: "middle" });
  return out;
}

/** What a structure needs from the stage. Independent of any one algorithm. */
export interface StageSlot { id: string; kind: PanelKind; extent: number; heat: number; writes?: number; /** every cell only ever held one of two values */ flags?: boolean; /** empty, and never yet held anything: it waits behind the structures that show something */ idle?: boolean; /** a table's rows and columns */ grid?: [number, number] }

const CANVAS_KIND = new Set<PanelKind>(["graph", "tree", "linked_list", "matrix", "heap", "calltree"]);
const BAND_KIND = new Set<PanelKind>(["array", "string", "queue", "map", "set"]);
export const BAND_KINDS = BAND_KIND;
/** The narrowest a collapsed structure's chip may be and still show what it is. */
const MIN_CHIP = 72;

/** Larger, busier, two-dimensional structures score higher. The log keeps one hot array from drowning a graph or a tree. */
export function structureScore(slot: StageSlot): number {
  const extent = Math.max(1, slot.extent);
  const attention = 1 + Math.log2(1 + Math.max(0, slot.heat));
  const spatial = CANVAS_KIND.has(slot.kind) ? 2.1 : BAND_KIND.has(slot.kind) ? 1 : 0.55;
  // What the algorithm changes is its state; what it only reads is its input, however long.
  const state = slot.writes === undefined || slot.writes > 0 ? 1 : 0.5;
  // A table of two-valued flags (used, seen) serves a structure that holds real values.
  const richness = slot.flags ? 0.4 : 1;
  // Not yet used: a table of empty buckets made up front, a queue before its first push.
  const used = slot.idle ? 0.15 : 1;
  return extent * spatial * attention * state * richness * used;
}

/**
 * Place many structures without assuming which kinds are present.
 * Up to three two-dimensional structures share the tall region, widths
 * proportional to structureScore. One linear structure takes the full-width
 * band. Stacks and the call stack take a rail. With no two-dimensional
 * structure, the highest-scoring linear one fills the tall region and up to
 * two more share the row under it. Pins are included first, in pin order.
 * Anything not placed is left out of the map (the pin row draws it).
 */
export function packStage(slots: StageSlot[], pins: readonly string[], width: number, height: number): Map<string, Box> {
  const pad = 16, top = 28, gap = 14, chipH = 26;
  // Rows need more room than columns: each panel's title sits above its box.
  const rowGap = 32;
  const innerW = width - 2 * pad;
  const byId = new Map(slots.map((s) => [s.id, s]));
  const pinSlots = pins.map((id) => byId.get(id)).filter((s): s is StageSlot => !!s);
  const railKind = (k: PanelKind) => k === "stack" || k === "callstack";
  const take = (pool: StageSlot[], n: number): StageSlot[] => {
    const out: StageSlot[] = [];
    const seen = new Set<string>();
    for (const s of pinSlots) {
      if (out.length >= n || !pool.includes(s) || seen.has(s.id)) continue;
      out.push(s); seen.add(s.id);
    }
    const rest = pool.filter((s) => !seen.has(s.id)).sort((a, b) => structureScore(b) - structureScore(a) || (a.id < b.id ? -1 : 1));
    for (const s of rest) { if (out.length >= n) break; out.push(s); }
    return out;
  };
  const canvas = take(slots.filter((s) => CANVAS_KIND.has(s.kind)), 3);
  const bands = take(slots.filter((s) => BAND_KIND.has(s.kind)), canvas.length ? 2 : 4);
  const rails = take(slots.filter((s) => railKind(s.kind)), 2);
  const used = new Set<string>([...canvas, ...bands, ...rails].map((s) => s.id));
  const rest = slots.filter((s) => !used.has(s.id));
  const strip = rest.length ? chipH + rowGap : 0;
  const innerH = height - top - pad - strip;
  const boxes = new Map<string, Box>();
  const placeRest = () => {
    if (!rest.length) return;
    const y = height - pad - chipH;
    // As many chips as stay readable in one row, the most informative first; the others stay pinnable.
    const shown = [...rest].sort((a, b) => structureScore(b) - structureScore(a) || (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(1, Math.floor((innerW + gap) / (MIN_CHIP + gap))));
    const cw = (innerW - gap * (shown.length - 1)) / shown.length;
    shown.forEach((s, i) => boxes.set(s.id, { x: pad + i * (cw + gap), y, w: cw, h: chipH }));
  };
  const railW = rails.length ? Math.min(220, Math.round(innerW * 0.22)) : 0;
  const mainW = Math.max(80, innerW - (railW ? railW + gap : 0));
  const placeRail = (h: number, y: number) => {
    if (!rails.length || railW <= 0) return;
    const rh = (h - rowGap * (rails.length - 1)) / rails.length;
    rails.forEach((s, i) => boxes.set(s.id, { x: pad + mainW + gap, y: y + i * (rh + rowGap), w: railW, h: Math.max(48, rh) }));
  };
  if (!canvas.length) {
    const ranked = [...bands].sort((a, b) => structureScore(b) - structureScore(a) || (a.id < b.id ? -1 : 1));
    const hero = ranked[0];
    const rest = ranked.slice(1, 4);
    const restH = rest.length ? Math.min(150, Math.round(innerH * 0.32)) : 0;
    const heroH = innerH - (restH ? restH + rowGap : 0);
    if (hero) boxes.set(hero.id, { x: pad, y: top, w: mainW, h: Math.max(80, heroH) });
    if (rest.length) {
      const cw = (mainW - gap * (rest.length - 1)) / rest.length;
      rest.forEach((s, i) => boxes.set(s.id, { x: pad + i * (cw + gap), y: top + heroH + rowGap, w: Math.max(40, cw), h: restH }));
    }
    placeRail(innerH, top);
    placeRest();
    return boxes;
  }
  const bandH = bands.length ? Math.min(156, Math.round(innerH * 0.28)) : 0;
  const canvasH = Math.max(80, innerH - (bandH ? bandH + rowGap : 0));
  const scored = canvas.map((s) => Math.max(1, structureScore(s)));
  const sum = scored.reduce((a, x) => a + x, 0);
  const gaps = Math.max(0, canvas.length - 1) * gap;
  const usable = Math.max(40, mainW - gaps);
  const minW = Math.min(220, usable / canvas.length);
  let widths = scored.map((sc) => (sc / sum) * usable);
  let guard = 0;
  while (widths.some((w) => w < minW - 0.5) && guard++ < 4) {
    let deficit = 0;
    widths = widths.map((w) => { if (w < minW) { deficit += minW - w; return minW; } return w; });
    const donors = widths.map((w, i) => ({ i, extra: Math.max(0, w - minW) }));
    const extra = donors.reduce((a, d) => a + d.extra, 0);
    if (extra <= 0) break;
    for (const d of donors) if (d.extra > 0) widths[d.i] -= deficit * (d.extra / extra);
  }
  // A table can fill its columns at the cell size its rows allow, and no more: the rest goes to the others.
  const most = canvas.map((s) => s.grid ? Math.max(minW, s.grid[1] * (Math.min(100, Math.max(10, (canvasH - 40) / s.grid[0] - 4)) + 4) + 56) : Infinity);
  const spare = widths.reduce((a, w, i) => a + Math.max(0, w - most[i]), 0);
  const open = widths.reduce((a, w, i) => a + (w < most[i] ? w : 0), 0);
  if (spare > 0 && open > 0) widths = widths.map((w, i) => (w < most[i] ? w + spare * (w / open) : Math.min(w, most[i])));
  let x = pad;
  canvas.forEach((s, i) => {
    const w = Math.max(40, widths[i]);
    boxes.set(s.id, { x, y: top, w, h: canvasH });
    x += w + gap;
  });
  if (bands.length) {
    // The structures an algorithm changes share the row under the canvas.
    const bw = (mainW - gap * (bands.length - 1)) / bands.length;
    bands.forEach((s, i) => boxes.set(s.id, { x: pad + i * (bw + gap), y: top + canvasH + rowGap, w: Math.max(40, bw), h: bandH }));
  }
  placeRail(canvasH, top);
  placeRest();
  return boxes;
}

