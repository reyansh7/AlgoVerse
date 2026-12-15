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
 * - Array scene: a numeric list that is mutated or read. Two reconstructed
 *   `set` writes on one line that exchange values become one `swap` step.
 *   A precise `compare` still requires one comparison whose operands replay
 *   to the observed branch. A compound condition keeps one step for the
 *   observed branch, without claiming each clause ran. Calls, returns and
 *   scalar assignments are steps too, so a read-only list still moves.
 * - Graph scene: a dict whose values are lists of its own keys (adjacency).
 *   Frontier / visited / current come from container mutations on node keys.
 * - Generic scene (fallback): variable and container changes.
 */
import { IrStream } from "./stream";
import { apply, display, emptyState, numeric, valueKey, type State } from "./replay";
import type { IrEvent, Value } from "./types";
import { findFault, type Fault } from "./fault";
import { Replay } from "./replay";
import { explainAssignment, recognize, type Recognition } from "./recognize";
import { assignsName, causalLoc } from "./attribution";
import { opRef, streamHasString, wantsStructureScene, choosePanels, type OpRef } from "./structures";
import { Engine, type EngineStep } from "./engine/engine";
import type { StepNote } from "./engine/note";
import { cursorsAt, cursorTargets, discoverCursors, discoverWindows } from "./cursors";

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
  /** Headline for the operation. Absent on a graph step, which uses its scene's own labels. */
  label?: string;
  /** User frames live at this step. `at` is the step where that invocation was entered. */
  frames?: { fr: number; name: string; line?: number; at: number }[];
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
  /** Scalar bindings and reads on this step. Names are the recorded locals. */
  note?: StepNote;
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
  /** Replay-derived values for this step. Empty when the frame had no bindings. */
  note?: StepNote;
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
  /** Evidence-backed index windows (slice / substring / while lo <= hi pairs). */
  windows?: [string, string][];
  scene: SceneKind;
  steps: Step[];
  array?: ArrayMeta;
  graph?: GraphMeta;
  /** ``moduleScope``: the entry is a script's top level, not a function. */
  entry?: { name: string; fid?: number; line?: number; moduleScope?: boolean };
  complete: boolean;
  outcome?: string;
  events: number;
  gaps: number;
  /** What each gap says was not recorded, without repeats. */
  gapDetails?: string[];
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
  objects: Map<number, { kind: string; typeName: string; snapItems: Value[]; snapEntries: [Value, Value][]; trunc?: boolean }>;
  muts: Map<number, { set: number; reorder: number; add: number; remove: number; other: number; addKeys: Value[]; removeKeys: Value[]; nonNum: boolean }>;
  entryFr?: number;
  entryArgs: Value[];
  /** Object ids passed into any frame, not only the first one entered. */
  argOids: Set<number>;
  entryName?: string;
  entryFid?: number;
  entryLine?: number;
  returnRef?: number;
}

/** For each event index, names (`fr:name`) that have a store before the next line/branch/exit. */
function buildNextStoreNameIndex(events: IrEvent[]): Array<Set<string>> {
  const out: Array<Set<string>> = new Array(events.length);
  const frontier = new Set<string>();
  const clearFr = (fr: number | undefined) => {
    if (fr === undefined) return;
    const prefix = `${fr}:`;
    for (const key of frontier) if (key.startsWith(prefix)) frontier.delete(key);
  };
  for (let i = events.length - 1; i >= 0; i--) {
    out[i] = new Set(frontier);
    const e = events[i];
    if (e.k === "line" || e.k === "branch" || e.k === "frame.exit") clearFr(e.fr);
    else if (e.k === "var.set" && e.fr !== undefined) frontier.add(`${e.fr}:${e.name}`);
  }
  return out;
}

