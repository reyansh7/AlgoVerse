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
import { IrStream, analysisLines } from "./stream";
import { display, numeric, valueKey } from "./replay";
import type { IrEvent, Value } from "./types";
import { findFault, type Fault } from "./fault";
import { Replay } from "./replay";
import { recognize, type Recognition } from "./recognize";
import { opRef, streamHasString, wantsStructureScene, choosePanels, type OpRef } from "./structures";
import { Engine, type EngineStep } from "./engine/engine";
import type { StepNote } from "./engine/note";
import { discoverCursors, discoverWindows } from "./cursors";
import { outline, type Card } from "./engine/outline";
import { checkEvents } from "./validate";
export { checkEvents };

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
  /** The step changes something drawn: playback gives it time, unchanged steps pass quickly. */
  drew?: boolean;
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
  /** Links between two vertices, once each (a loop is in `logical`, not here). */
  edges: [string, string][];
  directed: boolean;
  /** False when the data cannot say (an edge list): then `directed` is false and nothing is drawn with arrowheads. */
  directionKnown?: boolean;
  /** Every logical edge, loops included, with the id that its drawn pieces carry (`Mark.logical`). */
  logical?: { id: string; a: string; b: string; times: number; weights: string[] }[];
  /** What the recording does not settle about the graph. */
  uncertain?: string[];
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

/** What the program did, apart from what the recording kept of it. */
export interface ProgramFacts { outcome?: string; exitCode?: number }
export interface RecordingFacts {
  complete: boolean;
  /** Why recording is incomplete; absent when it is complete. */
  termination?: "execution_timeout" | "time_budget" | "event_limit" | "tracer_error" | "unsupported" | "detached" | "recording_gap";
  /** Whether the program ran on after recording stopped; absent when the record does not say. */
  executionContinued?: boolean;
}

export interface Analysis {
  /** The program's own end; ``complete`` and ``outcome`` below are kept for older readers. */
  program?: ProgramFacts;
  recording?: RecordingFacts;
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
  /** What the drawing leaves out because the recording asks for more work than analysis does. */
  limits?: string[];
  /** The steps grouped into calls and loop passes, for Overview playback. */
  outline?: Card[];
  /** Set when `steps` is one page of a longer plan: `first` steps come before it. */
  page?: { first: number; next?: number };
  /** Present when this Analysis was reduced from a legacy v0.x document, not IR v1 events. */
  legacy?: { version: string };
}

const SCALAR = new Set(["int", "str", "bool", "float", "none"]);
const isScalar = (v?: Value) => !!v && SCALAR.has(v.t);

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

function isUserFn(name: string | undefined, implicit?: boolean): boolean {
  return !!name && !implicit && !name.startsWith("<");
}


// ------------------------------------------------------------------ array / graph (presentation only)
// Step lists for array and graph come exclusively from Engine via analyseScenes.
// analyseArray / analyseGraph previously produced parallel planners; they are gone.
// arrayPresentationMeta / graphPresentationMeta below attach legend/meta only.

/**
 * Generic-scene steps for any trace.
 *
 * Thin adapter over {@link Engine.genericSteps} → `plan({ presentation: "generic" })`.
 * Same state reconstruction, grain, and indexed causalLoc as structured plans.
 * Call chain: `analyseScenes` fallback → `analyseGeneric` → `Engine.genericSteps` → `plan`.
 */
export function analyseGeneric(stream: IrStream, opts?: { grain?: AnalyseOptions["grain"] }): GenericStep[] {
  return Engine.genericSteps(stream, { grain: opts?.grain });
}

/** Array legend meta only — no step list. Settled slots approximate last touch when sorted. */
function arrayPresentationMeta(stream: IrStream, sc: Scan, oid: number): ArrayMeta {
  const init = sc.objects.get(oid)!;
  const initial = init.snapItems.map((v) => numeric(v) ?? 0);
  const labels = init.snapItems.map((v) => display(v));
  const end = new Replay(stream.events).seek(stream.events[stream.events.length - 1]?.seq ?? 0);
  const items = end.objects.get(oid)?.items ?? [];
  const arr = items.map((v) => numeric(v) ?? 0);
  const sortedAtEnd = arr.length > 0 && arr.every((v, q) => q === 0 || arr[q - 1]! <= v);
  let settledFrom: number[] | null = null;
  if (stream.end?.complete === true && sortedAtEnd) {
    // Presentation only: mark every slot settled by the final step index.
    settledFrom = arr.map(() => Math.max(0, stream.events.length - 1));
  }
  return { oid, initial, labels, settledFrom, sortedAtEnd };
}

