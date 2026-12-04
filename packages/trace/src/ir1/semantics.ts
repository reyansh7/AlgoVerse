/**
 * Semantic engine v0 (ADR-0005): IR v1 events -> meaningful steps.
 *
 * Pure function of the event stream. Every step carries a provenance `p`, a
 * confidence and the `seq` ids of its evidence. `p` is the WEAKEST provenance
 * the step actually rests on (observed > reconstructed > inferred): the
 * provenance of each evidence event, and `inferred` only when the step claims
 * more than the events say (a role interpretation such as "visit" or "add to
 * the frontier", see `ROLE_TONES`). Rules route on observed
 * structure only (shapes of objects and mutations, branch evidence, source
 * text of the evidenced line); never on function or variable names.
 *
 * - Array scene: a numeric list that is mutated (or an argument of the entry
 *   frame). Two reconstructed `set` writes on one line that exchange values
 *   become one `swap` step. A `compare` step is produced ONLY from a `branch`
 *   event (taken/not taken + the jump polarity) whose line holds a single
 *   comparison over subscripts of the list; operand values come from replayed
 *   state and must agree with the observed branch outcome, else no compare.
 * - Graph scene: a dict whose values are lists of its own keys (adjacency).
 *   Frontier / visited / current come from container mutations on node keys.
 * - Generic scene (fallback): variable and container changes.
 */
import { IrStream } from "./stream";
import { apply, display, emptyState, numeric, valueKey, type State } from "./replay";
import type { IrEvent, Value } from "./types";
import { findFault, type Fault } from "./fault";
import { Replay } from "./replay";
import { recognize, STR_CELL, type Recognition, type SemanticOpV1 } from "./recognize";
import { opRef, streamHasString, wantsStructureScene, choosePanels, type OpRef } from "./structures";
import { Engine, type EngineStep } from "./engine/engine";
import { cursorsAt, cursorTargets, discoverCursors } from "./cursors";

export type StepProvenance = "observed" | "reconstructed" | "inferred";
export type SceneKind = "array" | "graph" | "structures" | "generic";
export type Tone = "start" | "compare" | "swap" | "write" | "structure" | "visit" | "discover" | "look" | "path" | "done" | "note" | "error" | "gap";

export interface StepBase {
  i: number;
  scene: SceneKind;
  tone: Tone;
  p: StepProvenance;
  confidence: number;
  evidence: number[];
  seq: number;
  fr?: number;
  fid?: number;
  line?: number;
  sentence: string;
  /** error steps only: the failing access, re-evaluated (always inferred) */
  fault?: Fault;
  /** M4: recognised semantic ops (ADR-0016) whose evidence this step shares. Inspector only. */
  ops?: OpRef[];
}

export type ArrayDelta =
  | { type: "set"; index: number; value: number; label: string }
  | { type: "swap"; i: number; j: number }
  | { type: "perm"; perm: number[] }
  | { type: "insert"; index: number; value: number; label: string }
  | { type: "remove"; index: number }
  | { type: "replace"; values: number[]; labels: string[] };

export interface ArrayStep extends StepBase {
  scene: "array";
  delta?: ArrayDelta;
  active: number[];
  arc?: [number, number];
  result?: boolean;
  /** M9: int variables that index the list at this step (evidence-derived names -> slot) */
  cursors?: Record<string, number>;
}

export interface GraphStep extends StepBase {
  scene: "graph";
  frontier: string[];
  visited: string[];
  current: string | null;
  tree: [string, string][];
  trail: string[];
  focus?: string;
  focusEdge?: [string, string];
}

export interface GenericStep extends StepBase {
  scene: "generic";
  /** short name of the recorded event kind, for the "current operation" pill */
  label?: string;
}

/** M4 structure scene: one step per recognised op, drawn from replayed state. */
export interface StructureStep extends StepBase {
  scene: "structures";
  /** engine step drawn for this step (scenes come from the engine, on demand) */
  es: number;
  /** ADR-0006 primitive of the engine step */
  primitive: string;
  /** short op name for the "current operation" box */
  label?: string;
}

export type Step = ArrayStep | GraphStep | StructureStep | GenericStep;

export interface ArrayMeta {
  oid: number;
  initial: number[];
  labels: string[];
  /** settledFrom[k] = first step index from which slot k never changes again (complete + sorted only). */
  settledFrom: number[] | null;
  sortedAtEnd: boolean;
  name?: string;
}

export interface GraphMeta {
  oid: number;
  nodes: { key: string; label: string }[];
  edges: [string, string][];
  directed: boolean;
  frontierOid?: number;
  visitedOid?: number;
  name?: string;
}

/** One numeric variable's recorded history: [seq, value] per assignment (observed var.set events). */
export interface NumSeries { name: string; pts: [number, number][] }

/**
 * Numeric variables that actually move, for programs whose only evidence is scalars (iterations,
 * accumulations, convergence). Names are captions; a variable is plotted because it takes 3+ values.
 */
export function numericSeries(events: IrEvent[], maxVars = 4, maxPts = 400): NumSeries[] {
  const by = new Map<string, [number, number][]>();
  for (const e of events) {
    if (e.k !== "var.set" || e.scope === "global") continue;
    const v = e.v as { t: string; v?: unknown };
    if ((v.t !== "int" && v.t !== "float") || typeof v.v !== "number" || !Number.isFinite(v.v)) continue;
    const a = by.get(e.name) ?? by.set(e.name, []).get(e.name)!;
    if (a.length === 0 || a[a.length - 1][1] !== v.v) a.push([e.seq, v.v]);
  }
  return [...by.entries()]
    .filter(([, pts]) => pts.length >= 3)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxVars)
    .map(([name, pts]) => {
      if (pts.length <= maxPts) return { name, pts };
      const k = pts.length / maxPts;
      return { name, pts: Array.from({ length: maxPts }, (_, i) => pts[Math.min(pts.length - 1, Math.floor(i * k))]) };
    });
}

export interface Analysis {
  /** numeric histories for scalar-only programs (generic scene) */
  series?: NumSeries[];
  /** M9: int variables that index a sequence (observed subscripts + bounded values) */
  cursors?: string[];
  scene: SceneKind;
  steps: Step[];
  array?: ArrayMeta;
  graph?: GraphMeta;
  entry?: { name: string; fid?: number; line?: number };
  complete: boolean;
  outcome?: string;
  events: number;
  gaps: number;
  problems: string[];
  /** M4 recognition summary (inspector); every entry is inferred */
  recognition?: { structures: { kind: string; oids: number[]; confidence: number; basis: string; why: string }[]; ops: number };
  /** structure scene only: panels the engine draws (scenes are served by engineOf(analysis)) */
  engine?: { panels: { id: string; kind: string; title: string; caption?: string }[]; width: number; height: number; steps: number };
  /** structure scene only: recognised ops not turned into steps because of the step cap */
  omitted?: number;
  /** Present when this Analysis was reduced from a legacy v0.x document, not IR v1 events. */
  legacy?: { version: string };
}