function scan(events: IrEvent[]): Scan {
  const s: Scan = { objects: new Map(), muts: new Map(), entryArgs: [], argOids: new Set() };
  for (const e of events) {
    if (e.k === "obj.new") {
      s.objects.set(e.oid, { kind: e.snap.kind, typeName: e.type.name, snapItems: e.snap.items ?? [], snapEntries: e.snap.entries ?? [], trunc: e.snap.trunc });
    } else if (e.k === "obj.mut") {
      let m = s.muts.get(e.oid);
      if (!m) s.muts.set(e.oid, (m = { set: 0, reorder: 0, add: 0, remove: 0, other: 0, addKeys: [], removeKeys: [], nonNum: false }));
      if (e.v && (e.op === "set" || e.op === "insert" || e.op === "append") && e.v.t !== "int" && e.v.t !== "float") m.nonNum = true;
      // Keep the latest full snap so late-built maps/lists (Java HashMap puts,
      // C++ map inserts) are visible to findGraph / findArray.
      if (e.op === "replace" && e.snap) {
        const o = s.objects.get(e.oid);
        if (o) {
          o.kind = e.snap.kind;
          o.snapItems = e.snap.items ?? o.snapItems;
          o.snapEntries = e.snap.entries ?? o.snapEntries;
          o.trunc = e.snap.trunc ?? o.trunc;
        }
      } else if ((e.op === "append" || e.op === "insert" || e.op === "extend") && e.v) {
        const o = s.objects.get(e.oid);
        if (o && e.op === "append") o.snapItems = [...o.snapItems, e.v];
      }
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
    } else if (e.k === "frame.enter") {
      for (const a of e.args ?? []) if (a.v?.t === "ref") s.argOids.add(a.v.oid);
      if (s.entryFr !== undefined) continue;
      s.entryFr = e.fr;
      s.entryArgs = (e.args ?? []).map((a) => a.v);
      s.entryName = e.fn.name;
      s.entryFid = e.fn.fid;
      s.entryLine = e.fn.line;
    } else if (e.k === "var.set" && e.v?.t === "ref") {
      // C++/by-value containers often arrive opaque on frame.enter and bind later.
      // A local/arg binding is the same evidence as an entry-arg ref for scene choice.
      s.argOids.add(e.v.oid);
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
  // argOids = entry-arg refs and later var.set bindings (language-neutral).
  const bound = sc.argOids;
  let best: number | null = null;
  let bestScore = -1;
  for (const [oid, o] of sc.objects) {
    if (o.trunc) continue; // bars would pass the recorded part off as the whole list
    if (o.kind !== "list" || (o.snapItems.length > 0 && !numericList(o.snapItems))) continue;
    const m = sc.muts.get(oid);
    if (m?.nonNum) continue; // bars need numbers: a list that receives non-numbers is not an array scene
    const count = m ? m.set + m.reorder + m.add + m.remove + m.other : 0;
    const isBound = bound.has(oid);
    // A bound numeric list is an array even when the program only reads it
    // (Jump Game / scans). Mutations still outrank a silent input.
    if (!count && !(isBound && o.snapItems.length > 0)) continue;
    const score = count * 2 + (isBound ? 1 : 0);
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

function isUserFn(name: string | undefined, implicit?: boolean): boolean {
  return !!name && !implicit && !name.startsWith("<");
}

function scalarText(v: Value | undefined): string | null {
  if (!v) return null;
  if (v.t === "int" || v.t === "float" || v.t === "bool") return display(v);
  if (v.t === "str" && typeof v.v === "string" && v.v.length <= 32) return display(v);
  return null;
}

/** Subscripts of the drawn list on one source line, evaluated from the replayed locals. */
function readSlots(line: string, names: Set<string>, locals: Record<string, Value>, len: number): number[] {
  const out: number[] = [];
  for (const name of names) {
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\[([^\\]\\n]+)\\]`, "g");
    for (const m of line.matchAll(re)) {
      const ix = evalIndex(m[1], locals);
      if (ix !== null && ix >= 0 && ix < len && !out.includes(ix)) out.push(ix);
    }
  }
  return out;
}

function argText(state: State, v: Value): string {
  if (v.t === "ref") {
    const o = state.objects.get(v.oid);
    if (!o) return "…";
    const n = o.kind === "dict" ? o.entries.length : o.items.length;
    return `${o.kind} of ${n}`;
  }
  return scalarText(v) ?? display(v);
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
  const cursorOnly = new Set(cursorNames);
  // Index motion on a list that is also being rewritten already shows up on the
  // write. A list that is only read needs those assignments as their own steps.
  const readsOnly = !events.some((ev) => ev.k === "obj.mut" && ev.oid === oid);
  const entered = new Map<number, number>();
  // CR-05: next store of each fr:name after index k, before the next line/branch/exit.
  const nextStoreName = buildNextStoreNameIndex(events);
  const stackNow = () => state.frames.filter((f) => isUserFn(f.name, f.implicit)).map((f) => ({ fr: f.fr, name: f.name, line: f.line, at: entered.get(f.fr) ?? 0 }));
  const push = (s: Omit<ArrayStep, "i" | "scene" | "p">) => {
    // a cursor that indexes some other sequence (left[i]) is not drawn on this one
    let names = cursorNames;
    if (names.length) {
      const bound = new Set<string>();
      for (const f of state.frames) for (const [n, v] of Object.entries(f.locals)) if (v.t === "ref" && v.oid === oid) bound.add(n);
      if (bound.size) names = names.filter((n) => { const t = targets.get(n); return !t || [...bound].some((b) => t.has(b)); });
    }
    const cursors = names.length ? cursorsAt(state.frames as never, names, arr.length) : undefined;
    const frames = stackNow();
    steps.push({ ...s, ...(cursors && Object.keys(cursors).length ? { cursors } : {}), ...(frames.length ? { frames } : {}), i: steps.length, scene: "array", p: "inferred" as StepProvenance });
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
        } else if (/^(if|elif|while)\b/.test(text.trim())) {
          const truth = e.dir === "taken" ? ji : !ji;
          const shown = text.trim().replace(/:\s*$/, "");
          push({
            tone: "compare", confidence: 0.7, evidence: [lastLineSeq.get(e.fr) ?? e.seq, e.seq].filter((x, i, a) => a.indexOf(x) === i),
            seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l,
            sentence: `${shown} · ${truth ? "true" : "false"}`, active: readSlots(text, names, f.locals, arr.length), result: truth,
          });
          touched.push([]);
        }
      }
    }
    if (e.k === "line" && e.loc) {
      const text = sourceLine(stream, e.loc.f, e.loc.l) ?? "";
      const sel = explainAssignment(text, state, e.fr);
      const last = steps[steps.length - 1];
      // A nearby store of the same name owns the step, after the value is visible.
      // Match a store to this statement execution (same frame/name, at or after
      // this line, before the next line/branch in the frame), not a seq window.
      const stored = !!sel && e.fr !== undefined && nextStoreName[k]?.has(`${e.fr}:${sel.name}`);
      if (sel && !stored && last?.sentence !== sel.sentence) {
        const f = state.frames.find((x) => x.fr === e.fr);
        const names = new Set(Object.entries(f?.locals ?? {}).filter(([, v]) => v.t === "ref" && v.oid === oid).map(([n]) => n));
        push({
          tone: "look", confidence: 0.85, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l,
          label: sel.kept ? "Keep" : "Update", sentence: sel.sentence, active: f ? readSlots(text, names, f.locals, arr.length) : [],
        });
        touched.push([]);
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
    const leaving = e.k === "frame.exit" ? state.frames.find((f) => f.fr === e.fr) : undefined;
    if (e.k === "frame.enter" && isUserFn(e.fn.name, e.fn.implicit)) {
      apply(state, e);
      entered.set(e.fr, steps.length);
      const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 4).map((a) => `${a.name}=${argText(state, a.v)}`).join(", ");
      push({
        tone: "structure", confidence: 0.95, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: e.fn.fid, line: e.fn.line,
        sentence: args ? `Call ${e.fn.name}(${args})` : `Call ${e.fn.name}()`, active: [],
      });
      touched.push([]);
      continue;
    }
    if (e.k === "var.set" && e.v && isUserFn(state.frames.find((f) => f.fr === e.fr)?.name, state.frames.find((f) => f.fr === e.fr)?.implicit)) {
      const bound = e.name;
      const skipCursor = !readsOnly && cursorOnly.has(bound);
      const next = scalarText(e.v);
      if (!skipCursor && next !== null) {
        const fr = state.frames.find((f) => f.fr === e.fr)!;
        const prev = scalarText(fr.locals[e.name]);
        const cause = causalLoc(events, e, (at) => sourceLine(stream, at?.f, at?.l) ?? "") ?? (e.loc?.f !== undefined && e.loc.l !== undefined ? { f: e.loc.f, l: e.loc.l } : undefined);
        const line = sourceLine(stream, cause?.f, cause?.l) ?? "";
        const sel = explainAssignment(line, state, e.fr);
        const agreed = sel !== null && sel.name === e.name && numeric(e.v) === sel.result;
        // Read indexes from pre-store locals; apply afterwards for the new binding.
        const names = new Set(Object.entries(fr.locals).filter(([, v]) => v.t === "ref" && v.oid === oid).map(([n]) => n));
        const active = readSlots(line, names, fr.locals, arr.length);
        apply(state, e);
        if (next !== prev) {
          const change = { name: e.name, prev: prev ?? "—", next };
          const said = agreed ? sel.sentence : active.length ? `${e.name} = ${next} · read index ${active.join(", ")}` : assignsName(line, e.name) ? `${line.trim().replace(/;\s*$/, "")} → ${next}` : `${e.name} = ${next}`;
          const last = steps[steps.length - 1];
          const repeated = last?.note?.changes.some((c) => c.name === e.name) ?? false;
          const sameLine = !repeated && last && last.tone === "look" && last.fr === e.fr && last.line === cause?.l && e.seq - last.seq <= 6;
          if (sameLine && !agreed) {
            last.seq = e.seq;
            last.evidence = [...last.evidence, e.seq];
            last.sentence = `${last.sentence}, ${e.name} = ${next}`.slice(0, 220);
            last.active = [...new Set([...last.active, ...active])];
            const cursors = cursorNames.length ? cursorsAt(state.frames as never, cursorNames, arr.length) : undefined;
            if (cursors && Object.keys(cursors).length) last.cursors = cursors;
            last.frames = stackNow();
            const note = last.note ?? { changes: [], reads: [], fn: fr.name, expr: line.trim().slice(0, 160) || undefined };
            note.changes = [...note.changes, change].slice(-6);
            last.note = note;
          } else if (last?.sentence !== said) {
            const reads = active.map((ix) => ({ name: `index ${ix}`, value: labels[ix] ?? String(arr[ix]) }));
            const headline = agreed ? (sel!.kept ? "Keep" : "Update") : active.length ? "Read" : "Assign";
            push({
              tone: "look", confidence: agreed ? 0.9 : 0.85, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: cause?.f, line: cause?.l,
              label: headline, sentence: said,
              active,
              note: { changes: [change], reads, fn: fr.name, expr: line.trim().slice(0, 160) || undefined },
            });
          }
          touched.push(active);
        }
        continue;
      }
    }
    apply(state, e);
    if (e.k === "frame.exit" && e.how !== "yield" && e.fr !== sc.entryFr && leaving && isUserFn(leaving.name, leaving.implicit)) {
      const ret = e.v && e.v.t !== "none" ? display(e.v) : "";
      push({
        tone: "structure", confidence: 0.95, evidence: [e.seq], seq: e.seq, fr: e.fr,
        ...(exitLoc ?? {}),
        sentence: ret ? `${leaving.name} returns ${ret}` : `${leaving.name} returns`,
        active: [],
        note: ret ? { changes: [], reads: [], fn: leaving.name, result: ret } : undefined,
      });
      touched.push([]);
    }
    if (e.k === "frame.exit" && e.fr === sc.entryFr && e.how !== "yield") {
      const sorted = arr.every((v, q) => q === 0 || arr[q - 1] <= v);
      const returnsList = e.v?.t === "ref" && e.v.oid === oid;
      const seenOrder = orderMut || steps.some((st) => st.tone === "swap" || st.tone === "write" || (st.delta && (st.delta as {type?:string}).type === "swap"));
      const claimSorted = sorted && seenOrder;
      const ret = e.v && e.v.t !== "none" && e.v.t !== "ref" ? display(e.v) : "";
      const done = e.how === "unwind" ? "Exception left the function" : claimSorted && returnsList ? "Done · list is sorted" : claimSorted ? "Done · list is sorted in place" : ret ? `Done · returns ${ret}` : "Done";
      push({
        tone: "done", confidence: 0.9, evidence: [e.seq], seq: e.seq, fr: e.fr,
        ...(exitLoc ?? {}),
        sentence: done,
        active: [],
        note: ret ? { changes: [], reads: [], result: ret, fn: leaving?.name } : undefined,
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
  const entered = new Map<number, number>();
  const stackNow = () => state.frames.filter((f) => isUserFn(f.name, f.implicit)).map((f) => ({ fr: f.fr, name: f.name, line: f.line, at: entered.get(f.fr) ?? 0 }));
  const push = (s: Pick<GraphStep, "tone" | "confidence" | "evidence" | "seq" | "sentence"> & Partial<GraphStep>) => {
    const loc = s.line ? { fid: s.fid, line: s.line } : currentLine(state, s.fr);
    const frames = stackNow();
    steps.push({
      i: steps.length, scene: "graph", p: "inferred" as StepProvenance, fr: s.fr, fid: loc.fid, line: loc.line,
      frontier: keysOf(frontierOid), visited: keysOf(visitedOid), current, tree: tree.slice(), trail: trail.slice(),
      ...(frames.length ? { frames } : {}),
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
    const leaving = e.k === "frame.exit" ? state.frames.find((f) => f.fr === e.fr) : undefined;
    const prevFrontier = e.k === "obj.mut" && e.oid === frontierOid ? keysOf(frontierOid) : null;
    apply(state, e);
    if (e.k === "frame.enter" && isUserFn(e.fn.name, e.fn.implicit)) entered.set(e.fr, steps.length);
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
    } else if (e.k === "frame.enter" && isUserFn(e.fn.name, e.fn.implicit)) {
      const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 4).map((a) => `${a.name}=${argText(state, a.v)}`).join(", ");
      push({ tone: "structure", confidence: 0.95, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: e.fn.fid, line: e.fn.line,
        sentence: args ? `Call ${e.fn.name}(${args})` : `Call ${e.fn.name}()` });
    } else if (e.k === "frame.exit" && e.fr !== sc.entryFr && leaving && isUserFn(leaving.name, leaving.implicit) && e.how !== "yield") {
      const ret = e.v && e.v.t !== "none" ? display(e.v) : "";
      push({ tone: "structure", confidence: 0.95, evidence: [e.seq], seq: e.seq, fr: e.fr, fid: exitLoc?.fid, line: exitLoc?.line,
        sentence: ret ? `${leaving.name} returns ${ret}` : `${leaving.name} returns` });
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
    // A return happens on the line the frame was on. Once the frame is popped there is none to read.
    const leavingAt = e.k === "frame.exit" ? currentLine(state, e.fr) : undefined;
    const cause = e.k === "var.set" ? causalLoc(stream.events, e, (at) => sourceLine(stream, at?.f, at?.l) ?? "") : undefined;
    const causeText = cause ? sourceLine(stream, cause.f, cause.l) : null;
    const sel = e.k === "var.set" && causeText ? explainAssignment(causeText, state, e.fr) : null;
    apply(state, e);
    let sentence: string | null = null;
    let label = "Step";
    let at = e.loc ? { fid: e.loc.f, line: e.loc.l } : undefined;
    if (e.k === "var.set") {
      // Unread/uninit locals are recorded as none so adapters never invent a value.
      // They are not algorithm state — do not narrate "x = None" as an Assign step.
      if (e.v?.t === "none") continue;
      const shown = preview(state, e.v);
      const agreed = sel !== null && sel.name === e.name && numeric(e.v) === sel.result;
      const statement = causeText && assignsName(causeText, e.name) ? causeText.trim().replace(/;\s*$/, "") : "";
      sentence = agreed ? sel.sentence : statement ? `${statement} → ${shown}` : `${e.name} = ${shown}`;
      label = agreed ? (sel.kept ? "Keep" : "Update") : "Assign";
      if (cause) at = { fid: cause.f, line: cause.l };
    }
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
        ...(at ?? (leavingAt && leavingAt.line !== undefined ? leavingAt : currentLine(state, fr))), sentence });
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
    const lost = e.scope === "events" ? "Line-by-line detail" : `Some ${e.scope}`;
    const sentence = partial
      ? `${lost} no longer recorded (${why}); data changes are still recorded`
      : `Recording stopped (${why}); the program kept running`;
    // Decorate an existing raw/engine stop for this gap instead of appending a
    // duplicate that would send the scrubber backwards past session.end.
    const existing = steps.findIndex((s) => s.seq === e.seq && (s.tone === "gap" || s.evidence.includes(e.seq)));
    if (existing >= 0) {
      const cur = steps[existing];
      steps[existing] = { ...cur, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [...new Set([...cur.evidence, e.seq])], sentence };
      continue;
    }
    if (!partial) {
      steps.push({ ...carry(), i: steps.length, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq, sentence });
      continue;
    }
    const at = steps.findIndex((s) => s.seq > e.seq);
    const pos = at < 0 ? steps.length : at;
    const prev = steps[Math.max(0, pos - 1)];
    const c = { ...prev } as Step & { delta?: unknown; arc?: unknown; focusEdge?: unknown; result?: unknown };
    delete c.delta; delete c.arc; delete c.focusEdge; delete c.result;
    if (c.scene === "array") (c as ArrayStep).active = [];
    steps.splice(pos, 0, { ...c, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq, sentence });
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

export interface AnalyseOptions {
  /** Passed to the structure engine. The default keeps today's semantic scrubber. */
  grain?: "semantic" | "detailed" | "raw";
}

export function analyse(stream: IrStream, opts: AnalyseOptions = {}): Analysis {
  let rec: Recognition | null = null;
  try {
    rec = recognize(stream);
  } catch {
    rec = null; // recognition is optional; the evidence scenes never depend on it
  }
  const a = analyseScenes(stream, rec, opts);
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

/** The function the user ran. Import hooks that execute before that file are not the program. */
function withScope(entry: ReturnType<typeof programEntry>) {
  return entry && { ...entry, moduleScope: !isUserFn(entry.name) };
}

function programEntry(stream: IrStream, sc: Scan): { name: string; fid?: number; line?: number } | undefined {
  const first = sc.entryName ? { name: sc.entryName, fid: sc.entryFid, line: sc.entryLine } : undefined;
  const file = stream.header?.entry;
  const base = file?.split(/[/\\]/).pop();
  if (!base || !base.includes(".")) return first;
  const fids = new Set([...stream.sources.values()].filter((s) => s.path.split(/[/\\]/).pop() === base).map((s) => s.fid));
  if (!fids.size || (first?.fid !== undefined && fids.has(first.fid))) return first;
  let chosen: Extract<IrEvent, { k: "frame.enter" }> | undefined;
  for (const e of stream.events) {
    if (e.k !== "frame.enter" || e.fn.fid === undefined || !fids.has(e.fn.fid)) continue;
    const label = e.fn.name;
    if (label.startsWith("<")) { chosen ??= e; continue; }
    chosen = e;
    break;
  }
  return chosen ? { name: chosen.fn.name, fid: chosen.fn.fid, line: chosen.fn.line } : first;
}

function analyseScenes(stream: IrStream, rec: Recognition | null, opts: AnalyseOptions = {}): Analysis {
  const sc = scan(stream.events);
  const gapEvents = stream.events.filter((e) => e.k === "gap");
  const gaps = gapEvents.length;
  const gapDetails = [...new Set(gapEvents.map((e) => (e.k === "gap" && e.detail) || (e.k === "gap" ? e.reason.replace(/_/g, " ") : "")))];
  const base = {
    cursors: discoverCursors(stream.events, stream.sources.values()),
    windows: discoverWindows(stream.sources.values()),
    entry: withScope(programEntry(stream, sc)),
    complete: stream.complete,
    outcome: stream.end?.outcome,
    events: stream.events.length + (stream.header ? 1 : 0),
    gaps,
    gapDetails,
    problems: stream.problems.slice(),
  };
  const gid = findGraph(sc);
  // Dict adjacency or a recognised list-backed graph — same structure.
  const drives = (k: string) => !!rec?.structures.some((s) => s.kind === k && rec.ops.some((o) => o.op !== "read" && o.targets.some((t) => s.oids.includes(t.oid))));
  const listed = rec?.structures.find((s) => s.kind === "graph")?.oids[0];
  const withFrontier = gid ?? listed;
  const aid = findArray(sc);
  const panels = rec ? choosePanels(rec) : [];
  const multi = panels.length > 1;
  const hasString = streamHasString(stream.events);
  const grainEngine = !!(opts.grain && opts.grain !== "semantic");
  const indexedCompare = !!rec?.ops.some((o) => o.op === "compare" && o.targets.some((t) => typeof t.path?.[0] === "number"));
  const callTree = !!rec?.structures.some((s) => s.kind === "call_tree");
  const wantsStruct = !!(rec && wantsStructureScene(rec));
  const pureQueueBfs = withFrontier !== undefined && drives("queue")
    && !drives("stack") && !drives("heap") && !drives("tree") && !drives("linked_list");
  // Graph + tree/list/stack/heap → Engine. Pure queue BFS keeps M2 graph roles
  // under semantic grain (visit/frontier/trail). Detailed/raw still use Engine.
  const graphNeedsEngine = withFrontier !== undefined && !pureQueueBfs && (
    drives("tree") || drives("linked_list") || drives("stack") || drives("heap")
  );

  // Pure queue-driven graph walk (semantic only): M2 graph presentation.
  // Runs before wantsStructureScene so a queue+set BFS does not jump to Engine.
  if (!grainEngine && gid !== null && pureQueueBfs) {
    const { steps, meta } = analyseGraph(stream, sc, gid);
    return { ...base, scene: "graph", steps, graph: meta };
  }

  // One Engine planner for multi-structure, graph+frontier, string+array,
  // specialised structures, indexed compares (when no array scene), recursion,
  // and detailed/raw grains on programs that already have a structure scene.
  // Grain only changes stop density — it must not pull a generic object dump
  // onto the structure stage (e.g. non-numeric working lists).
  if (rec) {
    // A recognised matrix must not fall through to findArray just because
    // coverage < 50% (C++ DP tables were losing to bars). Tree/list/heap
    // only need that bypass when a numeric array would otherwise steal the
    // scene. Queue/stack/map alone must not bypass wantsStructureScene —
    // object dumps such as LRU keep the generic scene when coverage is low.
    const specialPanel = panels.some((p) => p.kind === "matrix")
      || (aid !== null && panels.some((p) =>
        p.kind === "tree" || p.kind === "linked_list" || p.kind === "heap"));
    const useMulti = wantsStruct || specialPanel || (aid !== null && (multi || hasString));
    // Indexed compares divert to Engine only when there is no numeric array to host them.
    const useCompare = indexedCompare && aid === null;
    const wantEngine = graphNeedsEngine || useMulti || useCompare || callTree;
    const grainOnStructure = grainEngine && (wantEngine || aid !== null || (gid !== null && pureQueueBfs));
    if (grainOnStructure || wantEngine) {
      const built = engineScene(stream, rec, {
        grain: opts.grain,
        callStack: grainEngine || callTree,
        graphOid: withFrontier !== undefined && (graphNeedsEngine || grainEngine || (useMulti && !!withFrontier))
          ? withFrontier : undefined,
      });
      if (built) return { ...base, ...built };
    }
  }

  // Single numeric array, semantic grain: M2 bars presentation.
  if (aid !== null) {
    const { steps, meta } = analyseArray(stream, sc, aid);
    return { ...base, scene: "array", steps, array: meta };
  }

  // Remaining dict-adjacency graphs (no pure-queue short path above).
  if (gid !== null) {
    const { steps, meta } = analyseGraph(stream, sc, gid);
    return { ...base, scene: "graph", steps, graph: meta };
  }

  // Do not force the structure engine merely because recognition labelled a
  // list "array". findArray already covers late-bound numeric inputs via
  // argOids; a non-numeric working list (runs of tuples, etc.) must stay
  // generic so every object mutation remains on stage.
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

function engineScene(stream: IrStream, rec: Recognition, opts: { graphOid?: number; callStack?: boolean; grain?: AnalyseOptions["grain"] }): Pick<Analysis, "scene" | "steps" | "engine" | "omitted"> | null {
  const done = stream.complete && stream.end?.outcome === "return";
  const engine = new Engine(stream, rec, { ...opts, done });
  if (engine.steps.length < 2 || !engine.panels.length) return null;
  const steps: StructureStep[] = engine.steps.map((e: EngineStep) => ({
    i: e.i, scene: "structures", es: e.i, primitive: e.primitive, tone: PRIM_TONE[e.primitive] ?? "structure", p: "inferred", confidence: e.op?.confidence ?? 1,
    evidence: e.evidence.slice(), seq: e.seq, fr: e.op?.fr, fid: e.fid, line: e.line, sentence: e.sentence, label: e.label, note: e.note, ops: e.op ? [opRef(e.op)] : undefined,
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