/**
 * Terminal evidence common to every scene: an exception that escaped the
 * traced function, or a recording gap (limit, tracer error). Appended as a
 * final step that keeps the last scene state so it stays inspectable.
 */
/**
 * What the recording may say about the program once recording stopped, from how the
 * session ended: a program that returned kept running untraced, a timed-out one was
 * killed, and for anything else the record does not say.
 */
function programFate(outcome: string | undefined): string {
  if (outcome === "return") return "; the program kept running";
  if (outcome === "timeout") return "; the program was stopped";
  return "";
}

/** ``more``: these steps are not the recording's last page, so how the run ended is not said here. */
function terminalSteps(stream: IrStream, steps: Step[], firstSeqShown?: number, more = false): void {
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
  const stops = new Set<number>(); // the gaps whose sentence already says how the run ended
  for (const e of stream.events) {
    if (e.k !== "gap") continue;
    if (firstSeqShown !== undefined && e.seq < firstSeqShown) continue;
    if (more && e.seq > steps[steps.length - 1].seq) continue; // a later page's
    const why = e.reason.replace(/_/g, " ");
    // Evidence-based: if program events were still recorded after the gap, recording
    // only lost some detail (e.g. a limit degraded line events); otherwise it stopped.
    const partial = stream.events.some((x) => x.seq > e.seq && PROGRAM.has(x.k));
    const lost = e.scope === "events" ? "Line-by-line detail" : `Some ${e.scope}`;
    // Something the tracer cannot do is one thing missed, and the gap says what. A missed value or object
    // never ends a recording, wherever its note falls.
    const missed = e.reason === "unsupported" && !!e.detail && (partial || e.scope === "values" || e.scope === "objects" || e.scope === "lanes");
    const said = missed && e.detail!.length > 240 ? `${e.detail!.slice(0, 239)}…` : e.detail;
    const sentence = missed
      ? `Recording note: ${said}`
      : partial
        ? `${lost} no longer recorded (${why}); data changes are still recorded`
        : `Recording stopped (${why})${programFate(stream.end?.outcome)}`;
    if (!partial && !missed) stops.add(e.seq);
    // Decorate an existing raw/engine stop for this gap instead of appending a
    // duplicate that would send the scrubber backwards past session.end.
    const existing = steps.findIndex((s) => s.seq === e.seq && (s.tone === "gap" || s.evidence.includes(e.seq)));
    if (existing >= 0) {
      const cur = steps[existing];
      steps[existing] = { ...cur, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [...new Set([...cur.evidence, e.seq])], sentence };
      continue;
    }
    // Always insert by seq so a synthetic Done (session.end) cannot precede a
    // stop-gap that was recorded earlier in the stream.
    const at = steps.findIndex((s) => s.seq > e.seq);
    const pos = at < 0 ? steps.length : at;
    const prev = steps[Math.max(0, pos - 1)] ?? last;
    const c = { ...prev } as Step & { delta?: unknown; arc?: unknown; focusEdge?: unknown; result?: unknown };
    delete c.delta; delete c.arc; delete c.focusEdge; delete c.result;
    if (c.scene === "array") (c as ArrayStep).active = [];
    steps.splice(pos, 0, { ...c, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [e.seq], seq: e.seq, sentence });
    steps.forEach((s, i) => { s.i = i; });
  }
  if (more) return;
  const end = stream.end;
  // A run that returned but was not fully recorded has no "Finished" step, and would otherwise
  // end on the last thing seen ("… so the loop continues") as though that were where it stopped.
  const tail = steps[steps.length - 1];
  if (end?.outcome === "return" && !stream.complete && tail.tone !== "done" && !stops.has(tail.seq)) {
    steps.push({ ...carry(), i: steps.length, tone: "gap", p: "inferred" as StepProvenance, confidence: 1, evidence: [end.seq], seq: end.seq, sentence: "The program returned. Not all of this run was recorded." });
  }
  if (end?.outcome !== "exception" && end?.outcome !== "timeout") return;
  let exc = null as (IrEvent & { k: "exc.raise"; fr?: number; exc: { type: string; args?: Value[] } }) | null;
  let exit: IrEvent | null = null;
  for (const e of stream.events) {
    if (e.k === "exc.raise") exc = e as typeof exc;
    if (e.k === "frame.exit" && e.how === "unwind") exit = e;
  }
  const name = exc?.exc.type ?? (end.outcome === "timeout" ? "Timed out; the program was stopped" : "Exception");
  const arg0 = exc?.exc.args?.[0];
  const msg = arg0 && arg0.t === "str" ? `: ${arg0.v}` : "";
  const ev = [exc?.seq, exit?.seq].filter((q): q is number => typeof q === "number");
  let fault: Fault | null = null;
  if (exc?.loc) {
    const text = stream.sources.get(exc.loc.f)?.text;
    const line = text === undefined ? undefined : analysisLines(text)[exc.loc.l - 1];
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
  /** First step of the page wanted; "end" for the last steps. See Analysis.page. */
  from?: number | "end";
}

export function analyse(stream: IrStream, opts: AnalyseOptions = {}): Analysis {
  checkEvents(stream);
  let rec: Recognition | null = null;
  let limits: string[] | undefined;
  try {
    rec = recognize(stream);
    limits = rec.limits;
  } catch {
    rec = null; // recognition is optional; the evidence scenes never depend on it
    limits = ["Structures in this recording could not be recognised, so only its variables and events are shown."];
  }
  const a = analyseScenes(stream, rec, opts);
  if (limits?.length) a.limits = limits;
  terminalSteps(stream, a.steps, a.page?.first ? a.steps[0]?.seq : undefined, a.page?.next !== undefined);
  assignProvenance(stream, a.steps);
  // Cards are made of the steps as shown, so the ones added above for a gap or a failure are among them.
  const engine = ENGINES.get(a.steps);
  if (engine) a.outline = outline((a.steps as StructureStep[]).map((s) => {
    const alone = s.tone === "gap" || s.tone === "error";
    return { sentence: s.sentence, line: s.line, scope: engine.steps[s.es]?.scope, drew: !alone && s.drew, alone };
  }));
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

const TERMINATION: Record<string, NonNullable<RecordingFacts["termination"]>> = {
  timeout: "time_budget", max_events: "event_limit", max_bytes: "event_limit", backpressure: "event_limit",
  tracer_error: "tracer_error", unsupported: "unsupported", detached: "detached",
};

/** The program's end and the recording's end, kept apart: a program can return while recording stopped early. */
function recordingFacts(stream: IrStream, gapEvents: IrEvent[]): { program: ProgramFacts; recording: RecordingFacts } {
  const end = stream.end as ({ outcome?: string; exit_code?: number } | undefined);
  const program: ProgramFacts = { outcome: end?.outcome, ...(typeof end?.exit_code === "number" ? { exitCode: end.exit_code } : {}) };
  if (stream.complete) return { program, recording: { complete: true } };
  const reasons = gapEvents.map((e) => (e.k === "gap" ? e.reason : ""));
  let termination: RecordingFacts["termination"];
  if (end?.outcome === "timeout") termination = "execution_timeout";
  else termination = TERMINATION[reasons.find((r) => r in TERMINATION && r !== "unsupported") ?? reasons[0] ?? ""] ?? "recording_gap";
  const executionContinued = end?.outcome === "timeout" ? false : end?.outcome === "return" ? true : undefined;
  return { program, recording: { complete: false, termination, ...(executionContinued === undefined ? {} : { executionContinued }) } };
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
    ...recordingFacts(stream, gapEvents),
    events: stream.events.length + (stream.header ? 1 : 0),
    gaps,
    gapDetails,
    problems: stream.problems.slice(),
  };
  const gid = findGraph(sc);
  // Dict adjacency or a recognised list-backed graph — same structure.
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
  // Recognised adjacency uses the Engine planner. Scene stays "structures";
  // the graph panel is presentation, not a second planner.
  const graphNeedsEngine = withFrontier !== undefined;
  // Single numeric array also uses Engine (same step producer as multi/string).
  // ArrayMeta below is presentation only — settled/sorted for the legend.
  const arrayNeedsEngine = aid !== null;

  // One Engine planner for array, graph, multi-structure, specialised
  // structures, indexed compares, recursion, and detailed/raw grains.
  // Grain only changes stop density. Queue/stack/map alone must not bypass
  // wantsStructureScene — object dumps such as LRU keep the generic scene.
  if (rec) {
    const specialPanel = panels.some((p) => p.kind === "matrix")
      || (aid !== null && panels.some((p) =>
        p.kind === "tree" || p.kind === "linked_list" || p.kind === "heap"));
    const useMulti = wantsStruct || specialPanel || (aid !== null && (multi || hasString));
    const useCompare = indexedCompare && aid === null;
    const wantEngine = graphNeedsEngine || arrayNeedsEngine || useMulti || useCompare || callTree;
    const grainOnStructure = grainEngine && (wantEngine || aid !== null || !!withFrontier);
    if (grainOnStructure || wantEngine) {
      const built = engineScene(stream, rec, {
        grain: opts.grain,
        from: opts.from,
        callStack: grainEngine || callTree,
        graphOid: withFrontier !== undefined && (graphNeedsEngine || grainEngine || (useMulti && !!withFrontier))
          ? withFrontier : undefined,
        arrayOid: aid !== null ? aid : undefined,
      });
      if (built) {
        // Presentation adapters: attach array/graph meta without a second step list.
        const array = aid !== null ? arrayPresentationMeta(stream, sc, aid) : undefined;
        return { ...base, ...built, ...(array ? { array } : {}) };
      }
    }
  }

  // Structure gate returned null (no drawable panels / too few steps). Generic
  // fallback: analyseGeneric → Engine.genericSteps → plan({ presentation: "generic" }).
  // Never revive the deleted M2 analyseArray / analyseGraph planners.
  return {
    ...base,
    scene: "generic",
    ...genericScene(stream, opts),
    series: numericSeries(stream.events),
  };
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

/** Which part of the whole plan these steps are, when they are not all of it. */
const pageOf = (engine: { first: number; next?: number }): Analysis["page"] =>
  engine.first || engine.next !== undefined ? { first: engine.first, ...(engine.next !== undefined ? { next: engine.next } : {}) } : undefined;

function genericScene(stream: IrStream, opts: AnalyseOptions): Pick<Analysis, "steps" | "page"> {
  const page: { first: number; next?: number } = { first: 0 };
  const steps = Engine.genericSteps(stream, { grain: opts.grain, from: opts.from }, page);
  return { steps, page: pageOf(page) };
}

function engineScene(stream: IrStream, rec: Recognition, opts: { graphOid?: number; arrayOid?: number; callStack?: boolean; grain?: AnalyseOptions["grain"]; from?: AnalyseOptions["from"] }): Pick<Analysis, "scene" | "steps" | "engine" | "omitted" | "graph" | "page"> | null {
  // end.complete is the honesty flag; stream.complete only means session.end arrived.
  const done = stream.end?.complete === true && stream.end?.outcome === "return";
  const engine = new Engine(stream, rec, { ...opts, done });
  if ((engine.steps.length < 2 && !engine.first) || !engine.panels.length) return null;
  const steps: StructureStep[] = engine.steps.map((e: EngineStep) => ({
    i: e.i, scene: "structures", es: e.i, primitive: e.primitive, tone: PRIM_TONE[e.primitive] ?? "structure", p: "inferred", confidence: e.op?.confidence ?? 1,
    evidence: e.evidence.slice(), seq: e.seq, fr: e.op?.fr, fid: e.fid, line: e.line, sentence: e.sentence, label: e.label, note: e.note, ops: e.op ? [opRef(e.op)] : undefined, drew: e.drew,
  }));
  if (engine.omitted) steps[steps.length - 1].tone = "gap";
  ENGINES.set(steps, engine);
  return { scene: "structures", steps, omitted: engine.omitted || undefined, page: pageOf(engine),
    graph: engine.graphMeta(),
    engine: { panels: engine.panels.map((p) => ({ id: p.id, kind: p.kind, title: p.title, caption: p.caption })), width: engine.width, height: engine.height, steps: engine.steps.length } };
}