const SCALAR = new Set(["int", "str", "bool", "float", "none"]);
const isScalar = (v?: Value) => !!v && SCALAR.has(v.t);

function sourceLine(stream: IrStream, fid: number | undefined, line: number | undefined): string | null {
  if (!fid || !line) return null;
  const src = stream.sources.get(fid);
  if (!src?.text) return null;
  const lines = src.text.split("\n");
  return lines[line - 1] ?? null;
}

// ------------------------------------------------------------------ helpers
interface Scan {
  objects: Map<number, { kind: string; typeName: string; snapItems: Value[]; snapEntries: [Value, Value][] }>;
  muts: Map<number, { set: number; reorder: number; add: number; remove: number; other: number; addKeys: Value[]; removeKeys: Value[]; nonNum: boolean }>;
  entryFr?: number;
  entryArgs: Value[];
  entryName?: string;
  entryFid?: number;
  entryLine?: number;
  returnRef?: number;
}

function scan(events: IrEvent[]): Scan {
  const s: Scan = { objects: new Map(), muts: new Map(), entryArgs: [] };
  for (const e of events) {
    if (e.k === "obj.new") {
      s.objects.set(e.oid, { kind: e.snap.kind, typeName: e.type.name, snapItems: e.snap.items ?? [], snapEntries: e.snap.entries ?? [] });
    } else if (e.k === "obj.mut") {
      let m = s.muts.get(e.oid);
      if (!m) s.muts.set(e.oid, (m = { set: 0, reorder: 0, add: 0, remove: 0, other: 0, addKeys: [], removeKeys: [], nonNum: false }));
      if (e.v && (e.op === "set" || e.op === "insert" || e.op === "append") && e.v.t !== "int" && e.v.t !== "float") m.nonNum = true;
      if (e.op === "set") {
        m.set++;
        if (e.path && typeof e.path[0] !== "number") m.addKeys.push(e.path[0] as Value);
      } else if (e.op === "reorder") m.reorder++;
      else if (e.op === "swap") m.set += 2;
      else if (e.op === "insert" || e.op === "append" || e.op === "extend") {
        m.add++;
        if (e.v) m.addKeys.push(e.v);
      } else if (e.op === "delete" || e.op === "pop") {
        m.remove++;
        if (e.old) m.removeKeys.push(e.old);
      } else m.other++;
    } else if (e.k === "frame.enter" && s.entryFr === undefined) {
      s.entryFr = e.fr;
      s.entryArgs = (e.args ?? []).map((a) => a.v);
      s.entryName = e.fn.name;
      s.entryFid = e.fn.fid;
      s.entryLine = e.fn.line;
    } else if (e.k === "frame.exit" && e.fr === s.entryFr && e.how === "return" && e.v?.t === "ref") {
      s.returnRef = e.v.oid;
    }
  }
  return s;
}

function numericList(items: Value[]): boolean {
  return items.length >= 2 && items.every((v) => numeric(v) !== null && (v.t === "int" || v.t === "float"));
}

function findGraph(sc: Scan): number | null {
  const cands: number[] = [];
  for (const [oid, o] of sc.objects) {
    if (o.kind !== "dict" || o.snapEntries.length < 2) continue;
    const keys = new Set(o.snapEntries.map((e) => valueKey(e[0])));
    if (!o.snapEntries.every((e) => isScalar(e[0]))) continue;
    let ok = true;
    let edges = 0;
    for (const [, v] of o.snapEntries) {
      if (v.t !== "ref") { ok = false; break; }
      const child = sc.objects.get(v.oid);
      if (!child || !["list", "tuple", "set", "frozenset"].includes(child.kind)) { ok = false; break; }
      for (const it of child.snapItems) {
        if (!keys.has(valueKey(it))) { ok = false; break; }
        edges++;
      }
      if (!ok) break;
    }
    if (ok && edges > 0) cands.push(oid);
  }
  if (!cands.length) return null;
  const argRefs = new Set(sc.entryArgs.filter((v) => v.t === "ref").map((v) => (v as { oid: number }).oid));
  return cands.find((c) => argRefs.has(c)) ?? cands[0];
}

function findArray(sc: Scan): number | null {
  const argRefs = sc.entryArgs.filter((v) => v.t === "ref").map((v) => (v as { oid: number }).oid);
  let best: number | null = null;
  let bestScore = -1;
  for (const [oid, o] of sc.objects) {
    if (o.kind !== "list" || (o.snapItems.length > 0 && !numericList(o.snapItems))) continue;
    const m = sc.muts.get(oid);
    if (m?.nonNum) continue; // bars need numbers: a list that receives non-numbers is not an array scene
    const count = m ? m.set + m.reorder + m.add + m.remove + m.other : 0;
    const isArg = argRefs.includes(oid);
    if (!count && !(isArg && o.snapItems.length > 0)) continue;
    const score = count * 2 + (isArg ? 1 : 0);
    if (score > bestScore) {
      best = oid;
      bestScore = score;
    }
  }
  return best;
}

function nameOf(state: State, fr: number | undefined, oid: number): string | undefined {
  const frames = fr ? state.frames.filter((f) => f.fr === fr) : state.frames.slice().reverse();
  const order = frames.concat(state.frames.slice().reverse());
  for (const f of order) {
    for (const [k, v] of Object.entries(f.locals)) if (v.t === "ref" && v.oid === oid) return k;
  }
  // one hop: an attribute of a local object (`self.order`) or a str-keyed dict entry
  for (const f of order) {
    for (const [k, v] of Object.entries(f.locals)) {
      if (v.t !== "ref") continue;
      const o = state.objects.get(v.oid);
      if (!o || (o.kind !== "object" && o.kind !== "dict")) continue;
      for (const [ek, ev] of o.entries)
        if (ev.t === "ref" && ev.oid === oid && ek.t === "str")
          return o.kind === "object" ? `${k}.${ek.v}` : `${k}[${JSON.stringify(ek.v)}]`;
    }
  }
  return undefined;
}

function currentLine(state: State, fr?: number): { fid?: number; line?: number } {
  const f = fr ? state.frames.find((x) => x.fr === fr) : state.frames[state.frames.length - 1];
  return f ? { fid: f.fid, line: f.line } : {};
}

// ------------------------------------------------------------------ compare inference
const CMP_RE = /^(.*?)\s*(<=|>=|==|!=|<|>)\s*(.*?)$/;

interface Operand { index?: number; value: number; text: string }

function evalIndex(expr: string, locals: Record<string, Value>): number | null {
  const toks = expr.replace(/\s+/g, "").match(/[A-Za-z_][A-Za-z_0-9]*|\d+|[+-]/g);
  if (!toks || toks.join("") !== expr.replace(/\s+/g, "")) return null;
  let total = 0;
  let sign = 1;
  let expectTerm = true;
  for (const t of toks) {
    if (t === "+" || t === "-") {
      if (expectTerm && t === "-") { sign = -sign; continue; }
      if (expectTerm) return null;
      sign = t === "+" ? 1 : -1;
      expectTerm = true;
      continue;
    }
    if (!expectTerm) return null;
    let v: number | null;
    if (/^\d+$/.test(t)) v = Number(t);
    else {
      const lv = locals[t];
      v = lv && lv.t === "int" && "v" in lv ? lv.v : null;
    }
    if (v === null) return null;
    total += sign * v;
    sign = 1;
    expectTerm = false;
  }
  return expectTerm ? null : total;
}

function parseOperand(text: string, arrNames: Set<string>, arr: number[], locals: Record<string, Value>): Operand | null {
  const t = text.trim();
  const m = /^([A-Za-z_][A-Za-z_0-9]*)\s*\[(.+)\]$/.exec(t);
  if (m) {
    if (!arrNames.has(m[1])) return null;
    let idx = evalIndex(m[2], locals);
    if (idx === null) return null;
    if (idx < 0) idx += arr.length;
    if (idx < 0 || idx >= arr.length) return null;
    return { index: idx, value: arr[idx], text: t };
  }
  if (/^-?\d+(\.\d+)?$/.test(t)) return { value: Number(t), text: t };
  if (/^[A-Za-z_][A-Za-z_0-9]*$/.test(t)) {
    const lv = locals[t];
    const n = numeric(lv);
    if (n === null || !lv || (lv.t !== "int" && lv.t !== "float")) return null;
    return { value: n, text: t };
  }
  return null;
}

function cmp(op: string, a: number, b: number): boolean {
  switch (op) {
    case "<": return a < b;
    case "<=": return a <= b;
    case ">": return a > b;
    case ">=": return a >= b;
    case "==": return a === b;
    default: return a !== b;
  }
}

function inferCompare(lineText: string, arrNames: Set<string>, arr: number[], locals: Record<string, Value>) {
  let s = lineText.replace(/#.*$/, "").trim();
  const kw = /^(if|elif|while)\s+(.*?):?\s*$/.exec(s);
  if (!kw) return null;
  s = kw[2].replace(/:$/, "").trim();
  if (/\b(and|or|not|in|is)\b/.test(s) || /[()]/.test(s.replace(/\[[^\]]*\]/g, ""))) return null;
  if ((s.match(/<=|>=|==|!=|<|>/g) ?? []).length !== 1) return null;
  const m = CMP_RE.exec(s);
  if (!m) return null;
  const l = parseOperand(m[1], arrNames, arr, locals);
  const r = parseOperand(m[3], arrNames, arr, locals);
  if (!l || !r || (l.index === undefined && r.index === undefined)) return null;
  return { op: m[2], l, r };
}

// ------------------------------------------------------------------ array scene
const MAX_ARRAY_STEPS = 20000;
function analyseArray(stream: IrStream, sc: Scan, oid: number): { steps: ArrayStep[]; meta: ArrayMeta } {
  const events = stream.events;
  const state = emptyState();
  const steps: ArrayStep[] = [];
  const init = sc.objects.get(oid)!;
  const initial = init.snapItems.map((v) => numeric(v) ?? 0);
  const labels = init.snapItems.map((v) => display(v));
  let arr = initial.slice();
  let structural = false;
  let orderMut = false; // in-place set/swap/delete, not appends of a result list
  const touched: number[][] = [];
  const lastLineSeq = new Map<number, number>();

  const cursorNames = discoverCursors(events, stream.sources.values(), initial.length);
  const targets = cursorTargets(stream.sources.values());
  const push = (s: Omit<ArrayStep, "i" | "scene" | "p">) => {
    // a cursor that indexes some other sequence (left[i]) is not drawn on this one
    let names = cursorNames;
    if (names.length) {
      const bound = new Set<string>();
      for (const f of state.frames) for (const [n, v] of Object.entries(f.locals)) if (v.t === "ref" && v.oid === oid) bound.add(n);
      if (bound.size) names = names.filter((n) => { const t = targets.get(n); return !t || [...bound].some((b) => t.has(b)); });
    }
    const cursors = names.length ? cursorsAt(state.frames as never, names, arr.length) : undefined;
    steps.push({ ...s, ...(cursors && Object.keys(cursors).length ? { cursors } : {}), i: steps.length, scene: "array", p: "inferred" as StepProvenance });
  };
  push({ tone: "start", confidence: 1, evidence: [], seq: 0, sentence: `Start · ${initial.length} values`, active: [] });
  touched.push([]);

  for (let k = 0; k < events.length; k++) {
    const e = events[k];
    if (steps.length >= MAX_ARRAY_STEPS) {
      // same contract as the engine's step cap: say so, keep the events and inspector complete
      push({ tone: "gap", confidence: 1, evidence: [], seq: e.seq, sentence: `${events.length - k} further events are not drawn (step cap of ${MAX_ARRAY_STEPS}); the inspector still has them`, active: [] });
      break;
    }
    // capture pre-state info for compares (state before this event)
    if (e.k === "line") lastLineSeq.set(e.fr, e.seq);
    if (e.k === "branch") {
      const f = state.frames.find((x) => x.fr === e.fr);
      const ji = (e.x as { py?: { jump_if?: boolean } } | undefined)?.py?.jump_if;
      const text = sourceLine(stream, e.loc.f, e.loc.l);
      if (f && text && typeof ji === "boolean" && (e.dir === "taken" || e.dir === "not_taken")) {
        const names = new Set(Object.entries(f.locals).filter(([, v]) => v.t === "ref" && v.oid === oid).map(([n]) => n));
        const c = names.size ? inferCompare(text, names, arr, f.locals) : null;
        if (c) {
          const truth = e.dir === "taken" ? ji : !ji;
          if (cmp(c.op, c.l.value, c.r.value) === truth) {
            const idx = [c.l.index, c.r.index].filter((x): x is number => x !== undefined);
            const lv = c.l.index !== undefined ? labels[c.l.index] ?? String(c.l.value) : String(c.l.value);
            const rv = c.r.index !== undefined ? labels[c.r.index] ?? String(c.r.value) : String(c.r.value);
            push({
              tone: "compare", confidence: 0.9, evidence: [lastLineSeq.get(e.fr) ?? e.seq, e.seq].filter((x, i, a) => a.indexOf(x) === i),
              seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l,
              sentence: `Compare ${lv} ${c.op} ${rv} · ${truth ? "true" : "false"}`, active: idx, result: truth,
            });
            touched.push([]);
          }
        }
      }
    }
    if (e.k === "obj.mut" && e.oid === oid) {
      // group consecutive mutations of this list from the same line execution
      const group: Extract<IrEvent, { k: "obj.mut" }>[] = [e];
      while (k + 1 < events.length) {
        const n = events[k + 1];
        if (n.k === "obj.mut" && n.oid === oid && n.fr === e.fr && n.loc?.l === e.loc?.l) {
          group.push(n);
          k++;
        } else break;
      }
      for (const g of group) apply(state, g);
      const fr = e.fr;
      const base = { fr, fid: e.loc?.f, line: e.loc?.l, evidence: group.map((g) => g.seq), seq: group[group.length - 1].seq };
      if (group.length === 1 && group[0].op === "swap") {
        const g = group[0];
        const i = g.path![0] as number;
        const j = g.path![1] as number;
        const li = labels[i];
        const lj = labels[j];
        [arr[i], arr[j]] = [arr[j], arr[i]];
        [labels[i], labels[j]] = [labels[j], labels[i]];
        orderMut = true;
        push({ ...base, tone: "swap", confidence: 0.95, sentence: `Swap ${li} and ${lj}`, delta: { type: "swap", i, j }, active: [i, j], arc: [i, j] });
        touched.push([i, j]);
        continue;
      }
      const sets = group.filter((g) => g.op === "set");
      if (sets.length === 2 && group.length === 2) {
        const [a, b] = sets;
        const i = a.path![0] as number;
        const j = b.path![0] as number;
        if (valueKey(a.v) === valueKey(b.old) && valueKey(b.v) === valueKey(a.old) && i !== j) {
          const li = labels[i];
          const lj = labels[j];
          [arr[i], arr[j]] = [arr[j], arr[i]];
          [labels[i], labels[j]] = [labels[j], labels[i]];
          orderMut = true;
          push({ ...base, tone: "swap", confidence: 0.95, sentence: `Swap ${li} and ${lj}`, delta: { type: "swap", i, j }, active: [i, j], arc: [i, j] });
          touched.push([i, j]);
          continue;
        }
      }
      // Structure-detail traces have no `line` events, so one group can hold thousands of mutations from
      // the same loop line: each exchange is still its own step.
      for (let q = 0; q < group.length; q++) {
        const g = group[q];
        const gb = { ...base, evidence: [g.seq], seq: g.seq };
        const idx = typeof g.path?.[0] === "number" ? (g.path[0] as number) : -1;
        const swapAt = (i: number, j: number, ev: number[]) => {
          const li = labels[i], lj = labels[j];
          [arr[i], arr[j]] = [arr[j], arr[i]];
          [labels[i], labels[j]] = [labels[j], labels[i]];
          orderMut = true;
          push({ ...gb, evidence: ev, seq: ev[ev.length - 1], tone: "swap", confidence: 0.95, sentence: `Swap ${li} and ${lj}`, delta: { type: "swap", i, j }, active: [i, j], arc: [i, j] });
          touched.push([i, j]);
        };
        if (g.op === "swap" && typeof g.path?.[0] === "number" && typeof g.path?.[1] === "number") {
          swapAt(g.path[0] as number, g.path[1] as number, [g.seq]);
          continue;
        }
        const nx = group[q + 1];
        if (g.op === "set" && nx && nx.op === "set" && idx >= 0 && typeof nx.path?.[0] === "number" && nx.path[0] !== idx
            && valueKey(g.v) === valueKey(nx.old) && valueKey(nx.v) === valueKey(g.old)) {
          swapAt(idx, nx.path[0] as number, [g.seq, nx.seq]);
          q++;
          continue;
        }
        if (g.op === "set" && idx >= 0) {
          const val = numeric(g.v) ?? 0;
          const was = labels[idx];
          arr[idx] = val;
          labels[idx] = display(g.v);
          push({ ...gb, tone: "write", confidence: 0.95, sentence: `Write ${labels[idx]} at index ${idx} (was ${was})`, delta: { type: "set", index: idx, value: val, label: labels[idx] }, active: [idx] });
          touched.push([idx]);
        } else if (g.op === "reorder" && g.perm) {
          const perm = g.perm;
          const oldArr = arr.slice();
          const oldLab = labels.slice();
          arr = perm.map((p) => oldArr[p]);
          for (let q = 0; q < perm.length; q++) labels[q] = oldLab[perm[q]];
          const moved = perm.map((p, q) => (p !== q ? q : -1)).filter((q) => q >= 0);
          const reversed = perm.every((p, q) => p === perm.length - 1 - q);
          push({ ...gb, tone: "structure", confidence: 0.9, sentence: reversed ? `Reverse the list in place` : `Reorder ${moved.length} elements in place`, delta: { type: "perm", perm }, active: moved });
          touched.push(moved);
        } else if ((g.op === "insert" || g.op === "append") && idx >= 0) {
          const val = numeric(g.v) ?? 0;
          arr.splice(idx, 0, val);
          labels.splice(idx, 0, display(g.v));
          structural = true;
          push({ ...gb, tone: "structure", confidence: 0.95, sentence: g.op === "append" ? `Append ${display(g.v)}` : `Insert ${display(g.v)} at index ${idx}`, delta: { type: "insert", index: idx, value: val, label: display(g.v) }, active: [idx] });
          touched.push([]);
        } else if ((g.op === "delete" || g.op === "pop") && idx >= 0) {
          const lab = labels[idx];
          arr.splice(idx, 1);
          labels.splice(idx, 1);
          structural = true;
          push({ ...gb, tone: "structure", confidence: 0.95, sentence: `Remove ${lab} from index ${idx}`, delta: { type: "remove", index: idx }, active: [] });
          touched.push([]);
        } else if (g.op === "replace" && g.snap) {
          arr = (g.snap.items ?? []).map((v) => numeric(v) ?? 0);
          labels.splice(0, labels.length, ...(g.snap.items ?? []).map((v) => display(v)));
          structural = true;
          push({ ...gb, tone: "structure", confidence: 0.8, sentence: `Replace contents (${arr.length} values)`, delta: { type: "replace", values: arr.slice(), labels: labels.slice() }, active: [] });
          touched.push([]);
        }
      }
      continue;
    }
    const exitLoc = e.k === "frame.exit" ? currentLine(state, e.fr) : null;
    apply(state, e);
    if (e.k === "frame.exit" && e.fr === sc.entryFr && e.how !== "yield") {
      const sorted = arr.every((v, q) => q === 0 || arr[q - 1] <= v);
      const returnsList = e.v?.t === "ref" && e.v.oid === oid;
      const seenOrder = orderMut || steps.some((st) => st.tone === "swap" || st.tone === "write" || (st.delta && (st.delta as {type?:string}).type === "swap"));
      const claimSorted = sorted && seenOrder;
      push({
        tone: "done", confidence: 0.9, evidence: [e.seq], seq: e.seq, fr: e.fr,
        ...(exitLoc ?? {}),
        sentence: e.how === "unwind" ? "Exception left the function" : claimSorted && returnsList ? "Done · list is sorted" : claimSorted ? "Done · list is sorted in place" : "Done",
        active: [],
      });
      touched.push([]);
    }
  }
  const sortedAtEnd = arr.every((v, q) => q === 0 || arr[q - 1] <= v);
  let settledFrom: number[] | null = null;
  if (stream.complete && sortedAtEnd && !structural) {
    settledFrom = new Array(arr.length).fill(0);
    touched.forEach((t, si) => t.forEach((q) => (settledFrom![q] = si)));
  }
  return { steps, meta: { oid, initial, labels: init.snapItems.map((v) => display(v)), settledFrom, sortedAtEnd } };
}

// ------------------------------------------------------------------ graph scene
function analyseGraph(stream: IrStream, sc: Scan, gid: number): { steps: GraphStep[]; meta: GraphMeta } {
  const events = stream.events;
  const g = sc.objects.get(gid)!;
  const nodes = g.snapEntries.map(([k]) => ({ key: valueKey(k), label: display(k) }));
  const nodeSet = new Set(nodes.map((n) => n.key));
  const labelOf = new Map(nodes.map((n) => [n.key, n.label]));
  const adj = new Map<string, string[]>();
  const children = new Set<number>();
  const edgeSet = new Set<string>();
  const edges: [string, string][] = [];
  let directed = false;
  for (const [k, v] of g.snapEntries) {
    const child = sc.objects.get((v as { oid: number }).oid)!;
    children.add((v as { oid: number }).oid);
    const a = valueKey(k);
    const list = child.snapItems.map((x) => valueKey(x));
    adj.set(a, list);
  }
  for (const [a, list] of adj) {
    for (const b of list) {
      const back = adj.get(b)?.includes(a);
      if (!back) directed = true;
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!edgeSet.has(id)) {
        edgeSet.add(id);
        edges.push([a, b]);
      }
    }
  }
  // choose frontier (list/deque with removals of node keys) and visited (set/dict with node-key inserts)
  let frontierOid: number | undefined;
  let visitedOid: number | undefined;
  let bestF = 0;
  let bestV = 0;
  for (const [oid, m] of sc.muts) {
    if (oid === gid || children.has(oid)) continue;
    const o = sc.objects.get(oid);
    if (!o) continue;
    const adds = m.addKeys.filter((v) => nodeSet.has(valueKey(v))).length;
    const rems = m.removeKeys.filter((v) => nodeSet.has(valueKey(v))).length;
    if (o.kind === "list" && rems > 0 && adds + rems > bestF) {
      bestF = adds + rems;
      frontierOid = oid;
    }
    if ((o.kind === "set" || o.kind === "dict") && adds > bestV) {
      bestV = adds;
      visitedOid = oid;
    }
  }
  const state = emptyState();
  const steps: GraphStep[] = [];
  let current: string | null = null;
  const tree: [string, string][] = [];
  const treeSeen = new Set<string>();
  let trail: string[] = [];
  let trailOid: number | undefined;

  const keysOf = (oid: number | undefined): string[] => {
    if (oid === undefined) return [];
    const o = state.objects.get(oid);
    if (!o) return [];
    const raw = o.kind === "dict" ? o.entries.map((e) => e[0]) : o.items;
    return raw.map((v) => valueKey(v)).filter((k) => nodeSet.has(k));
  };
  const push = (s: Pick<GraphStep, "tone" | "confidence" | "evidence" | "seq" | "sentence"> & Partial<GraphStep>) => {
    const loc = s.line ? { fid: s.fid, line: s.line } : currentLine(state, s.fr);
    steps.push({
      i: steps.length, scene: "graph", p: "inferred" as StepProvenance, fr: s.fr, fid: loc.fid, line: loc.line,
      frontier: keysOf(frontierOid), visited: keysOf(visitedOid), current, tree: tree.slice(), trail: trail.slice(),
      ...s,
    } as GraphStep);
  };
  push({ tone: "start", confidence: 1, evidence: [], seq: 0, sentence: `Graph · ${nodes.length} nodes, ${edges.length} edges` });

  const addTree = (a: string, b: string) => {
    const id = `${a}>${b}`;
    if (treeSeen.has(id) || !nodeSet.has(a) || !nodeSet.has(b)) return;
    treeSeen.add(id);
    tree.push([a, b]);
  };
  let pendingDiscover: { key: string; seq: number; fr?: number; line?: number; fid?: number } | null = null;
  const flushDiscover = () => {
    if (!pendingDiscover) return;
    const d = pendingDiscover;
    pendingDiscover = null;
    push({ tone: "discover", confidence: 0.8, evidence: [d.seq], seq: d.seq, fr: d.fr, fid: d.fid, line: d.line,
      sentence: `Mark ${labelOf.get(d.key)} as discovered`, focus: d.key });
  };

  for (const e of events) {
    const before = e.k === "obj.mut" ? state.objects.get(e.oid) : undefined;
    const exitLoc = e.k === "frame.exit" ? currentLine(state, e.fr) : null;
    const prevFrontier = e.k === "obj.mut" && e.oid === frontierOid ? keysOf(frontierOid) : null;
    apply(state, e);
    if (e.k === "obj.mut") {
      const loc = { fr: e.fr, fid: e.loc?.f, line: e.loc?.l };
      if (e.oid === visitedOid) {
        const key = e.op === "set" ? valueKey(e.path?.[0] as Value) : e.op === "insert" ? valueKey(e.v) : null;
        if (key && nodeSet.has(key)) {
          flushDiscover();
          if (e.op === "set" && e.v && nodeSet.has(valueKey(e.v))) addTree(valueKey(e.v), key);
          else if (current && current !== key) addTree(current, key);
          pendingDiscover = { key, seq: e.seq, ...loc };
          continue;
        }
      }
      if (e.oid === frontierOid && prevFrontier) {
        if ((e.op === "append" || e.op === "insert") && e.v && nodeSet.has(valueKey(e.v))) {
          const key = valueKey(e.v);
          if (pendingDiscover && pendingDiscover.key === key) {
            const d = pendingDiscover;
            pendingDiscover = null;
            const from = tree.find((t) => t[1] === key)?.[0];
            push({ tone: "discover", confidence: 0.85, evidence: [d.seq, e.seq], seq: e.seq, ...loc, focus: key,
              focusEdge: from ? [from, key] : undefined,
              sentence: from ? `Discover ${labelOf.get(key)} from ${labelOf.get(from)} · enqueue` : `Enqueue ${labelOf.get(key)}` });
          } else {
            flushDiscover();
            push({ tone: "discover", confidence: 0.85, evidence: [e.seq], seq: e.seq, ...loc, focus: key, sentence: `Add ${labelOf.get(key)} to the frontier` });
          }
          continue;
        }
        if ((e.op === "delete" || e.op === "pop") && e.old && nodeSet.has(valueKey(e.old))) {
          flushDiscover();
          const key = valueKey(e.old);
          const idx = typeof e.path?.[0] === "number" ? (e.path[0] as number) : -1;
          const front = idx === 0;
          current = key;
          push({ tone: "visit", confidence: 0.85, evidence: [e.seq], seq: e.seq, ...loc, focus: key,
            sentence: front ? `Dequeue ${labelOf.get(key)} and visit it` : `Pop ${labelOf.get(key)} and visit it` });
          continue;
        }
      }
      // trail: other lists that collect node keys (e.g. a path being built)
      if (before && before.kind === "list" && e.oid !== frontierOid && !children.has(e.oid) && e.oid !== gid) {
        if ((e.op === "append" || e.op === "insert") && e.v && nodeSet.has(valueKey(e.v))) {
          if (trailOid === undefined || trailOid === e.oid) {
            flushDiscover();
            trailOid = e.oid;
            trail = keysOf(e.oid);
            const nm = nameOf(state, e.fr, e.oid);
            push({ tone: "path", confidence: 0.75, evidence: [e.seq], seq: e.seq, ...loc, focus: valueKey(e.v),
              sentence: `Add ${display(e.v)} to ${nm ?? "the result"}` });
          }
          continue;
        }
        if (e.op === "reorder" && e.oid === trailOid) {
          flushDiscover();
          trail = keysOf(e.oid);
          const nm = nameOf(state, e.fr, e.oid);
          const perm = e.perm ?? [];
          const rev = perm.length > 1 && perm.every((p, q) => p === perm.length - 1 - q);
          push({ tone: "path", confidence: 0.75, evidence: [e.seq], seq: e.seq, ...loc,
            sentence: rev ? `Reverse ${nm ?? "the result"} · ${trail.map((k) => labelOf.get(k)).join(" → ")}` : `Reorder ${nm ?? "the result"} (${trail.length} nodes)` });
          continue;
        }
      }
    } else if (e.k === "var.set" && current && e.v && nodeSet.has(valueKey(e.v)) && e.fr !== undefined) {
      const key = valueKey(e.v);
      const text = sourceLine(stream, e.loc?.f, e.loc?.l)?.trim() ?? "";
      // only a loop variable stepping through the current node's adjacency (source shape, not names)
      if (key !== current && text.startsWith("for ") && (adj.get(current) ?? []).includes(key)) {
        flushDiscover();
        const known = keysOf(visitedOid).includes(key) || keysOf(frontierOid).includes(key);
        push({ tone: "look", confidence: 0.7, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: e.loc?.f, line: e.loc?.l, focus: key,
          focusEdge: [current, key], sentence: `Look at neighbour ${labelOf.get(key)} of ${labelOf.get(current)}${known ? " · already discovered" : ""}` });
      }
    } else if (e.k === "frame.exit" && e.fr === sc.entryFr && e.how !== "yield") {
      flushDiscover();
      let sentence = e.how === "unwind" ? "Exception left the function" : "Done";
      if (e.v?.t === "ref") {
        const o = state.objects.get(e.v.oid);
        const ks = o && o.kind === "list" ? o.items.map((v) => valueKey(v)) : [];
        if (ks.length && ks.every((k) => nodeSet.has(k))) {
          trail = ks;
          const isPath = ks.every((k, q) => q === 0 || (adj.get(ks[q - 1]) ?? []).includes(k) || (adj.get(k) ?? []).includes(ks[q - 1]));
          sentence = isPath
            ? `Done · path ${labelOf.get(ks[0])} → ${labelOf.get(ks[ks.length - 1])} (${ks.length} nodes)`
            : `Done · returned ${ks.length} nodes`;
        }
      }
      current = null;
      push({ tone: "done", confidence: 0.9, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: exitLoc?.fid, line: exitLoc?.line, sentence });
    }
  }
  flushDiscover();
  return { steps, meta: { oid: gid, nodes, edges, directed, frontierOid, visitedOid } };
}

// ------------------------------------------------------------------ generic scene
/** Short, display-only preview of a value using the reconstructed object state. */
function preview(state: State, v: Value | undefined, depth = 0): string {
  if (!v) return "?";
  if (v.t !== "ref") return display(v);
  const o = state.objects.get(v.oid);
  if (!o) return "object";
  if (o.kind === "object") {
    const tn = o.type?.name ?? "object";
    if (depth > 1) return `${tn}(…)`;
    const parts = o.entries.slice(0, 3).map(([k, x]) => `${k.t === "str" ? k.v : "?"}=${preview(state, x, depth + 1)}`);
    return `${tn}(${parts.join(", ")}${o.entries.length > 3 ? ", …" : ""})`;
  }
  if (depth > 1) return o.kind === "dict" ? "{…}" : o.type?.name === "tuple" ? "(…)" : "[…]";
  if (o.kind === "dict") {
    const parts = o.entries.slice(0, 4).map(([k, x]) => `${preview(state, k, depth + 1)}: ${preview(state, x, depth + 1)}`);
    return `{${parts.join(", ")}${o.entries.length > 4 ? ", …" : ""}}`;
  }
  const parts = o.items.slice(0, 5).map((x) => preview(state, x, depth + 1));
  const more = o.items.length > 5 ? ", …" : "";
  const tn = o.type?.name;
  if (tn === "tuple") return `(${parts.join(", ")}${o.items.length === 1 ? "," : ""}${more})`;
  if (tn === "set" || tn === "frozenset") return o.items.length ? `{${parts.join(", ")}${more}}` : "set()";
  return `[${parts.join(", ")}${more}]`;
}

/** A returned object that is held by a local of the exiting frame is named by
 * that local (display only; identity decides, never the name). */
function describeReturn(state: State, v: Value, locals: Record<string, Value> | undefined): string {
  const byOid = new Map<number, string>();
  for (const [k, x] of Object.entries(locals ?? {})) if (x.t === "ref" && !byOid.has(x.oid)) byOid.set(x.oid, k);
  const one = (x: Value): string => {
    if (x.t === "ref" && byOid.has(x.oid)) {
      const o = state.objects.get(x.oid);
      if (o?.kind === "object") return `${byOid.get(x.oid)} (${o.type?.name ?? "object"} object)`;
      const n = o ? (o.kind === "dict" ? o.entries.length : o.items.length) : 0;
      return `${byOid.get(x.oid)} (${o?.type?.name ?? o?.kind ?? "object"} of ${n})`;
    }
    return preview(state, x);
  };
  if (v.t === "ref") {
    const o = state.objects.get(v.oid);
    if (o && o.type?.name === "tuple" && !byOid.has(v.oid) && o.items.length <= 4) return o.items.map(one).join(" and ");
  }
  return one(v);
}

/** The generic (fallback) narration, available for any trace. */
export function analyseGeneric(stream: IrStream): GenericStep[] {
  const steps: GenericStep[] = [];
  const state = emptyState();
  steps.push({ i: 0, scene: "generic", tone: "start", p: "inferred" as StepProvenance, confidence: 1, evidence: [], seq: 0, sentence: "Start" });
  for (const e of stream.events) {
    const exiting = e.k === "frame.exit" ? state.frames[state.frames.length - 1]?.locals : undefined;
    apply(state, e);
    let sentence: string | null = null;
    let label = "Step";
    if (e.k === "var.set") { sentence = `${e.name} = ${preview(state, e.v)}`; label = "Assign variable"; }
    else if (e.k === "obj.mut") {
      const who = nameOf(state, e.fr, e.oid) ?? "an object";
      const val = e.v ? preview(state, e.v) : "";
      const p0 = e.path?.[0];
      const sub = p0 === undefined ? "" : typeof p0 === "number" ? String(p0) : preview(state, p0 as Value);
      sentence =
        e.op === "append" ? `Append ${val} to ${who}` :
        e.op === "set" && sub ? `Set ${who}[${sub}] = ${val}` :
        e.op === "attr.set" && p0 && typeof p0 !== "number" && (p0 as Value).t === "str" ? `Set ${who}.${(p0 as { v: string }).v} = ${val}` :
        e.op === "attr.del" && p0 && typeof p0 !== "number" && (p0 as Value).t === "str" ? `Delete ${who}.${(p0 as { v: string }).v}` :
        e.op === "insert" ? `Insert ${val} into ${who}` :
        e.op === "delete" || e.op === "pop" ? `Remove from ${who}` :
        `${who}: ${e.op}${val ? " " + val : ""}`;
      label = ({ append: "Append", set: "Update item", "attr.set": "Set attribute", "attr.del": "Delete attribute", insert: "Insert",
        delete: "Remove", pop: "Remove", extend: "Extend", add: "Add to set", discard: "Remove from set", clear: "Clear",
        reorder: "Reorder", replace: "Replace contents" } as Record<string, string>)[e.op] ?? "Mutate";
    } else if (e.k === "frame.enter") {
      label = "Call";
      const args = (e.args ?? []).slice(0, 3).map((a) => `${a.name}=${preview(state, a.v)}`).join(", ");
      sentence = `Call ${e.fn.name}(${args})`;
    } else if (e.k === "frame.exit" && e.how === "return") {
      sentence = `Return ${e.v ? describeReturn(state, e.v, exiting) : ""}`.trim();
      label = "Return";
    }
    if (sentence) {
      const fr = (e as { fr?: number }).fr;
      steps.push({ i: steps.length, scene: "generic", tone: "note", label, p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq, fr,
        ...(e.loc ? { fid: e.loc.f, line: e.loc.l } : currentLine(state, fr)), sentence });
    }
    if (steps.length > 50_000) break;
  }
  return steps;
}

/**
 * Terminal evidence common to every scene: an exception that escaped the
 * traced function, or a recording gap (limit, tracer error). Appended as a
 * final step that keeps the last scene state so it stays inspectable.
 */
function terminalSteps(stream: IrStream, steps: Step[]): void {
  const failed = stream.end?.outcome === "exception" || stream.end?.outcome === "timeout";
  if (failed && steps.length > 1 && steps[steps.length - 1].tone === "done") steps.pop(); // replaced by the error step
  const last = steps[steps.length - 1];
  if (!last) return;
  const carry = (): Step => {
    const c = { ...last } as Step & { delta?: unknown; arc?: unknown; focusEdge?: unknown; result?: unknown };
    delete c.delta;
    delete c.arc;
    delete c.focusEdge;
    delete c.result;
    if (c.scene === "array") (c as ArrayStep).active = [];
    return c;
  };
  const PROGRAM = new Set(["frame.enter", "frame.exit", "obj.new", "obj.mut", "var.set", "var.del", "line", "exc.raise", "exc.handled"]);
  for (const e of stream.events) {
    if (e.k !== "gap") continue;
    const why = e.reason.replace(/_/g, " ");
    // Evidence-based: if program events were still recorded after the gap, recording
    // only lost some detail (e.g. a limit degraded line events); otherwise it stopped.
    const partial = stream.events.some((x) => x.seq > e.seq && PROGRAM.has(x.k));
    if (!partial) {
      steps.push({ ...carry(), i: steps.length, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq,
        sentence: `Recording stopped (${why}); the program kept running` });
      continue;
    }
    const at = steps.findIndex((s) => s.seq > e.seq);
    const pos = at < 0 ? steps.length : at;
    const prev = steps[Math.max(0, pos - 1)];
    const c = { ...prev } as Step & { delta?: unknown; arc?: unknown; focusEdge?: unknown; result?: unknown };
    delete c.delta; delete c.arc; delete c.focusEdge; delete c.result;
    if (c.scene === "array") (c as ArrayStep).active = [];
    const lost = e.scope === "events" ? "Line-by-line detail" : `Some ${e.scope}`;
    steps.splice(pos, 0, { ...c, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq,
      sentence: `${lost} no longer recorded (${why}); data changes are still recorded` });
    steps.forEach((s, i) => { s.i = i; });
  }
  const end = stream.end;
  if (end?.outcome !== "exception" && end?.outcome !== "timeout") return;
  let exc = null as (IrEvent & { k: "exc.raise"; fr?: number; exc: { type: string; args?: Value[] } }) | null;
  let exit: IrEvent | null = null;
  for (const e of stream.events) {
    if (e.k === "exc.raise") exc = e as typeof exc;
    if (e.k === "frame.exit" && e.how === "unwind") exit = e;
  }
  const name = exc?.exc.type ?? (end.outcome === "timeout" ? "TraceTimeout" : "Exception");
  const arg0 = exc?.exc.args?.[0];
  const msg = arg0 && arg0.t === "str" ? `: ${arg0.v}` : "";
  const ev = [exc?.seq, exit?.seq].filter((q): q is number => typeof q === "number");
  let fault: Fault | null = null;
  if (exc?.loc) {
    const text = stream.sources.get(exc.loc.f)?.text;
    const line = text?.replace(/\r\n?/g, "\n").split("\n")[exc.loc.l - 1];
    try {
      fault = findFault(name, line, exc.loc.c, exc.loc.ec, new Replay(stream.events).seek(exc.seq), exc.fr);
    } catch {
      fault = null; // failure evidence is optional; never break the analysis
    }
  }
  steps.push({ ...carry(), i: steps.length, tone: "error", p: "inferred" as StepProvenance, confidence: 1, evidence: ev.length ? ev : [end.seq],
    seq: exc?.seq ?? end.seq, fid: exc?.loc?.f ?? last.fid, line: exc?.loc?.l ?? last.line,
    sentence: `${name}${msg}${exc?.loc ? ` · line ${exc.loc.l}` : ""}`, ...(fault ? { fault } : {}) });
}

export function analyse(stream: IrStream): Analysis {
  let rec: Recognition | null = null;
  try {
    rec = recognize(stream);
  } catch {
    rec = null; // recognition is optional; the evidence scenes never depend on it
  }
  const a = analyseScenes(stream, rec);
  terminalSteps(stream, a.steps);
  assignProvenance(stream, a.steps);
  if (rec) {
    attachOps(a.steps, rec);
    a.recognition = { structures: rec.structures.map((x) => ({ kind: x.kind, oids: x.oids, confidence: x.confidence, basis: x.basis, why: x.why })), ops: rec.ops.length };
  }
  return a;
}

/** Give each step the recognised ops that share its evidence (inspector only, max 6). */
function attachOps(steps: Step[], rec: Recognition): void {
  const bySeq = new Map<number, Recognition["ops"]>();
  for (const o of rec.ops) for (const q of o.evidence) {
    const l = bySeq.get(q);
    if (l) l.push(o); else bySeq.set(q, [o]);
  }
  for (const s of steps) {
    if (s.ops) continue;
    const got = new Set<Recognition["ops"][number]>();
    for (const q of s.evidence) for (const o of bySeq.get(q) ?? []) if (got.size < 6) got.add(o);
    if (got.size) s.ops = [...got].map(opRef);
  }
}

/** Tones whose sentence interprets a container's ROLE (frontier, visited,
 * parent/path). The mutation is reconstructed; the role is a hypothesis. */
const ROLE_TONES: ReadonlySet<Tone> = new Set<Tone>(["visit", "discover", "path"]);
const RANK: Record<StepProvenance, number> = { observed: 2, reconstructed: 1, inferred: 0 };

export function assignProvenance(stream: IrStream, steps: Step[]): void {
  const bySeq = new Map<number, IrEvent>();
  for (const e of stream.events) bySeq.set(e.seq, e);
  for (const s of steps) {
    let p: StepProvenance = "observed";
    const weaker = (q: StepProvenance) => { if (RANK[q] < RANK[p]) p = q; };
    for (const q of s.evidence) {
      const e = bySeq.get(q);
      if (!e) { weaker("inferred"); continue; }
      weaker(e.p === "observed" ? "observed" : e.p === "reconstructed" ? "reconstructed" : "inferred");
    }
    if (s.scene === "graph" && ROLE_TONES.has(s.tone)) weaker("inferred");
    // A structure-scene step names a recognised op: an interpretation of its evidence.
    // An error step is the exception itself, which was observed.
    if (s.scene === "structures" && s.ops?.length && s.tone !== "error") weaker("inferred");
    // Operand values / sortedness are read from replayed (reconstructed) state.
    if (s.scene === "array" && (s.tone === "compare" || s.tone === "done")) weaker("reconstructed");
    // A step with no evidence (only the synthetic start of a scene) claims nothing.
    s.p = p;
  }
}

/** Two indexes of one value: a character pair, or two slots of the same list. */
function paired(o: SemanticOpV1): boolean {
  if (o.targets.filter((t) => t.oid === STR_CELL && typeof t.path?.[0] === "number").length >= 2) return true;
  const n = new Map<number, number>();
  for (const t of o.targets) {
    if (t.oid < 0 || typeof t.path?.[0] !== "number") continue;
    n.set(t.oid, (n.get(t.oid) ?? 0) + 1);
  }
  for (const c of n.values()) if (c >= 2) return true;
  return false;
}

function analyseScenes(stream: IrStream, rec: Recognition | null): Analysis {
  const sc = scan(stream.events);
  const gaps = stream.events.filter((e) => e.k === "gap").length;
  const base = {
    cursors: discoverCursors(stream.events, stream.sources.values()),
    entry: sc.entryName ? { name: sc.entryName, fid: sc.entryFid, line: sc.entryLine } : undefined,
    complete: stream.complete,
    outcome: stream.end?.outcome,
    events: stream.events.length + (stream.header ? 1 : 0),
    gaps,
    problems: stream.problems.slice(),
  };
  const gid = findGraph(sc);
  // A graph walked with a recognised stack or heap is drawn by the engine (graph + frontier panels);
  // queue-driven walks keep the M2 graph scene. An array of adjacency rows is not a dict,
  // so findGraph misses it; the recogniser's graph is the same structure.
  const drives = (k: string) => !!rec?.structures.some((s) => s.kind === k && rec.ops.some((o) => o.op !== "read" && o.targets.some((t) => s.oids.includes(t.oid))));
  const listed = rec?.structures.find((s) => s.kind === "graph")?.oids[0];
  const withFrontier = gid ?? listed;
  if (withFrontier !== undefined && rec && (drives("stack") || drives("heap")) && !drives("queue")) {
    const built = engineScene(stream, rec, { graphOid: withFrontier });
    if (built) return { ...base, ...built };
  }
  if (gid !== null) {
    const { steps, meta } = analyseGraph(stream, sc, gid);
    return { ...base, scene: "graph", steps, graph: meta };
  }
  if (rec && wantsStructureScene(rec)) {
    const built = engineScene(stream, rec, {});
    if (built) return { ...base, ...built };
  }
  const aid = findArray(sc);
  if (aid !== null) {
    // A list next to a string argument (scan + hits) is the engine's string+array scene,
    // not the M2 array view. Programs without a list still fall through (generic stays generic).
    if (rec && streamHasString(stream.events)) {
      const built = engineScene(stream, rec, {});
      if (built) return { ...base, ...built };
    }
    // A second recognised structure (a list of objects, a dict, a set) is drawn
    // with the numeric array. One array alone keeps the array scene.
    if (rec && choosePanels(rec).length > 1) {
      const built = engineScene(stream, rec, {});
      if (built) return { ...base, ...built };
    }
    const { steps, meta } = analyseArray(stream, sc, aid);
    return { ...base, scene: "array", steps, array: meta };
  }
  // A string or pair of indexed slots compared against each other. The generic
  // scene only has the cursor, so the comparison itself never appears.
  if (rec && rec.ops.some((o) => o.op === "compare" && paired(o))) {
    const built = engineScene(stream, rec, {});
    if (built) return { ...base, ...built };
  }
  // recursion with nothing else to draw: the call stack is the structure
  if (rec?.structures.some((s) => s.kind === "call_tree")) {
    const built = engineScene(stream, rec, { callStack: true });
    if (built) return { ...base, ...built };
  }
  return { ...base, scene: "generic", steps: analyseGeneric(stream), series: numericSeries(stream.events) };
}

const ENGINES = new WeakMap<object, Engine>();
/** The engine that serves scenes for a structure-scene analysis (worker side; never serialised). */
export function engineOf(a: Analysis): Engine | undefined {
  return ENGINES.get(a.steps);
}


const PRIM_TONE: Record<string, Tone> = {
  none: "start", swap: "swap", move: "swap", compare: "compare", read: "look", write: "write", "cell-update": "write", visit: "visit",
  highlight: "done", pointer: "look", "frame-enter": "structure", "frame-exit": "structure", expand: "structure", collapse: "structure",
};

function engineScene(stream: IrStream, rec: Recognition, opts: { graphOid?: number; callStack?: boolean }): Pick<Analysis, "scene" | "steps" | "engine" | "omitted"> | null {
  const done = stream.complete && stream.end?.outcome === "return";
  const engine = new Engine(stream, rec, { ...opts, done });
  if (engine.steps.length < 2 || !engine.panels.length) return null;
  const steps: StructureStep[] = engine.steps.map((e: EngineStep) => ({
    i: e.i, scene: "structures", es: e.i, primitive: e.primitive, tone: PRIM_TONE[e.primitive] ?? "structure", p: "inferred", confidence: e.op?.confidence ?? 1,
    evidence: e.evidence.slice(), seq: e.seq, fr: e.op?.fr, fid: e.fid, line: e.line, sentence: e.sentence, label: e.label, ops: e.op ? [opRef(e.op)] : undefined,
  }));
  if (engine.omitted) {
    const last = steps[steps.length - 1];
    steps.push({ ...last, i: steps.length, tone: "gap", ops: undefined, label: "More", evidence: [], primitive: "none",
      sentence: `${engine.omitted} further steps are not drawn (step cap); the events and inspector still have them` });
  }
  ENGINES.set(steps, engine);
  return { scene: "structures", steps, omitted: engine.omitted || undefined,
    engine: { panels: engine.panels.map((p) => ({ id: p.id, kind: p.kind, title: p.title, caption: p.caption })), width: engine.width, height: engine.height, steps: engine.steps.length } };
}
