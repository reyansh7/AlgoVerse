/**
 * Universal animation engine (M5, ADR-0006). Consumes C5 semantic ops
 * (ADR-0016) plus frame events and produces one Scene per step:
 *
 *   plan   one linear pass: op -> step {seq, primitive, highlights, sentence}
 *          and element-id bookkeeping (swaps exchange ids, pushes mint ids ...)
 *   seek   sceneAt(i) = layout(Replay.seek(step.seq), idsAt(i), step.hl)
 *          Both inputs come from checkpoints, so sceneAt is a pure function of
 *          i: random seek equals linear playback by construction (and by test).
 *
 * The engine never looks at algorithm or variable names; names appear only as
 * captions. Playback is independent of the traced program: nothing here runs
 * user code or delays it.
 */
import { interpretGraph } from "./graphModel";
import type { GraphMeta } from "../semantics";
import { Followed } from "../followed";
import { analysisLines, type IrStream } from "../stream";
import { cursorTargets, discoverCursors, discoverWindows, inclusiveWindows, boundsIndex, walkedFields } from "../cursors";
import { apply, boundNames, emptyState, frameOf, numeric, Replay, running, valueKey, type FrameState, type ObjState, type State, exitStatus } from "../replay";
import type { IrEvent, Value } from "../types";
import { evaluateIn, explainAssignment, explainBranch, explainLoopLine, recognize, STR_CELL, type Recognition, type SemanticOpV1, type OpTarget } from "../recognize";
import { causalLoc, assignsName } from "../attribution";
import { LoopTracker, loopHeader, type Iteration } from "./loops";

function scalarShown(v: Value): string {
  if (v.t === "str") return JSON.stringify(v.v);
  if (v.t === "bool") return String(v.v);
  if ((v.t === "int" || v.t === "float") && "v" in v) return String(v.v);
  if (v.t === "int" || v.t === "float") return v.s;
  return "";
}
import { listName, choosePanels, describe, streamHasString } from "../structures";
import { CHIP_H, isActiveRole, type Mark, type PanelBox, type Primitive, type Role, type Scene } from "./marks";
import { ScopeTracker, type Scope } from "./scope";
import type { IndexTree } from "../index-tree";
import { absorb, finishNote, snapLive, type LiveBind, type PendingChange, type StepNote, type StepRead } from "./note";
import { checkEvents } from "../validate";
import {
  adjacency, BAND_KINDS, endpointPosition, type GraphForm, CAP_CELLS, CAP_FRAMES, CAP_GRID, CAP_NODES, itemIds, heapKey, heapOk, barBottom, layoutBars, layoutCallStack, layoutCallTree, type CallNode, layoutGraph, layoutGraphLayers, layoutHeap, layoutList, layoutIndexTree, emptySlot,
  intValue, nodeLabel, layoutForest, layoutMap, layoutMatrix, layoutRow, layoutSet, layoutStack, layoutString, layoutTree, liveNodes, mutualSlots, nodeSlots, packStage, pointerSlots, pointerSpot, refOid, short, type Box, type Ctx, type GraphLayout, type PanelKind,
} from "./layout";

/** The object a path of names reaches from a frame; a member may be named without its `this`. */
function reached(state: State, frame: FrameState, path: readonly string[]): number | undefined {
  let v: Value | undefined = frame.locals[path[0]];
  let i = 1;
  if (!v) { v = frame.locals.this; i = 0; }
  for (; v && i < path.length; i++) {
    const oid = refOid(v);
    v = oid === undefined ? undefined : state.objects.get(oid)?.entries.find(([k]) => k.t === "str" && k.v === path[i])?.[1];
  }
  return v && refOid(v);
}

/** Height of a call stack with no frames left in it: enough to be a panel, not a chip. */
const EMPTY_STACK_H = 56;
/** A field that names itself the way back. */
const BACK_LINK = /^_*(?:prev|prv|previous|pre|prior|before|pprev|back|backward)(?:_?(?:node|link|ptr))?_*$/i;

export interface PanelSpec { id: string; kind: PanelKind; oids: number[]; title: string; caption?: string; bars?: boolean; base?: 0 | 1; slots?: string[]; extent?: number; grid?: [number, number]; heat?: number; writes?: number; links?: boolean; twoWay?: boolean; tree?: IndexTree }

const NOT_PROGRESS = new Set(["and", "or", "not", "in", "is", "if", "elif", "else", "while", "for", "len", "range", "True", "False", "None", "return", "max", "min", "Math", "std"]);
const code = (line: string) => line.replace(/\/\/.*$/, "").replace(/#.*$/, "");
/** Matches `n += 1`, `n++`, `n = n + x` for a name the recording reported. */
function selfUpdate(name: string): RegExp | null {
  if (!/^[A-Za-z_]\w*$/.test(name)) return null;
  const id = `(?<![\\w.])${name}(?![\\w])`;
  return new RegExp(`${id}\\s*(?:\\+\\+|--|[-+*/%&|^]=|//=|\\*\\*=|<<=|>>=)|(?:\\+\\+|--)\\s*${id}|${id}\\s*=(?!=)[^;]*${id}`);
}
function progressIdents(text: string): string[] {
  return [...text.matchAll(/\b[A-Za-z_]\w*\b/g)].map((m) => m[0]).filter((n) => !NOT_PROGRESS.has(n));
}

type IdOp =
  | { oid: number; k: "swap"; i: number; j: number }
  | { oid: number; k: "ins"; i: number; id: string }
  | { oid: number; k: "del"; i: number }
  | { oid: number; k: "trim"; n: number };

export interface EngineStep {
  i: number;
  seq: number;
  primitive: Primitive;
  label: string;
  sentence: string;
  /** C5 op this step shows (absent for frame/allocation steps, which come straight from IR events) */
  op?: SemanticOpV1;
  /** IR events the step is evidence for */
  evidence: number[];
  fid?: number;
  line?: number;
  hl: [string, Role][];
  ids: IdOp[];
  shift?: { oid: number; from: number; to: number };
  /** Values read and written, from the replayed frame. Absent when nothing was bound. */
  note?: StepNote;
  /** `for` loops this step runs inside: the item each one is on. */
  iters?: Iteration[];
  /** The calls and loop passes this step ran inside, outermost first. */
  scope?: Scope[];
  /** The step shows a variable or object that changed. */
  drew?: boolean;
}

export interface EngineOptions {
  width?: number;
  height?: number;
  graphOid?: number | null;
  /** Force an array panel for a numeric list when choosePanels would omit it. */
  arrayOid?: number | null;
  callStack?: boolean;
  maxSteps?: number;
  /**
   * The first step wanted, when the recording has more than one plan holds.
   * "end" asks for the last ones. The plan still reads the recording from the
   * start, so a page is the same steps as that part of a whole plan.
   */
  from?: number | "end";
  checkpointEvery?: number;
  /** add a final "Done" step (the program returned normally) */
  done?: boolean;
  /** How many structures to track. Unset means every recognised structure. */
  maxStructures?: number;
  /**
   * How finely the timeline stops.
   * `semantic` (default) stops on recognised structure operations.
   * `detailed` also stops on assignments, comparisons, branches and source lines.
   * `raw` stops on every recorded event. The recording is not re-run.
   */
  grain?: "semantic" | "detailed" | "raw";
  /**
   * Generic presentation: same plan() pipeline (state apply, push, indexed
   * causalLoc, grain), no structure panels. Narrates var.set / obj.mut / frames
   * as generic steps instead of structure ops. Not a second planner.
   */
  presentation?: "structure" | "generic";
}

/** A collapsed structure's chip: its title and count inside the box. The title gives way, never the count. */
export function chipLabel(title: string, count: number, width: number): string {
  const room = Math.floor((width - 16) / (13 * 0.6));
  const tail = ` · ${count}`;
  if (title.length + tail.length <= room) return title + tail;
  // The variable's name says more than the kind of structure does: the kind gives way first.
  const at = title.indexOf(" · ");
  if (at >= 0) return chipLabel(title.slice(at + 3), count, width);
  const keep = room - tail.length - 1;
  return keep >= 0 ? `${title.slice(0, keep).trimEnd()}…${tail}` : String(count);
}

/** The frames a name is looked for in, innermost first: the nearest 64 and the outermost, however deep the stack. */
function nearFrames(state: State): FrameState[] {
  const n = state.frames.length;
  const out = state.frames.slice(Math.max(0, n - 64)).reverse();
  if (n > 64) out.push(state.frames[0]);
  return out;
}

const OP_PRIMITIVE: Record<string, Primitive> = {
  swap: "swap", compare: "compare", read: "read", write: "write", push: "push", pop: "pop", enqueue: "enqueue", dequeue: "dequeue",
  insert: "insert", delete: "delete", link: "link", unlink: "unlink", visit: "visit", relax: "write", cell_update: "cell-update",
};
const OP_ROLE: Record<string, Role> = {
  swap: "swap", compare: "compare", read: "focus", write: "write", relax: "write", cell_update: "write", push: "write", enqueue: "write",
  insert: "write", pop: "focus", dequeue: "focus", delete: "focus", link: "link", unlink: "link", visit: "visit",
};
/**
 * Frames of functions that handed back a value at least once: for them "returns None"
 * says something. A function is where it is defined, so two with one name stay apart.
 */
function returning(events: readonly IrEvent[]): Set<number> {
  const defined = new Map<number, string>(), gave = new Set<string>();
  for (const e of events) {
    if (e.k === "frame.enter") defined.set(e.fr!, `${e.fn.fid}:${e.fn.line}:${e.fn.qualname}`);
    else if (e.k === "frame.exit" && e.v && e.v.t !== "none") gave.add(defined.get(e.fr!) ?? "");
  }
  return new Set([...defined].flatMap(([fr, at]) => (gave.has(at) ? [fr] : [])));
}

/** What a finished constructor made: `Node 3`, or just the type for an object that is no node. */
function builtName(state: State, o: ObjState): string {
  const label = nodeLabel(state, o);
  return state.plain?.has(o.oid) || label === o.type.name ? label : `${o.type.name} ${label}`;
}

/** The one object a child map or list holds now and did not before, with the key or index it sits at. */
function addedChild(before: State, after: State, oid: number): { at: number | Value; child: number } | undefined {
  const was = before.objects.get(oid), now = after.objects.get(oid);
  if (!now) return undefined;
  const had = new Set([...(was?.items ?? []), ...(was?.entries ?? []).map(([, v]) => v)].map(refOid));
  const added: { at: number | Value; child: number }[] = [];
  now.items.forEach((v, i) => { const r = refOid(v); if (r !== undefined && !had.has(r)) added.push({ at: i, child: r }); });
  for (const [k, v] of now.entries) { const r = refOid(v); if (r !== undefined && !had.has(r)) added.push({ at: k, child: r }); }
  return added.length === 1 ? added[0] : undefined;
}

/** Where a row is in its container: usually where it was last, or newest, so looking there keeps a build of many rows linear. */
function findRow<T>(list: readonly T[], is: (x: T) => boolean, last: number | undefined): number {
  for (const at of [last, list.length - 1]) if (at !== undefined && at >= 0 && at < list.length && is(list[at])) return at;
  return list.findIndex(is);
}

/** Primitives that change what is drawn even when no variable did. */
const CHANGES = new Set<Primitive>(["create", "remove", "move", "swap", "write", "link", "unlink", "push", "pop", "enqueue", "dequeue", "insert", "delete", "allocate", "release", "cell-update"]);

// How Python spells the two frames that are not calls. Only Python marks a receiver or runs a class body.
const CONSTRUCTOR = /^\s*def\s+__init__\s*\(/;

/** Objects whose type has no node in a recognised list, tree or graph, each with whether there are several of it. */
function plainObjects(events: readonly IrEvent[], rec: Recognition): Map<number, boolean> {
  const nodes = new Set(rec.structures.filter((x) => x.kind === "linked_list" || x.kind === "tree" || x.kind === "graph").flatMap((x) => x.oids));
  const byType = new Map<string, number[]>();
  for (const e of events) {
    if (e.k !== "obj.new" || e.snap.kind !== "object") continue;
    (byType.get(e.type.name) ?? byType.set(e.type.name, []).get(e.type.name)!).push(e.oid);
  }
  const out = new Map<number, boolean>();
  for (const oids of byType.values()) if (!oids.some((oid) => nodes.has(oid))) for (const oid of oids) out.set(oid, oids.length > 1);
  return out;
}

const TITLE: Record<PanelKind, string> = { array: "List", stack: "Stack", queue: "Queue", heap: "Heap", matrix: "Table", linked_list: "Linked list", tree: "Tree", graph: "Graph", callstack: "Call stack", calltree: "Call tree", string: "Text", set: "Set", map: "Map" };
const keyPart = (p: number | Value | undefined): string | undefined =>
  p === undefined ? undefined : typeof p === "number" ? String(p) : p.t === "int" ? String((p as { v: unknown }).v) : p.t === "str" ? `s:${(p as { v: string }).v}` : undefined;
const idx = (t?: OpTarget): number | undefined => (typeof t?.path?.[0] === "number" ? (t.path[0] as number) : undefined);
const compareRole = (why: string): Role => (why.endsWith("· match") ? "match" : why.endsWith("· differ") ? "differ" : "compare");
const SHARE_OPS = new Set(["swap", "write", "push", "pop", "enqueue", "dequeue", "insert", "delete", "cell_update", "relax", "link", "unlink"]);

/** A cell that holds a reference to an object this op changes, on a different panel. */
function lightHolders(panels: { oids: number[] }[], state: State, targets: { oid: number }[], hl: [string, Role][], role: Role) {
  const mutated = new Set(targets.map((t) => t.oid));
  if (!mutated.size) return;
  for (const p of panels) {
    const oid = p.oids[0];
    if (oid === undefined || mutated.has(oid)) continue;
    const o = state.objects.get(oid);
    if (!o) continue;
    if (o.kind === "list" || o.kind === "tuple") {
      const n = Math.min(o.items.length, CAP_CELLS);
      for (let k = 0; k < n; k++) {
        const v = o.items[k];
        if (v.t === "ref" && mutated.has(v.oid)) hl.push([`o:${oid}:${k}`, role]);
      }
    } else if (o.kind === "dict") {
      for (const [k, v] of o.entries) if (v.t === "ref" && mutated.has(v.oid)) hl.push([`o:${oid}:${valueKey(k)}`, role]);
    } else if (o.kind === "set") {
      for (const v of o.items) if (v.t === "ref" && mutated.has(v.oid)) hl.push([`o:${oid}:${valueKey(v)}`, role]);
    }
  }
}

/** A frame left without returning: an exit call ended the program, or an exception passed through. */
function leftEarly(name: string, e: IrEvent): string {
  const status = exitStatus(e);
  return status === undefined ? `${name} unwinds (exception)` : `${name} ends: the program exited with status ${status}`;
}

export class Engine {
  readonly steps: EngineStep[] = [];
  readonly panels: PanelSpec[] = [];
  /** Panel ids the user pinned. They take a large cell ahead of automatic focus. */
  pinned: string[] = [];
  readonly omitted: number = 0;
  /** Steps of the whole plan that come before `steps[0]`. */
  first = 0;
  /** Where the following page starts, when the plan was cut. */
  next?: number;
  readonly width: number;
  readonly height: number;
  /** Last progress var.set that earned its own semantic step (structured de-dupe). */
  private replay: Replay;
  private idCheckpoints: Map<number, string[]>[] = [];
  private K = 128;
  private graphPositions?: GraphLayout["pos"];
  private graphForm: GraphForm = "rows";
  private graphEnd: 0 | 1 = 0;
  private graphEndAssumed = false;
  private frontStacks = new Set<number>();
  private maxAbs = new Map<number, number>();
  /** Lowest and highest value each list ever held, zero included: the bar scale. */
  private range = new Map<number, [number, number]>();
  private matrixCells = new Map<number, number>();
  private matrixShape = new Map<number, [number, number]>();
  /** for a list drawn as a tree: the highest slot the run ever changed or filled */
  private changed = new Map<number, number>();
  private sourceLines = new Map<number, string[]>();
  private rowOf = new Map<number, [number, number]>();
  /** int variables that index a drawn sequence: used inside a subscript in the executed source AND in range (evidence, never names) */
  cursors: string[] = [];
  /** Evidence-backed window pairs (slice / while lo<=hi); drawn only while both ends are live. */
  windows: [string, string][] = [];
  /** matrix cell key -> seq of its first observed write, so computed cells stay distinct from the initial fill */
  private cellWritten = new Map<string, number>();
  private targets = new Map<string, Set<string>>();
  private fnTargets = new Map<string, Map<string, Set<string>>>();
  /** frame -> the definition it runs */
  private defOf = new Map<number, string>();
  private inclusive = new Set<string>();
  private accumulated = new Set<string>();
  private totals = new Map<string, string>();
  /** Standard output, shown on the last step: its order against the code is not recorded for every language. */
  private printed: string | null = null;
  /** observed calls (implicit scopes such as <genexpr> / <module> are folded away) */
  private calls = new Map<number, CallNode>();
  private callVis = new Map<number, number | undefined>();
  private tree: { nodes: CallNode[]; leaves: number; depth: number } | null = null;
  /** String shown at each step. After the frame returns, the last text stays so the panel does not go blank. */
  private stringAt: string[] = [];
  /** First heapq or priority-queue call for a list. Earlier steps are still an array. */
  private heapFrom = new Map<number, number>();

  private plain: ReadonlyMap<number, boolean>;
  constructor(private stream: IrStream, private rec: Recognition, private opts: EngineOptions = {}) {
    checkEvents(stream);
    this.width = opts.width ?? 1000;
    this.height = opts.height ?? 560;
    this.replay = new Replay(stream.events, opts.checkpointEvery ?? 2048);
    this.plain = plainObjects(stream.events, rec);
    for (const e of stream.events) {
      if (e.k !== "call.native" || !(e.fn.startsWith("heapq.heap") || e.fn.startsWith("std.priority_queue."))) continue;
      const a = e.args?.[0];
      if (a && a.t === "ref" && !this.heapFrom.has(a.oid)) this.heapFrom.set(a.oid, e.seq);
    }
    this.choose(opts);
    this.omitted = this.plan(opts.maxSteps ?? 20000);
    this.addCallTree();
  }

  /** Everything that was ever stored in these containers, rows and their records included. */
  private everHeld(roots: number[]): Set<number> {
    const held = new Set<number>();
    const into = new Set(roots);
    for (let depth = 0; depth < 2; depth++) {
      for (const e of this.stream.events) {
        const values = e.k === "obj.new" && into.has(e.oid) ? e.snap.items ?? [] : e.k === "obj.mut" && into.has(e.oid) ? [...(e.v ? [e.v] : []), ...(e.snap?.items ?? [])] : [];
        for (const v of values) { const r = refOid(v); if (r !== undefined) held.add(r); }
      }
      for (const oid of held) into.add(oid);
    }
    return held;
  }

  /** A neighbour row is already drawn, as the edges of its graph. */
  private graphRow(graph: number | undefined | null, list: number): boolean {
    if (graph === undefined || graph === null) return false;
    const o = this.replay.seek(this.stream.events.at(-1)?.seq ?? 0).objects.get(graph);
    return [...(o?.items ?? []), ...(o?.entries.map(([, v]) => v) ?? [])].some((v) => refOid(v) === list);
  }

  /** Rows, matrix or edge list as a graph at a state, with slot 0 judged on the whole run. */
  private adj(state: State, oid: number) {
    this.graphZero ??= (() => {
      const last = adjacency(this.replay.seek(this.stream.events.at(-1)?.seq ?? 0), oid, this.graphForm, this.graphEnd, false);
      return last.edges.some(([a, b]) => a === "i:0" || b === "i:0");
    })();
    return adjacency(state, oid, this.graphForm, this.graphEnd, this.graphZero);
  }
  private graphZero?: boolean;
  private graphWhole?: ReturnType<typeof interpretGraph>;
  /** The graph as the whole run leaves it; its direction is the one every step is drawn with. */
  private finalGraph(oid: number) {
    return (this.graphWhole ??= interpretGraph(this.adj(this.replay.seek(this.stream.events.at(-1)?.seq ?? 0), oid), this.graphForm));
  }

  /** The graph as it is drawn at the end: the one reading of it every consumer gets. */
  graphMeta(): GraphMeta | undefined {
    const oid = this.panels.find((p) => p.kind === "graph")?.oids[0];
    if (oid === undefined) return undefined;
    const model = this.finalGraph(oid);
    // `edges` are the links between two vertices; a vertex linking to itself is in `logical`.
    const edges: [string, string][] = model.edges.filter((e) => e.a !== e.b).map((e) => [e.a, e.b]);
    return { oid, directed: model.directed, directionKnown: model.directionKnown, nodes: model.keys.map((key) => ({ key, label: model.labels.get(key) ?? key })), edges, logical: model.edges, uncertain: model.uncertain };
  }

  // ---------------------------------------------------------------- panels
  private choose(opts: EngineOptions) {
    // Generic presentation shares plan() but draws no structure panels.
    if (opts.presentation === "generic") return;
    const rec = this.rec;
    const budget = opts.maxStructures && opts.maxStructures > 0 ? opts.maxStructures : Number.POSITIVE_INFINITY;
    const ps = choosePanels(rec, budget);
    // Every recognised structure is tracked. The stage draws four large and
    // lists the rest. maxStructures is the only ceiling, and it is optional.
    this.frontStacks = new Set(rec.structures.filter((x) => x.kind === "stack" && x.why.endsWith("which is the top")).flatMap((x) => x.oids));
    const graphWhy = rec.structures.find((x) => x.kind === "graph")?.why ?? "";
    this.graphForm = graphWhy.startsWith("an edge list") ? "records" : graphWhy.startsWith("an adjacency matrix") ? "cells" : "rows";
    if (opts.graphOid !== undefined && opts.graphOid !== null) this.panels.push({ id: "graph", kind: "graph", oids: [opts.graphOid], title: TITLE.graph });
    for (const p of ps) {
      if (this.panels.length >= budget) break;
      if (p.oids.some((oid) => this.panels.some((x) => x.oids.includes(oid)))) continue;
      this.panels.push({ id: `${p.kind}:${p.oids[0] ?? "main"}`, kind: p.kind, oids: p.oids, title: TITLE[p.kind] });
    }
    // Numeric list that findArray found but choosePanels omitted (no ops/reads yet).
    // Do not override an existing heap/stack/queue/map panel for the same oid.
    if (opts.arrayOid !== undefined && opts.arrayOid !== null && !this.panels.some((p) => p.oids.includes(opts.arrayOid!)) && !this.graphRow(opts.graphOid, opts.arrayOid)) {
      this.panels.push({ id: `array:${opts.arrayOid}`, kind: "array", oids: [opts.arrayOid], title: TITLE.array });
    }
    // String structures often have no object id in Recognition; still draw a text panel
    // when the stream itself carries a string value (do not retune the recogniser).
    if (!this.panels.some((p) => p.kind === "string") && this.panels.length < budget && this.tracedString()) {
      this.panels.push({ id: "string:main", kind: "string", oids: [], title: TITLE.string });
    }
    const inside = this.everHeld(this.panels.filter((p) => p.kind === "graph" || p.kind === "heap" || p.kind === "matrix").flatMap((p) => p.oids));
    for (let i = this.panels.length - 1; i >= 0; i--) if (this.panels[i].kind === "array" && this.panels[i].oids.every((oid) => inside.has(oid))) this.panels.splice(i, 1);
    for (const oid of this.referenceLists()) {
      const p = this.panels.find((x) => x.kind === "array" && x.oids.length === 1 && x.oids[0] === oid);
      if (p) { p.links = true; p.title = "References"; }
    }
    for (const tree of rec.indexTrees ?? []) {
      const p = this.panels.find((x) => x.kind === "array" && x.oids.length === 1 && x.oids[0] === tree.oid);
      if (p) { p.tree = tree; p.links = false; p.title = "Tree in a list"; }
    }
    if (opts.callStack ?? rec.structures.some((s) => s.kind === "call_tree")) this.panels.push({ id: "callstack", kind: "callstack", oids: [], title: TITLE.callstack });
  }

  private followed?: Followed;

  /**
   * Lists whose entries are positions in the same list, and which the program follows:
   * a variable that is repeatedly set to the entry at its own previous value (x = a[x]),
   * and at least one entry that names itself. The values are the recording's, and each step
   * counts only on a statement that ran and reads this list there. A list of positions that is only written, or never followed (the columns
   * of a board), stays a list.
   */
  private referenceLists(): number[] {
    const candidates = this.panels.filter((p) => p.kind === "array" && p.oids.length === 1).map((p) => p.oids[0]);
    if (!candidates.length) return [];
    const found: number[] = [];
    for (const oid of candidates) {
      const last = new Map<string, number>();
      const per = new Map<string, { hops: number; sets: number }>();
      const tables = (this.followed ??= new Followed(this.stream.events)).namesOf(oid);
      let selfNamed = false, looked = 0, seen = 0;
      for (const e of this.stream.events) {
        // A parameter is a first value: the first step of a lookup may be its only one.
        if (e.k === "frame.enter") { for (const arg of e.args ?? []) if (arg.v.t === "int") last.set(`${e.fr}:${arg.name}`, intValue(arg.v)); continue; }
        if (e.k !== "var.set" || e.scope !== "local" || e.v.t !== "int") continue;
        if (++seen > 6000 || looked > 800) break;
        const key = `${e.fr}:${e.name}`;
        const now = intValue(e.v);
        const before = last.get(key);
        last.set(key, now);
        // Binding a name again to what it already holds is neither a step nor a move elsewhere.
        if (before === undefined || before === now) continue;
        // Calls make fresh frames, so a name is judged over all of them; a step is counted within one.
        const stat = per.get(e.name) ?? per.set(e.name, { hops: 0, sets: 0 }).get(e.name)!;
        stat.sets++;
        if (before < 0) continue;
        const state = this.replay.seek(e.seq);
        const list = state.objects.get(oid);
        looked++;
        if (!list || list.items.length < 3 || list.items.length > CAP_NODES) continue; // bound the work before reading items
        const n = list.items.length;
        const ints = list.items.map((x) => (x.t === "int" ? intValue(x) : NaN));
        if (n < 3 || n > CAP_NODES || !ints.every((x) => Number.isInteger(x) && x >= -1 && x < n)) continue;
        if (ints.some((x, k) => x === k)) selfNamed = true;
        // Lining up is not enough: the statement that ran has to be one that reads this list there.
        const read = before < n && ints[before] === now ? this.followed.stepsBy(e.name, e.loc, tables) : "";
        if (read && this.followed.holds(state, e.fr, tables, read, oid)) stat.hops++;
      }
      // Every step counted was taken by value and by a statement that ran, so one is enough:
      // asking for more would draw one program as links on a long input and not on a short one.
      const follows = [...per.values()].some((s) => s.hops >= 1);
      if (follows && selfNamed) found.push(oid);
    }
    return found;
  }

  private tracedString(): boolean {
    return streamHasString(this.stream.events);
  }

  private panelOf(oid: number): PanelSpec | undefined {
    return this.panels.find((p) => p.oids.includes(oid));
  }

  // ---------------------------------------------------------------- plan
  private plan(maxSteps: number): number {
    const events = this.stream.events;
    const rec = this.rec;
    const childMaps = new Set(rec.structures.flatMap((x) => x.parts ?? []));
    const listPanels = this.panels.filter((p) => p.kind === "array" || p.kind === "stack" || p.kind === "queue" || p.kind === "heap" || p.kind === "set");
    const listOids = new Set(listPanels.map((p) => p.oids[0]));
    const nodePanelOids = new Set(this.panels.filter((p) => p.kind === "linked_list" || p.kind === "tree").flatMap((p) => p.oids));
    const panelOids = new Set(this.panels.flatMap((p) => p.oids));
    const hasFrames = this.panels.some((p) => p.kind === "callstack");
    const matrixInput = !hasFrames && this.panels[0]?.kind === "matrix";
    const graphPanel = this.panels.find((p) => p.kind === "graph");

    const hasString = this.panels.some((p) => p.kind === "string");
    const onPanel = (o: SemanticOpV1) => o.targets.some((t) => panelOids.has(t.oid) || this.rowParent(t.oid) !== undefined);
    // ops worth a step: anything on a drawn panel, every compare (they narrate decisions), visits (graph roles).
    // string panels have no object ids, so index/read/write/compare on a character still become steps.
    // Generic presentation: keep narration-bearing compares/selections (no panels/marks), drop the rest.
    const narrationOp = (o: SemanticOpV1) =>
      o.op === "compare" || o.why.startsWith("selection kept ") || o.why.startsWith("selection updated ");
    const ops = (this.opts.presentation === "generic"
      ? rec.ops.filter(narrationOp)
      : rec.ops.filter((o) => (o.op === "read" ? onPanel(o) || hasString : o.op === "compare" || o.op === "visit" || onPanel(o) || (hasString && o.op === "write") || panelOids.size === 0)))
      .sort((a, b) => Math.max(...a.evidence) - Math.max(...b.evidence) || a.seq - b.seq);
    const opAt = new Map<number, SemanticOpV1[]>();
    for (const o of ops) {
      const s = Math.max(...o.evidence);
      const l = opAt.get(s) ?? [];
      l.push(o);
      opAt.set(s, l);
    }
    // reads that coincide with a richer op on the same event say nothing new
    for (const [s, l] of opAt) if (l.length > 1) opAt.set(s, l.filter((o, q) => {
      if (o.op !== "read") return true;
      // An attribute read names a field the line used. Keep it beside a comparison.
      if (o.targets.some((t) => t.path?.[0] !== undefined && typeof t.path[0] !== "number")) return true;
      return !l.some((x, r) => r !== q && x.op !== "read");
    }));

    const state = emptyState();
    const before = emptyState();
    state.plain = before.plain = this.plain;
    let bi = 0;
    const ids = new Map<number, string[]>();
    let mint = 0;
    const fresh = (oid: number) => `${oid}:${mint++}`;
    const heapVotes = new Map<number, [number, number]>();
    const slotSeen = new Map<string, string[]>();
    const forwardVotes = new Map<string, Map<string, number>>();
    const pairSeen = new Map<string, string[]>();
    const walked = walkedFields(events.flatMap((e) => (e.k === "line" ? [this.lineOf(e.loc.f, e.loc.l) ?? ""] : [])));
    const created = new Set<number>();
    let sawLine = false;
    const linked = new Set<number>(); // nodes that have been part of the structure (a pointer in or out)
    // last event that sets a pointer from or to each node: a node detached for good is removed, a node
    // detached mid-rewire (in-place reversal) is not
    const lastLink = new Map<number, number>();
    if (nodePanelOids.size) {
      for (const e of events) if (e.k === "obj.mut" && nodePanelOids.has(e.oid)) {
        const r = refOid((e as { v?: Value }).v);
        if (r !== undefined && nodePanelOids.has(r)) { lastLink.set(e.oid, e.seq); lastLink.set(r, e.seq); }
      }
    }
    const maxLen = new Map<number, number>();
    let omitted = 0;
    let usedOps = 0;
    let capped = false;
    let resultText = "";
    let resultSeq: number | undefined;
    let unsaid = ""; // a return not yet told: the first step after it says it, later ones do not
    const liveBinds: Map<number, Map<string, LiveBind>> = new Map();
    const pending: Map<string, PendingChange> = new Map();

    const grain = this.opts.grain ?? "semantic";
    const cursors = new Set(discoverCursors(events, this.stream.sources.values()));
    const progress = this.progressNames(events, cursors);
    const loopSeen = new Map<string, string>();
    const anchored = new Set<number>();
    const loops = new LoopTracker(
      (f, l) => this.lineOf(f, l),
      (f) => { this.lineOf(f, 1); return this.sourceLines.get(f) ?? []; },
    );
    const from = this.opts.from ?? 0;
    let sawInput = false;
    const scopes = new ScopeTracker(
      (f, l) => this.lineOf(f, l),
      (f) => { this.lineOf(f, 1); return this.sourceLines.get(f) ?? []; },
    );
    // Where the event being planned ran. A return has left the stack, so it is read from just before.
    let ran: { at: State; fr: number | undefined } = { at: state, fr: undefined };
    // Steps before the page are planned, for what later steps build on, and then
    // let go of a whole identity checkpoint at a time.
    const drop = () => {
      const K = this.K;
      while (this.steps.length > K && (from === "end" ? this.steps.length >= maxSteps : this.first + K <= from)) {
        this.steps.splice(0, K);
        this.stringAt.splice(0, K);
        this.idCheckpoints.shift();
        this.first += K;
      }
    };
    const push = (s: Omit<EngineStep, "i">) => {
      if (this.steps.length >= maxSteps) return false;
      if (s.label === "Input") sawInput = true;
      if (this.steps.length % this.K === 0) this.idCheckpoints.push(new Map([...ids].map(([k, v]) => [k, v.slice()])));
      const live = hasString ? this.pickString(state) : undefined;
      this.stringAt.push(live || this.stringAt[this.stringAt.length - 1] || "");
      const looping = loops.current(state);
      const note = finishNote(pending, state, s.op?.decision?.expression ?? this.lineOf(s.fid, s.line), s.sentence, unsaid,
        this.standing(state, looping, s.label === "Done"));
      const scope = s.label === "Done" ? [] : scopes.path(ran.at, ran.fr);
      const drew = !!note?.changes.length || CHANGES.has(s.primitive);
      this.steps.push({ ...s, note, i: this.steps.length, scope, drew, ...(looping.length ? { iters: looping.slice() } : {}) });
      anchored.add(s.seq);
      unsaid = "";
      for (const op of s.ids) applyId(ids, op);
      drop();
      return true;
    };
    const returnedIndex = (v: Value | undefined): [string, Role][] => {
      if (!hasString || !v || v.t !== "int" || !("v" in v) || !Number.isInteger(v.v) || v.v < 0) return [];
      const text = this.stringAt[this.stringAt.length - 1] ?? "";
      return v.v < text.length ? [[`s:${v.v}`, "current"]] : [];
    };
    const holdsText = (fr: number | undefined): boolean => {
      if (!hasString || fr === undefined) return false;
      const text = this.stringAt[this.stringAt.length - 1] ?? "";
      if (!text) return false;
      const f = before.frames.find((x) => x.fr === fr);
      return !!f && Object.values(f.locals).some((v) => v.t === "str" && v.v === text);
    };
    const reconcile = (out: IdOp[]) => {
      for (const oid of listOids) {
        const o = state.objects.get(oid);
        if (!o) continue;
        const cur = simulate(ids.get(oid) ?? [], out.filter((x) => x.oid === oid));
        const n = o.items.length;
        if (cur.length > n) out.push({ oid, k: "trim", n });
        for (let q = cur.length; q < n; q++) out.push({ oid, k: "ins", i: q, id: fresh(oid) });
      }
    };

    const rowAt = new Map<number, number>(); // where a row was last found in its container
    const building = new Map<number, number>(); // constructing frame -> the object it makes
    const classes = new Set<number>(); // frames that are a class statement running, not a call
    const returnsValue = returning(events);
    // Events an operation already tells, and the containers whose other changes still need a step of their own.
    const told = new Set([...opAt.values()].flatMap((l) => l.flatMap((o) => o.evidence)));
    const containers = this.panels.filter((p) => p.kind !== "linked_list" && p.kind !== "tree" && p.kind !== "callstack" && p.kind !== "calltree" && p.kind !== "string");
    let alone: EngineStep | undefined;

    // CR-05: reads keyed by frame:line so transfer checks do not scan every op.
    const lineStops = new Map<string, number[]>();
    for (const ev of events) {
      if (ev.k !== "line" || !ev.loc) continue;
      const key = `${ev.fr}:${ev.loc.l}`;
      const list = lineStops.get(key);
      if (list) list.push(ev.seq); else lineStops.set(key, [ev.seq]);
    }
    const readsByLine = new Map<string, typeof ops>();
    for (const r of ops) {
      if (r.op !== "read" || r.fr === undefined || r.line === undefined) continue;
      const key = `${r.fr}:${r.line}`;
      const list = readsByLine.get(key) ?? [];
      list.push(r);
      readsByLine.set(key, list);
    }

    // Start step: the scene at the first recorded event (structures appear through create steps)
    const firstSeq = events.length ? events[0].seq : 0;
    for (let q = 0; q < events.length; q++) {
      const e = events[q];
      while (bi < events.length && events[bi].seq < e.seq) apply(before, events[bi++]);
      apply(state, e);
      const fr = (e as { fr?: number }).fr;
      ran = { at: e.k === "frame.exit" ? before : state, fr };
      if (e.k === "frame.enter") {
        const given = (e.args ?? []).filter((a) => !a.receiver);
        // A class statement runs as a frame, but nobody called it and what it hands back is not a result.
        if (this.classBody(e.fn.fid, e.fn.line, e.fn.name)) classes.add(e.fr!);
        scopes.call(e.fr!, e.fn.name, !!e.fn.implicit || classes.has(e.fr!)).args = given.slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 12)}`).join(", ") + (given.length > 3 ? ", …" : "");
      } else if (e.k === "frame.exit") {
        const left = before.frames.find((f) => f.fr === e.fr);
        const call = left && scopes.call(left.fr, left.name, !!left.implicit);
        if (call && e.how === "unwind") call.unwound = true;
        else if (call && !classes.has(e.fr!) && e.how === "return" && e.v && (e.v.t !== "none" || returnsValue.has(e.fr!))) call.result = short(state, e.v, 16);
      } else if (e.k === "line" && fr !== undefined) {
        scopes.step(fr, e.loc.f, e.loc.l, (name) => {
          const v = state.frames.find((f) => f.fr === fr)?.locals[name];
          return v && short(state, v, 16);
        });
      }
      if (e.k === "frame.exit" && e.how === "return" && e.v && e.v.t !== "none" && !classes.has(e.fr!)) {
        const name = before.frames.find((f) => f.fr === e.fr)?.name ?? "";
        if (name && !name.startsWith("<")) {
          resultText = `${name} returns ${short(state, e.v, 96)}`;
          resultSeq = e.seq;
          unsaid = resultText;
        }
      }
      if (e.k === "frame.exit" && e.how !== "yield" && e.fr !== undefined) liveBinds.delete(e.fr);
      absorb(liveBinds, pending, snapLive(state));
      this.track(e, state, panelOids, maxLen);
      if (hasFrames) this.noteCall(e, state);
      // obj.* events carry no location: use the line the active frame is on
      const top = running(state);
      const loc = e.loc ?? (top?.line !== undefined ? { f: top.fid ?? 0, l: top.line } : undefined);
      if (e.k === "line" && e.fr !== undefined) {
        const it = loops.step(e.fr, e.loc.f, e.loc.l, state);
        const value = it && state.frames.find((f) => f.fr === e.fr)?.locals[it.item];
        if (it && value) {
          const out: IdOp[] = [];
          reconcile(out);
          push({
            seq: e.seq, primitive: "pointer", label: "Next item",
            sentence: `${it.item} = ${short(state, value, 24)} · item ${it.k + 1} of ${it.total} in ${it.source}`,
            evidence: [e.seq], fid: e.loc.f, line: it.head, hl: [[`o:${it.oid}:${it.k}`, "current"]], ids: out,
          });
        }
      }
      // A tree or linked structure that arrives as an argument is complete at the call,
      // not at the first object allocation. Starting there shows the input, not an empty frame.
      const deferInput = nodePanelOids.size > 0 && !hasFrames;
      if (!matrixInput && !deferInput && (e.seq === firstSeq || (q === 0 && firstSeq > events.length))) {
        const out: IdOp[] = [];
        reconcile(out);
        push({ seq: e.seq, primitive: "none", label: "Start", sentence: "Start", evidence: [], fid: loc?.f, line: loc?.l, hl: [], ids: out });
      }
      if (deferInput && !sawLine && e.k === "frame.enter" && !e.fn.implicit && !sawInput) {
        const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 8)}`).join(", ");
        const out: IdOp[] = [];
        reconcile(out);
        push({ seq: e.seq, primitive: "none", label: "Input", sentence: args ? `Call ${e.fn.name}(${args})` : `Call ${e.fn.name}()`, evidence: [e.seq], fid: e.fn.fid ?? loc?.f, line: e.fn.line ?? loc?.l, hl: [], ids: out });
      }
      // ---- creation of drawn objects (the panel object itself, or a node joining a node structure)
      if (e.k === "line") sawLine = true;
      // objects first seen while the call is being set up (arguments) existed before: part of Start
      if (e.k === "obj.new" && panelOids.has(e.oid) && !created.has(e.oid) && ((e.seq > firstSeq && sawLine) || (matrixInput && this.panelOf(e.oid)?.kind === "matrix"))) {
        created.add(e.oid);
        const out: IdOp[] = [];
        reconcile(out);
        const node = nodePanelOids.has(e.oid);
        const spec = this.panelOf(e.oid)!;
        const items = state.objects.get(e.oid)?.items ?? [];
        const shape = spec.kind === "matrix" ? ` with ${items.length} rows` : "";
        const input = !sawLine && matrixInput;
        let sentence = input ? `Input table${shape}` : node ? `Allocate a ${e.type.name}` : `Create the ${TITLE[spec.kind].toLowerCase()}${shape}`;
        // A new outer list may reuse the exact row objects of a live local.
        // Identity, order and length must all agree before describing sharing.
        if (spec.kind === "array" && items.length && items.every((v) => v.t === "ref") && top) {
          for (const [name, v] of Object.entries(top.locals)) {
            if (v.t !== "ref" || v.oid === e.oid) continue;
            const source = state.objects.get(v.oid);
            if (source?.kind !== "list" || source.trunc || source.items.length !== items.length) continue;
            if (!items.every((x, i) => refOid(x) === refOid(source.items[i]))) continue;
            sentence = `Create a new list sharing ${items.length} ${items.length === 1 ? "item" : "items"} with ${name}`;
            break;
          }
        }
        push({ seq: e.seq, primitive: node ? "allocate" : "create", label: input ? "Input" : node ? "Allocate" : "Create", sentence,
          evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: node ? [[`n:${e.oid}`, "focus"]] : [], ids: out });
      }
      // A node put into another node's child map or list is a link being made.
      // A native map or list is often recorded as replaced whole: the child is the one it did not hold before.
      const linkedChild = e.k !== "obj.mut" || !childMaps.has(e.oid) ? undefined : e.v ? { at: e.path?.[0], child: refOid(e.v) } : addedChild(before, state, e.oid);
      if (e.k === "obj.mut" && linkedChild?.child !== undefined && nodePanelOids.has(linkedChild.child)) {
        const child = linkedChild.child;
        for (const [owner, o] of state.objects) {
          const field = nodePanelOids.has(owner) ? o.entries.find(([, v]) => refOid(v) === e.oid)?.[0] : undefined;
          const at = linkedChild.at;
          if (field?.t !== "str" || at === undefined) continue;
          const key = typeof at === "number" ? String(at) : short(state, at, 6);
          push({ seq: e.seq, primitive: "link", label: "Link", sentence: `Link ${o.type.name}.${field.v}[${key}] → ${state.objects.get(child)!.type.name}`,
            evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: [[`e:${owner}>${child}`, "link"], [`n:${child}`, "focus"]], ids: [] });
          break;
        }
      }
      // A single-line loop can update an index before the next line stop.
      // Require the actual binding change as well as the source increment.
      if (e.k === "var.set" && e.scope === "local" && e.v.t === "int") {
        const prev = this.steps.at(-1);
        const op = prev?.op;
        if (prev && op?.decision?.effect === "enter loop" && op.fr === e.fr && prev.seq === e.seq - 1) {
          const line = this.lineOf(prev.fid, prev.line) ?? "";
          const inc = /\)\s*(?:([a-zA-Z_]\w*)\s*(\+\+|--)|(\+\+|--)\s*([a-zA-Z_]\w*))\s*;\s*$/.exec(line);
          const from = numeric(before.frames.find((f) => f.fr === e.fr)?.locals[e.name]);
          const to = numeric(e.v);
          if (inc && (inc[1] ?? inc[4]) === e.name && from !== null && to !== null && to - from === ((inc[2] ?? inc[3]) === "++" ? 1 : -1)) {
            push({ seq: e.seq, primitive: "pointer", label: "Update", sentence: `${e.name} changes from ${from} to ${to}`,
              evidence: [prev.seq, e.seq], fid: prev.fid, line: prev.line, hl: prev.hl.slice(), ids: [] });
          }
        }
      }
      // ---- pointer moves inside node structures (cur = cur.next): names are captions only
      if (e.k === "var.set" && nodePanelOids.has(refOid(e.v) ?? -1) && e.seq > firstSeq && !opAt.has(e.seq)) {
        const target = refOid(e.v)!;
        const o = state.objects.get(target);
        const what = `${e.name} → node ${o ? short(state, { t: "ref", oid: target } as Value) : "?"}`;
        const prev = this.steps[this.steps.length - 1];
        // a tuple assignment (prev, cur = cur, cur.next) binds several names on one line: one step
        if (prev && prev.primitive === "pointer" && prev.line === loc?.l && e.seq - prev.seq <= 4 && this.steps.length < maxSteps) {
          prev.seq = e.seq;
          anchored.add(e.seq);
          prev.evidence.push(e.seq);
          prev.sentence += `, ${what}`;
          prev.hl.push([`n:${target}`, "current"]);
        } else {
          push({ seq: e.seq, primitive: "pointer", label: "Move pointer", sentence: `Point ${what}`,
            evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: [[`n:${target}`, "current"]], ids: [] });
        }
      }
      // ---- release: the last reference to a node that already left the structure goes away
      if (e.k === "var.set" && e.seq > firstSeq) {
        const f = before.frames.find((x) => x.fr === e.fr);
        const r = refOid(f?.locals[e.name]);
        if (r !== undefined && linked.has(r) && refOid(e.v) !== r) {
          if (this.detached(state, r, nodePanelOids) && !this.referenced(state, r)) {
            const n = state.objects.get(r);
            push({ seq: e.seq, primitive: "release", label: "Release", sentence: `Node ${n ? short(state, { t: "ref", oid: r } as Value) : "?"} has no references left`,
              evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: [], ids: [] });
            linked.delete(r);
          }
        }
      }
      if (e.k === "obj.mut" && nodePanelOids.has(e.oid)) {
        const r = refOid((e as { v?: Value }).v);
        if (r !== undefined && nodePanelOids.has(r)) { linked.add(e.oid); linked.add(r); }
      }
      // ---- frames
      if (e.seq > firstSeq && (e.k === "frame.enter" || (e.k === "frame.exit" && e.how !== "yield"))) {
        const depth = state.frames.length;
        if (e.k === "frame.enter") {
          const self = refOid(e.args?.find((a) => a.receiver)?.v);
          if (self !== undefined && this.definedAt(e.fn.fid, e.fn.line, CONSTRUCTOR)) building.set(e.fr!, self);
          const cs = this.panels.find((p) => p.kind === "callstack");
          // Without a call-stack panel a call still says why the locals change. Making an object is told by
          // its allocation, the outermost call by Start, and an input's call by its own step.
          const shown = cs ? true : depth > 1 && !e.fn.implicit && !classes.has(e.fr!) && !building.has(e.fr!) && !this.steps.at(-1)?.evidence.includes(e.seq);
          if (shown) {
            if (cs) cs.heat = (cs.heat ?? 0) + 1;
            const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 8)}`).join(", ");
            const collapse = !!cs && depth === CAP_FRAMES + 1;
            // Highlight the call site (the caller's current line), not the callee's `def`.
            // A top-level entry has no caller, so the function's own line still stands.
            const caller = running(before);
            const callFid = caller ? caller.fid : (e.fn.fid ?? loc?.f);
            const callLine = caller ? caller.line : (e.fn.line ?? loc?.l);
            push({ seq: e.seq, primitive: collapse ? "collapse" : "frame-enter", label: collapse ? "Collapse" : "Call", sentence: `Call ${e.fn.name}(${args})${collapse ? " — older frames fold away" : ""}`,
              evidence: [e.seq], fid: callFid, line: callLine, hl: hasFrames ? [[`f:${e.fr}`, "frame-top"]] : [], ids: [] });
          }
        } else {
          const leaving = before.frames.find((f) => f.fr === e.fr);
          const name = leaving?.name ?? "The function";
          const made = building.get(e.fr!);
          const own = before.frames.length > 1 && !classes.has(e.fr!) && (!leaving?.implicit || made !== undefined);
          const shown = hasFrames || own || returnedIndex(e.v).length > 0 || holdsText(e.fr);
          if (shown) {
            const expand = hasFrames && depth === CAP_FRAMES;
            const nothing = !e.v || e.v.t === "none";
            const object = made === undefined ? undefined : state.objects.get(made);
            const out = e.how === "unwind" ? leftEarly(name, e)
              : object && nothing ? `${builtName(state, object)} is ready`
              : nothing && (!e.v || !returnsValue.has(e.fr!)) ? `Return from ${name}`
              : `${name} returns ${short(state, e.v, hasFrames ? 12 : 16)}`;
            push({ seq: e.seq, primitive: expand ? "expand" : "frame-exit", label: expand ? "Expand" : "Return", sentence: out + (expand ? " — folded frames return to view" : ""),
              evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: returnedIndex(e.v), ids: [] });
          }
        }
      }
      // ---- semantic ops landing on this event
      for (const o of opAt.get(e.seq) ?? []) {
        while (bi < events.length && events[bi].seq < Math.min(...o.evidence)) apply(before, events[bi++]);
        const out: IdOp[] = [];
        const t0 = o.targets[0], t1 = o.targets[1];
        if (t0 && listOids.has(t0.oid)) {
          const oid = t0.oid;
          const i = idx(t0);
          const cur = ids.get(oid) ?? [];
          if (o.op === "swap" && i !== undefined && idx(t1) !== undefined) out.push({ oid, k: "swap", i, j: idx(t1)! });
          else if (o.op === "push" || o.op === "enqueue") out.push({ oid, k: "ins", i: cur.length, id: fresh(oid) });
          else if (o.op === "insert") out.push({ oid, k: "ins", i: i ?? cur.length, id: fresh(oid) });
          else if (o.op === "pop") out.push({ oid, k: "del", i: i ?? cur.length - 1 });
          else if (o.op === "dequeue") out.push({ oid, k: "del", i: i ?? 0 });
          else if (o.op === "delete" && i !== undefined) out.push({ oid, k: "del", i });
        }
        reconcile(out);
        const { sentence, label } = describe(o, state, before);
        let primitive: Primitive = OP_PRIMITIVE[o.op] ?? "highlight";
        let shift: EngineStep["shift"];
        let sent = sentence, lab = label;
        if (o.op === "write" && t0 && i0(t0) !== undefined && this.rowParent(t0.oid) !== undefined) primitive = "cell-update";
        // A write that copies a neighbour is a shift only when a recorded read of
        // that neighbour on the same statement names the source. Equal neighbours
        // alone (e.g. a literal a[1] = 7 next to a 7) are not enough.
        if (o.op === "write" && t0 && listOids.has(t0.oid) && i0(t0) !== undefined) {
          const k = i0(t0)!;
          const pv = before.objects.get(t0.oid)?.items ?? [];
          const nv = state.objects.get(t0.oid)?.items[k];
          const readSlots = new Set<number>();
          for (const t of o.targets) {
            if (t.oid === t0.oid && typeof t.path?.[0] === "number" && t.path[0] !== k) readSlots.add(t.path[0]);
          }
          // Only this execution's reads: an earlier run of the line read for an earlier write.
          const stops = lineStops.get(`${o.fr}:${o.line}`) ?? [];
          const began = stops[lastAtMost(stops, o.seq, (x) => x)] ?? 0;
          const lineReads = readsByLine.get(`${o.fr}:${o.line}`) ?? [];
          for (let q = lastAtMost(lineReads, o.seq, (x) => x.seq); q >= 0 && lineReads[q].seq >= began; q--) {
            const r = lineReads[q];
            for (const t of r.targets) {
              if (t.oid === t0.oid && typeof t.path?.[0] === "number" && t.path[0] !== k) readSlots.add(t.path[0]);
            }
          }
          const matches = [k - 1, k + 1].filter(
            (nb) =>
              readSlots.has(nb) &&
              nv &&
              pv[nb] &&
              pv[k] &&
              valueKey(pv[nb]) === valueKey(nv) &&
              valueKey(pv[k]) !== valueKey(nv),
          );
          if (matches.length === 1) {
            shift = { oid: t0.oid, from: matches[0], to: k };
            const list = listName(state, t0.oid);
            const slot = (i: number) => (list ? `${list}[${i}]` : `slot ${i}`);
            primitive = "move"; lab = "Shift"; sent = `${slot(k)} now holds ${short(state, nv)}, matching ${slot(matches[0])}`.replace(/^s/, "S");
          }
        }
        // a node with no pointer in or out has left the structure
        const gone = [t0, t1].find((t) => t && nodePanelOids.has(t.oid) && this.detached(state, t.oid, nodePanelOids));
        if ((o.op === "unlink" || o.op === "link" || o.op === "delete") && gone && (lastLink.get(gone.oid) ?? 0) <= e.seq) {
          primitive = "remove"; lab = "Remove";
          const n = state.objects.get(gone.oid);
          sent = `${sentence}; node ${n ? short(state, { t: "ref", oid: gone.oid } as Value) : "?"} leaves the structure`;
        }
        const hl: [string, Role][] = [];
        const touched = new Set<PanelSpec>();
        for (const t of o.targets) {
          const parent = this.rowParent(t.oid);
          const spec = this.panelOf(t.oid) ?? (parent ? this.panelOf(parent[0]) : undefined);
          if (spec) touched.add(spec);
        }
        for (const spec of touched) {
          spec.heat = (spec.heat ?? 0) + 1;
          if (o.op !== "read" && o.op !== "compare") spec.writes = (spec.writes ?? 0) + 1;
        }
        const role: Role = o.decision ? (o.decision.outcome ? "match" : "differ") : o.op === "compare" ? compareRole(o.why) : (OP_ROLE[o.op] ?? "focus");
        const graphKeys = graphPanel ? new Set(this.adj(state, graphPanel.oids[0]).keys) : null;
        for (const t of o.targets) {
          const parent = this.rowParent(t.oid);
          if (parent && typeof t.path?.[0] === "number") {
            const cell = `o:${parent[0]}:${parent[1]},${t.path[0]}`;
            hl.push([cell, role]);
            if ((o.op === "write" || o.op === "cell_update" || o.op === "relax") && !this.cellWritten.has(cell)) this.cellWritten.set(cell, e.seq);
          }
          const a = keyPart(t.path?.[0]), b = keyPart(t.path?.[1]);
          const cellKey = a === undefined ? `n:${t.oid}` : b === undefined ? `o:${t.oid}:${a}` : `o:${t.oid}:${a},${b}`;
          hl.push([cellKey, role]);
          if ((o.op === "write" || o.op === "cell_update" || o.op === "relax") && b !== undefined && this.panelOf(t.oid)?.kind === "matrix" && !this.cellWritten.has(cellKey)) this.cellWritten.set(cellKey, e.seq);
          if (graphPanel && t.path?.[0] !== undefined && typeof t.path[0] !== "number") hl.push([`gk:${valueKey(t.path[0])}`, role]);
          // A numeric slot that is also a graph node (dist[u] = …) lights that node too.
          if (graphKeys && typeof t.path?.[0] === "number") {
            const gk = valueKey({ t: "int", v: t.path[0] });
            if (graphKeys.has(gk)) hl.push([`gk:${gk}`, role]);
          }
          if (graphPanel && listOids.has(t.oid) && (o.op === "push" || o.op === "enqueue" || o.op === "insert")) {
            const items = state.objects.get(t.oid)?.items ?? [];
            const v = i0(t) !== undefined ? items[i0(t)!] : items[items.length - 1];
            const gk = this.graphKey(state, v);
            if (gk) hl.push([`gk:${gk}`, "frontier"]);
          }
        }
        if ((o.op === "link" || o.op === "unlink") && t0 && t1) hl.push([`e:${t0.oid}>${t1.oid}`, "link"]);
        if (hasString) {
          for (const t of o.targets) {
            if (t.oid !== STR_CELL) continue;
            const si = idx(t);
            if (si !== undefined) hl.push([`s:${si}`, role]);
          }
        }
        if (o.op === "compare") {
          const chars = o.targets.filter((t) => t.oid === STR_CELL && typeof t.path?.[0] === "number").map((t) => t.path![0] as number);
          if (chars.length >= 2) hl.push([`cmp:${chars[0]}>${chars[1]}`, role]);
          const byOid = new Map<number, number[]>();
          for (const t of o.targets) {
            if (t.oid < 0 || typeof t.path?.[0] !== "number") continue;
            const ix = byOid.get(t.oid) ?? [];
            ix.push(t.path[0] as number);
            byOid.set(t.oid, ix);
          }
          for (const [oid, ix] of byOid) if (ix.length >= 2) hl.push([`arc:${oid}:${ix[0]}>${ix[1]}`, role]);
        }
        if (SHARE_OPS.has(o.op)) lightHolders(this.panels, state, o.targets, hl, role);
        // Generic has no panels — keep the sentence, drop marks that would target undrawn cells.
        const marks = this.opts.presentation === "generic" ? [] : hl;
        if (push({ seq: e.seq, primitive, shift, label: lab, sentence: sent, op: o, evidence: o.evidence, fid: o.fid ?? loc?.f, line: o.line ?? loc?.l, hl: marks, ids: out })) usedOps++;
      }
      // ---- a drawn container, or one written inside it, changed and no operation will say so
      if (e.k === "obj.mut" && e.seq > firstSeq && !told.has(e.seq) && this.steps.at(-1)?.seq !== e.seq && this.opts.presentation !== "generic") {
        const change = this.containerChange(state, containers, e, rowAt);
        if (change) {
          const prev = this.steps.at(-1);
          // Several changes on one stop of one line are one step.
          if (alone && prev === alone && prev.line === loc?.l && e.seq - prev.seq <= 4) {
            prev.seq = e.seq;
            anchored.add(e.seq);
            prev.evidence.push(e.seq);
            prev.sentence += `, ${change.sentence[0].toLowerCase()}${change.sentence.slice(1)}`;
            prev.hl.push(...change.hl);
          } else {
            const out: IdOp[] = [];
            reconcile(out);
            if (push({ seq: e.seq, primitive: change.primitive, label: change.label, sentence: change.sentence, evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: change.hl, ids: out })) alone = this.steps.at(-1);
          }
        }
      }
      // ---- run-wide facts for stable layout: heap root slot, slots, bar scale
      if (e.k === "obj.mut" || e.k === "obj.new") {
        const oid = (e as { oid: number }).oid;
        const spec = this.panelOf(oid);
        if (spec?.kind === "heap") {
          const vals = (state.objects.get(oid)?.items ?? []).map((v) => heapKey(state, v));
          const votes = heapVotes.get(oid) ?? [0, 0];
          if (vals.length >= 3) { if (heapOk(vals, 0)) votes[0]++; if (heapOk(vals, 1)) votes[1]++; }
          heapVotes.set(oid, votes);
        }
        if (spec?.tree) {
          // A write names its slot. A list recorded whole (a C++ vector) shows its changes as what it holds.
          const slot = e.k === "obj.mut" ? e.path?.[0] : undefined;
          let top = typeof slot === "number" ? slot : -1;
          if (top < 0) { const items = state.objects.get(oid)?.items ?? []; top = items.length - 1; while (top >= 0 && emptySlot(items[top])) top--; }
          this.changed.set(oid, Math.max(this.changed.get(oid) ?? -1, top));
        }
        if (spec && (spec.kind === "array" || spec.kind === "stack" || spec.kind === "queue")) {
          const items = state.objects.get(oid)?.items ?? [];
          for (const v of items) {
            const n = numeric(v);
            if (n === null) continue;
            this.maxAbs.set(oid, Math.max(this.maxAbs.get(oid) ?? 0, Math.abs(n)));
            const [low, high] = this.range.get(oid) ?? [0, 0];
            this.range.set(oid, [Math.min(low, n), Math.max(high, n)]);
          }
        }
        if (spec && (spec.kind === "linked_list" || spec.kind === "tree")) {
          const nodes = new Set(spec.oids.filter((x) => state.objects.has(x)));
          if (spec.kind === "linked_list") {
            const fields = pointerSlots(state, nodes);
            const pair = pairSeen.get(spec.id);
            if (!pair && fields.length === 2 && mutualSlots(state, nodes, fields[0], fields[1])) pairSeen.set(spec.id, fields);
          }
          const s = nodeSlots(state, spec.kind === "linked_list" ? liveNodes(state, nodes) : nodes);
          if (spec.kind === "linked_list" && s.length === 1) {
            // Settled states agree on the forward field; a half-rewired one offers both.
            const votes = forwardVotes.get(spec.id) ?? forwardVotes.set(spec.id, new Map()).get(spec.id)!;
            votes.set(s[0], (votes.get(s[0]) ?? 0) + 1);
          }
          if (s.length >= (slotSeen.get(spec.id)?.length ?? 0)) slotSeen.set(spec.id, s);
        }
      }
      if (!anchored.has(e.seq)) {
        if (this.opts.presentation === "generic") {
          this.genericPresent(e, before, state, loc, grain, push, q);
        } else if (grain !== "semantic") {
          this.extraStep(e, before, state, loc, cursors, grain, push, q);
        } else {
          this.promoteSemantic(e, before, state, loc, cursors, progress, loopSeen, events, opAt, push, q);
        }
      }
      // Early-exit: once the step cap is reached, do not apply the rest of a huge write-heavy stream.
      if (this.steps.length >= maxSteps) {
        const unusedOps = Math.max(0, ops.length - usedOps);
        // Include the current event and the unplanned tail (use loop index, not indexOf).
        const remainingEvents = Math.max(0, events.length - q);
        omitted += Math.max(unusedOps, remainingEvents);
        capped = true;
        this.next = this.first + this.steps.length - 1;
        break;
      }
    }
    if (!this.steps.length) push({ seq: 0, primitive: "none", label: "Start", sentence: "Start", evidence: [], hl: [], ids: [] });
    // Done: the final replayed state. Sorted array slots get settled roles so the
    // legend/colour match M2 array presentation (presentation adapter meta alone
    // does not paint Engine marks).
    // A capped plan stops at maxSteps and does not pretend the program finished.
    if (this.opts.done && !capped) {
      const out: IdOp[] = [];
      reconcile(out);
      const answer = this.finishedAnswer(resultText);
      const evidence = [resultSeq, this.stream.end?.seq].filter((s): s is number => s !== undefined);
      const doneSeq = this.stream.end?.seq ?? resultSeq ?? (events[events.length - 1]?.seq ?? 0);
      const hl: [string, Role][] = [];
      for (const p of this.panels) {
        if (p.kind !== "array") continue;
        const oid = p.oids[0];
        if (oid === undefined) continue;
        const items = state.objects.get(oid)?.items ?? [];
        if (!items.length) continue;
        const nums = items.map((v) => numeric(v));
        if (nums.some((n) => n === null)) continue;
        if (!nums.every((v, q) => q === 0 || (nums[q - 1] as number) <= (v as number))) continue;
        for (let k = 0; k < items.length; k++) hl.push([`o:${oid}:${k}`, "settled"]);
      }
      push({ seq: doneSeq, primitive: "highlight", label: "Done", sentence: answer.text ? `Finished · ${answer.text}` : "Finished", evidence, fid: answer.fid, line: answer.line, hl, ids: out });
    }

    if (this.panels.some((p) => p.kind === "array" || p.kind === "string")) {
      this.cursors = discoverCursors(events, this.stream.sources.values());
      this.targets = cursorTargets(this.stream.sources.values());
      this.fnTargets = this.targetsByFunction(events);
      this.windows = discoverWindows(this.stream.sources.values());
      this.inclusive = inclusiveWindows(this.stream.sources.values());
    }
    for (const p of this.panels) {
      if (p.kind === "heap") { const [b0, b1] = heapVotes.get(p.oids[0]) ?? [0, 0]; p.base = b1 > b0 ? 1 : 0; }
      if (p.kind === "array") p.bars = !p.tree && (maxLen.get(p.oids[0]) ?? 0) > 24 && (this.maxAbs.get(p.oids[0]) ?? 0) > 0;
      if (p.kind === "linked_list" || p.kind === "tree") p.slots = slotSeen.get(p.id) ?? [];
      const forward = [...(forwardVotes.get(p.id) ?? [])].sort((a, b) => b[1] - a[1])[0];
      const pair = pairSeen.get(p.id);
      if (pair) {
        // Neither field order nor a walk backwards says which way a doubly linked list runs. The
        // program's own walk does when it advances a cursor along one field, unless that field is
        // named as the link back: then both links are drawn and no start is claimed.
        const along = pair.filter((f) => walked.has(f));
        p.twoWay = along.length !== 1 || BACK_LINK.test(along[0]);
        // Both ways: the order the boxes are laid in claims nothing, so it only has to be stable.
        const ahead = pair.filter((f) => !BACK_LINK.test(f));
        const first = ahead.length === 1 ? ahead[0] : forward && pair.includes(forward[0]) ? forward[0] : pair[0];
        p.slots = p.twoWay ? [first, ...pair.filter((f) => f !== first)] : along;
      } else if (forward) p.slots = [forward[0]];
      p.caption = this.captionFor(p);
    }
    if (graphPanel) {
      const oid = graphPanel.oids[0];
      ({ at: this.graphEnd, assumed: this.graphEndAssumed } = endpointPosition(state, oid));
      const adj = this.adj(state, oid);
      this.graphPositions = layoutGraphLayers(adj.keys, adj.edges);
    }
    for (const p of this.panels) {
      if (p.kind === "graph") p.extent = Math.max(1, this.graphPositions?.size ?? 1);
      else if (p.kind === "matrix") { p.extent = Math.max(1, this.matrixCells.get(p.oids[0]) ?? 1); p.grid = this.matrixShape.get(p.oids[0]); }
      else if (p.kind === "tree" || p.kind === "linked_list") p.extent = Math.max(1, p.oids.length);
      else if (p.kind === "array") p.extent = Math.max(1, Math.min(CAP_CELLS, maxLen.get(p.oids[0]) ?? (p.oids.length || 1)));
      else p.extent = Math.max(1, maxLen.get(p.oids[0]) ?? (p.oids.length || 1));
    }
    if (omitted && this.steps.length) {
      // The plan stops here; what the program ended with does not. The summary
      // takes the last slot of the budget and shows the last recorded state.
      const cut = this.steps.length >= maxSteps ? this.steps.pop()! : this.steps.at(-1)!;
      if (this.steps.at(-1) !== cut) omitted += 1;
      this.steps.push({ ...cut, i: this.steps.length, seq: events.at(-1)?.seq ?? cut.seq, primitive: "none", label: "More", evidence: [], hl: [], ids: [], op: undefined, note: undefined, scope: [], drew: false,
        sentence: `${omitted} further steps are not drawn (step cap). This is the last recorded state; the events and inspector have the rest` });
    }
    this.steps.forEach((s, i) => { s.i = i; });
    return omitted;
  }

  private noteCall(e: IrEvent, state: State) {
    if (e.k === "frame.enter") {
      const implicit = !!e.fn.implicit;
      const vp = e.parent === undefined ? undefined : (this.callVis.has(e.parent) && this.calls.has(e.parent) ? e.parent : this.callVis.get(e.parent));
      this.callVis.set(e.fr, implicit ? vp : undefined);
      if (implicit) return;
      const args = (e.args ?? []).filter((a) => a.v.t !== "ref").slice(0, 3).map((a) => short(state, a.v, 6)).join(", ");
      this.calls.set(e.fr, { fr: e.fr, parent: vp, label: `${e.fn.name}(${args})`, enter: e.seq, col: 0, depth: 0 });
    } else if (e.k === "frame.exit" && e.how !== "yield") {
      const c = this.calls.get(e.fr);
      if (c) { c.exit = e.seq; const exited = exitStatus(e) !== undefined; c.unwound = e.how === "unwind" && !exited; c.ret = exited ? "exit" : e.v ? short(state, e.v, 8) : ""; }
    }
  }

  /** Tidy tree: leaves take consecutive columns, parents sit over their children. Only for trees small enough to read. */
  private addCallTree() {
    if (!this.panels.some((p) => p.kind === "callstack")) return;
    const nodes = [...this.calls.values()];
    if (nodes.length < 3 || nodes.length > 260 || this.panels.length >= 4) return;
    const kids = new Map<number | undefined, CallNode[]>();
    for (const n of nodes) { const k = n.parent !== undefined && this.calls.has(n.parent) ? n.parent : undefined; (kids.get(k) ?? kids.set(k, []).get(k)!).push(n); }
    if (![...kids.keys()].some((k) => k !== undefined)) return; // no nesting among visible calls: the stack says it all
    let leaf = 0, depth = 0;
    const place = (n: CallNode, d: number): number => {
      n.depth = d; depth = Math.max(depth, d);
      const ch = kids.get(n.fr) ?? [];
      if (!ch.length) { n.col = leaf++; return n.col; }
      const cols = ch.map((c) => place(c, d + 1));
      n.col = (cols[0] + cols[cols.length - 1]) / 2;
      return n.col;
    };
    for (const r of kids.get(undefined) ?? []) place(r, 0);
    if (leaf > 140) return;
    this.tree = { nodes, leaves: Math.max(1, leaf), depth };
    this.panels.unshift({ id: "calltree", kind: "calltree", oids: [], title: TITLE.calltree, extent: nodes.length, heat: nodes.length });
  }

  /** Whether the source line a frame starts at, past any decorators, is of this form. */
  private definedAt(fid: number | undefined, line: number | undefined, form: RegExp): boolean {
    if (fid === undefined || line === undefined) return false;
    return form.test(this.headerOf(fid, line));
  }

  private headers = new Map<string, string>();
  /**
   * The line a frame starting at `line` is declared on, past its decorators. Looked
   * up once, and not far: a recording's source can be any number of `@` lines.
   */
  private headerOf(fid: number, line: number): string {
    const key = `${fid}:${line}`;
    let text = this.headers.get(key);
    if (text === undefined) {
      // Counted, not compared with `line`: a recording's line number can be text.
      let at = Number(line);
      for (let past = 0; past < 64 && /^\s*@/.test(this.lineOf(fid, at) ?? ""); past++) at++;
      this.headers.set(key, (text = this.lineOf(fid, at) ?? ""));
    }
    return text;
  }

  /** A class statement running: the frame is named for the class its own line declares. */
  private classBody(fid: number | undefined, line: number | undefined, name: string): boolean {
    if (fid === undefined || line === undefined) return false;
    return /^\s*class\s+([A-Za-z_]\w*)/.exec(this.headerOf(fid, line))?.[1] === name;
  }

  /** A change to a drawn container, or to a list, set or map held in one, told from the recorded operation. */
  private containerChange(state: State, panels: PanelSpec[], e: Extract<IrEvent, { k: "obj.mut" }>, rowAt: Map<number, number>): { sentence: string; label: string; primitive: Primitive; hl: [string, Role][] } | undefined {
    for (const p of panels) {
      const root = p.oids[0];
      const o = root === undefined ? undefined : state.objects.get(root);
      if (!o) continue;
      const hl: [string, Role][] = [];
      let at = "";
      if (e.oid !== root) {
        const kind = state.objects.get(e.oid)?.kind;
        if (kind !== "list" && kind !== "set" && kind !== "dict" && kind !== "deque") continue;
        const index = findRow(o.items, (v) => refOid(v) === e.oid, rowAt.get(e.oid));
        const slot0 = findRow(o.entries, ([, v]) => refOid(v) === e.oid, rowAt.get(e.oid));
        const entry = o.entries[slot0];
        if (index >= 0 || slot0 >= 0) rowAt.set(e.oid, index >= 0 ? index : slot0);
        if (entry) {
          at = `[${short(state, entry[0], 12)}]`;
          hl.push([`o:${root}:${valueKey(entry[0])}`, "write"]);
          if (p.kind === "graph") hl.push([`gk:${valueKey(entry[0])}`, "write"]);
        } else if (index >= 0) {
          at = `[${index}]`;
          hl.push([`o:${root}:${index}`, "write"]);
          if (p.kind === "graph") hl.push([`gk:${valueKey({ t: "int", v: index })}`, "write"]);
        } else continue;
      }
      const target = (listName(state, root) ?? `the ${TITLE[p.kind].toLowerCase()}`) + at;
      const v = e.v ? short(state, e.v, 16) : undefined;
      const key = e.path?.[0];
      const slot = key === undefined ? "" : `[${typeof key === "number" ? key : short(state, key, 12)}]`;
      if ((e.op === "append" || e.op === "insert") && v !== undefined) return { sentence: `Add ${v} to ${target}`, label: "Add", primitive: "insert", hl };
      if (e.op === "set" && v !== undefined) return { sentence: `Set ${target}${slot} to ${v}`, label: "Set", primitive: "write", hl };
      if (e.op === "pop" || e.op === "delete") return { sentence: `Remove from ${target}`, label: "Remove", primitive: "delete", hl };
      return { sentence: `Change ${target}`, label: "Change", primitive: "write", hl };
    }
    return undefined;
  }

  /**
   * What each function's own lines index, by path: two functions' `i` need not walk the same list, and
   * `self.cells[i]` is not every object's `cells`. Keyed by definition: two classes may both have `add`.
   */
  private targetsByFunction(events: readonly IrEvent[]): Map<string, Map<string, Set<string>>> {
    const lines = new Map<string, Set<string>>();
    for (const e of events) {
      if (e.k === "frame.enter") this.defOf.set(e.fr!, `${e.fn.fid}:${e.fn.line}:${e.fn.qualname}`);
      else if (e.k === "line" && e.fr !== undefined) {
        const def = this.defOf.get(e.fr);
        if (def !== undefined) (lines.get(def) ?? lines.set(def, new Set()).get(def)!).add(this.lineOf(e.loc.f, e.loc.l) ?? "");
      }
    }
    return new Map([...lines].map(([def, own]) => [def, cursorTargets([{ text: [...own].join("\n") }], true)]));
  }

  /**
   * The names among `paths` under which the running frame indexes the list `oid`. A path that can be
   * followed from here names one object only; one that cannot (a global, a static) goes by its last name.
   */
  private indexedAs(state: State, top: FrameState, paths: Iterable<string>, oid: number, bound: Set<string>): boolean {
    for (const path of paths) {
      const parts = path.split(/\.|->/);
      const at = reached(state, top, parts) ?? (parts[0] in top.locals ? undefined : state.frames.map((f) => reached(state, f, parts)).find((x) => x !== undefined));
      if (at !== undefined ? at === oid : bound.has(parts[parts.length - 1])) return true;
    }
    return false;
  }

  /** Slide a labelled marker under the cell each cursor currently names (same id every step: it glides). */
  private cursorMarks(state: State, ids: Map<number, string[]>, marks: Mark[], boxes: ReadonlyMap<string, { x: number; y: number; w: number; h: number }>) {
    if (!this.cursors.length && !this.windows.length) return;
    const top = running(state);
    if (!top) return;
    const taken = new Map<string, number>();
    for (const name of this.cursors) {
      const v = top.locals[name];
      if (!v || v.t !== "int") continue;
      const k = Number((v as { v: unknown }).v);
      if (!Number.isInteger(k) || k < 0) continue;
      for (const p of this.panels) {
        let ax: number | undefined, ay: number | undefined, aboveY: number | undefined;
        // What this function's lines index by the name; the whole program's only where it ran no lines of its own.
        const own = this.fnTargets.get(this.defOf.get(top.fr) ?? "");
        const tg = own ? own.get(name) : this.targets.get(name);
        if (own && !tg) continue;
        // names the panel's sequence is bound to in any live frame (a helper's parameter is not the caller's variable)
        const bound = new Set<string>();
        const txt = p.kind === "string" ? this.pickStringVar(state)?.[1] : undefined;
        // A name the running frame has is that one; another frame's counts only for a name this one reads from outside.
        for (const f of state.frames) for (const [n, v] of Object.entries(f.locals)) if (f === top || !(n in top.locals)) {
          if ((p.kind === "array" && refOid(v) === p.oids[0]) || (txt !== undefined && v.t === "str" && v.v === txt)) bound.add(n);
        }
        if (tg) {
          const shown = !own ? [...bound].some((n) => tg.has(n))
            : p.kind === "array" ? this.indexedAs(state, top, tg, p.oids[0], bound)
            : [...tg].some((path) => bound.has(path.split(/\.|->/).at(-1)!));
          if (!shown) continue;
        }
        if (p.kind === "string") {
          const c = marks.find((m) => m.id === `s:${k}`);
          if (c) {
            ax = c.x + c.w / 2; ay = c.y + c.h + 30;
            if (c.role === "idle" || c.role === "muted") c.role = "focus";
          }
        } else if (p.kind === "array") {
          const o = state.objects.get(p.oids[0]);
          if (!o || k >= o.items.length || k >= CAP_CELLS * (p.bars ? 40 : 1)) continue;
          const cellId = itemIds({ state, ids, hl: new Map(), panel: p.id }, p.oids[0], o.items.length)[k];
          // A slot outside a tree has no node: the cursor goes on its cell in the list underneath.
          const c = marks.find((m) => m.id === cellId) ?? (p.tree ? marks.find((m) => m.id === `${cellId}#row`) : undefined);
          // In a forest the links to a node's children run below it, so its name goes beside it.
          if (c && p.links && c.kind === "circle") {
            const slot = `${p.id}:${k}`;
            const row = taken.get(slot) ?? 0;
            taken.set(slot, row + 1);
            marks.push({ id: `cur:${name}`, kind: "text", panel: p.id, w: 0, h: 0, role: "current", fs: 12, ...pointerSpot(c, name, boxes.get(p.id), marks, row) });
            break;
          }
          // Bars hang below zero as well as standing on it: a cursor goes under the lowest the run ever draws.
          const box = boxes.get(p.id);
          const floor = box ? barBottom(box, this.range.get(p.oids[0])?.[0] ?? 0) : 0;
          if (c) { ax = c.x + c.w / 2; ay = c.kind === "bar" ? floor + 26 : c.y + c.h + (p.tree && c.kind === "circle" ? 27 : 32); aboveY = c.kind === "bar" ? undefined : c.y - 6; }
        }
        if (ax === undefined || ay === undefined) continue;
        // The first cursor on a cell points up at it from below. A second points down at it from above, so
        // two never stack out of the panel; a third and later stack below the first.
        const slot = `${p.id}:${k}`;
        const q = taken.get(slot) ?? 0;
        taken.set(slot, q + 1);
        const above = q === 1 && aboveY !== undefined;
        marks.push({ id: `cur:${name}`, kind: "text", panel: p.id, x: ax, y: above ? aboveY! : ay + (q > 1 || aboveY === undefined ? q - (aboveY === undefined ? 0 : 1) : 0) * 14, w: 0, h: 0, label: `${above ? "▼" : "▲"} ${name}`, role: "current", fs: 12, anchor: "middle" });
        break;
      }
    }
    // Evidence-backed windows (slice / while lo<=hi / lo<hi): span while both ends are live.
    // Exclusive hi == length uses the last cell's right edge (no invented index cell).
    for (const [wa, wb] of this.windows) {
      const va = top.locals[wa], vb = top.locals[wb];
      if (!va || va.t !== "int" || !vb || vb.t !== "int") continue;
      const ia = Number((va as { v: unknown }).v), ib = Number((vb as { v: unknown }).v);
      if (!Number.isInteger(ia) || !Number.isInteger(ib) || ia < 0 || ib < 0) continue;
      const bounded = this.inclusive.has(`${wa}\0${wb}`);
      if (bounded) this.dimOutside(state, ids, marks, wa, wb, ia, ib);
      if (bounded ? ia > ib : ia === ib) continue;
      const lo = Math.min(ia, ib), hi = Math.max(ia, ib);
      const ordered = [...this.panels].sort((a, b) => Number(b.kind === "string") - Number(a.kind === "string"));
      for (const p of ordered) {
        if (p.kind !== "array" && p.kind !== "string") continue;
        const txt = p.kind === "string" ? this.pickStringVar(state)?.[1] : undefined;
        const len = p.kind === "string" ? (txt?.length ?? 0) : (state.objects.get(p.oids[0])?.items.length ?? 0);
        const cellIds = p.kind === "string" ? [] : itemIds({ state, ids, hl: new Map(), panel: p.id }, p.oids[0], len);
        const cell = (k: number) => {
          if (p.kind === "string") return marks.find((m) => m.id === `s:${k}`);
          const id = cellIds[k];
          return marks.find((m) => m.id === id);
        };
        const aMark = cell(lo);
        let bMark = cell(hi);
        if (!bMark && hi === len && len > 0) bMark = cell(len - 1);
        if (!aMark || !bMark) continue;
        const x1 = Math.min(aMark.x, bMark.x);
        const x2 = Math.max(aMark.x + aMark.w, bMark.x + bMark.w);
        // Above the cells: index and cursor labels own the space underneath.
        const y = Math.min(aMark.y, bMark.y) - 12;
        marks.push({ id: `win:${wa}:${wb}`, kind: "rect", panel: p.id, x: x1, y, w: Math.max(4, x2 - x1), h: 6, role: "range", fs: 10 });
        break; // one span per window pair
      }
    }
  }

  /** The slots a `while lo <= hi` range has ruled out. */
  private dimOutside(state: State, ids: Map<number, string[]>, marks: Mark[], a: string, b: string, lo: number, hi: number) {
    const frame = running(state);
    const text = frame?.fid === undefined ? "" : (this.stream.sources.get(frame.fid)?.text ?? "");
    for (const p of this.panels) {
      if (p.kind !== "array") continue;
      const searched = Object.entries(frame?.locals ?? {}).some(([name, v]) =>
        v.t === "ref" && v.oid === p.oids[0] && boundsIndex(text, name, a, b));
      if (!searched) continue;
      const length = state.objects.get(p.oids[0])?.items.length ?? 0;
      const byId = new Map<string, Mark>();
      for (const m of marks) if (!byId.has(m.id)) byId.set(m.id, m);
      itemIds({ state, ids, hl: new Map(), panel: p.id }, p.oids[0], length).forEach((id, k) => {
        const cell = k < lo || k > hi ? byId.get(id) : undefined;
        if (cell && cell.role === "idle") cell.role = "muted";
      });
    }
  }

  /** caption per oid: the name bound in the shallowest frame (the caller's name, not a helper's parameter) */
  private names = new Map<number, [number, string]>();
  private name(oid: number, depth: number, name: string) {
    const cur = this.names.get(oid);
    if (!cur || depth < cur[0]) this.names.set(oid, [depth, name]);
  }
  /** The object and field that hold a drawn list, for a title like `book.tree`. */
  private fieldOf = new Map<number, [number, string]>();
  private held(owner: number, key: Value | number | undefined, v: Value | undefined, panelOids: Set<number>) {
    const r = refOid(v);
    if (r !== undefined && panelOids.has(r) && typeof key === "object" && key.t === "str" && !this.fieldOf.has(r)) this.fieldOf.set(r, [owner, key.v]);
  }
  private track(e: IrEvent, state: State, panelOids: Set<number>, maxLen: Map<number, number>) {
    if (e.k === "var.set") { const r = refOid(e.v); const d = state.frames.findIndex((f) => f.fr === e.fr); if (r !== undefined) this.name(r, d < 0 ? 0 : d + 1, e.name); }
    if (e.k === "frame.enter") for (const a of e.args ?? []) { const r = refOid(a.v); if (r !== undefined) this.name(r, state.frames.length, a.name); }
    if (e.k === "obj.new" && state.objects.get(e.oid)?.kind === "object") for (const [k, v] of state.objects.get(e.oid)!.entries) this.held(e.oid, k, v, panelOids);
    if (e.k === "obj.mut" && e.op === "attr.set") this.held(e.oid, e.path?.[0], e.v, panelOids);
    if (e.k === "obj.new" || e.k === "obj.mut") {
      const oid = (e as { oid: number }).oid;
      const o = state.objects.get(oid);
      if (o && panelOids.has(oid)) maxLen.set(oid, Math.max(maxLen.get(oid) ?? 0, o.items.length));
      if (o && this.panelOf(oid)?.kind === "matrix") {
        let cells = 0, cols = 1;
        for (const v of o.items) {
          const width = state.objects.get(refOid(v) ?? -1)?.items.length ?? 1;
          cells += width;
          cols = Math.max(cols, width);
        }
        const [wasRows, wasCols] = this.matrixShape.get(oid) ?? [1, 1];
        this.matrixShape.set(oid, [Math.min(CAP_GRID, Math.max(wasRows, o.items.length)), Math.min(CAP_GRID, Math.max(wasCols, cols))]);
        this.matrixCells.set(oid, Math.max(this.matrixCells.get(oid) ?? 0, cells));
      }
      // matrix rows: remember which (matrix, row) a row list is, so a write to the row lights the right cell
      if (o && panelOids.has(oid) && this.panelOf(oid)?.kind === "matrix") o.items.forEach((v, r) => { const ro = refOid(v); if (ro !== undefined) this.rowOf.set(ro, [oid, r]); });
    }
  }
  private rowParent(oid: number) { return this.rowOf.get(oid); }
  private captionFor(p: PanelSpec): string | undefined {
    if (p.kind === "graph" && this.graphEndAssumed) return "pairs read as (neighbour, weight)";
    // node structures: the pointer labels already name head/cur/...; a single caption would pick one arbitrarily
    if (p.kind === "callstack" || p.kind === "linked_list" || p.kind === "tree") return undefined;
    // An outermost variable first, then a field of a named object, then a name a helper gave it.
    const ranked = (oid: number): [number, string] | undefined => {
      const own = this.names.get(oid), field = this.fieldOf.get(oid);
      if (own && own[0] <= 1) return [0, own[1]];
      const owner = field && this.names.get(field[0]);
      if (owner) return [1, `${owner[1]}.${field![1]}`];
      return own && [own[0], own[1]];
    };
    const got = p.oids.map(ranked).filter((x): x is [number, string] => !!x).sort((a, b) => a[0] - b[0]);
    if (!got.length) return undefined;
    const name = got[0][1];
    if (name.toLowerCase() === p.kind || name.toLowerCase() === p.title.toLowerCase()) return undefined;
    return name;
  }
  /** no node of the structure points at it, and it points at none */
  private detached(state: State, target: number, nodes: Set<number>): boolean {
    for (const [oid, o] of state.objects) if (nodes.has(oid) && oid !== target && o.entries.some(([, v]) => refOid(v) === target)) return false;
    return !(state.objects.get(target)?.entries ?? []).some(([, v]) => { const r = refOid(v); return r !== undefined && r !== target && nodes.has(r); });
  }
  /** any live local or object still refers to it */
  private referenced(state: State, target: number): boolean {
    if (state.frames.some((f) => Object.values(f.locals).some((v) => refOid(v) === target))) return true;
    for (const [oid, o] of state.objects) if (oid !== target && (o.items.some((v) => refOid(v) === target) || o.entries.some(([, v]) => refOid(v) === target))) return true;
    return false;
  }
  private graphKey(state: State, v: Value | undefined): string | undefined {
    if (!v || !this.panels.some((p) => p.kind === "graph")) return undefined;
    const tup = state.objects.get(refOid(v) ?? -1);
    if (tup && tup.kind === "tuple") {
      const keys = new Set(this.adj(state, this.panels.find((p) => p.kind === "graph")!.oids[0]).keys);
      for (const x of tup.items) if (keys.has(valueKey(x))) return valueKey(x);
      return undefined;
    }
    return valueKey(v);
  }

  /** Longest string local in the topmost frame that has one (string panels have no object id). */
  private pickString(state: State): string | undefined { return this.pickStringVar(state)?.[1]; }
  private pickStringVar(state: State): [string, string] | undefined {
    for (const f of nearFrames(state)) {
      let best: [string, string] | undefined;
      for (const [k, v] of boundNames(f)) {
        if (v.t === "str" && v.v.length >= 1 && (!best || v.v.length > best[1].length)) best = [k, v.v];
      }
      if (best) return best;
    }
    return undefined;
  }

  private stringFocus(hl: Map<string, Role>): number | undefined {
    for (const [k, r] of hl) {
      if (r === "muted" || r === "index") continue;
      const m = /^s:(\d+)$/.exec(k);
      if (m) return Number(m[1]);
    }
    return undefined;
  }

  /** Allocate space only to live structures. Hidden metadata keeps panel ids stable on seek. */
  /**
   * Panels whose cells only ever held two values (flag tables: visited, used, seen). They
   * are bookkeeping for a structure with richer contents, so they rank below it.
   */
  private get flagPanels(): Set<string> {
    if (this.flagSet) return this.flagSet;
    const seen = new Map<string, Set<string>>();
    const take = (oid: number, v: Value | undefined) => {
      if (!v || v.t === "ref") return;
      const spec = this.panelOf(oid) ?? (this.rowParent(oid) ? this.panelOf(this.rowParent(oid)![0]) : undefined);
      if (!spec || (spec.kind !== "matrix" && spec.kind !== "array")) return;
      const set = seen.get(spec.id) ?? seen.set(spec.id, new Set()).get(spec.id)!;
      if (set.size < 3) set.add(valueKey(v));
    };
    for (const e of this.stream.events) {
      if (e.k === "obj.new") for (const v of e.snap.items ?? []) take(e.oid, v);
      else if (e.k === "obj.mut" && e.v) take(e.oid, e.v);
    }
    return this.flagSet = new Set([...seen].filter(([, set]) => set.size === 2).map(([id]) => id));
  }
  private flagSet?: Set<string>;

  /** The first event at which each object held anything: a structure made empty and not yet used has nothing to show. */
  private get filledAt(): Map<number, number> {
    if (this.filled) return this.filled;
    const at = new Map<number, number>();
    const first = (oid: number, seq: number) => { if (!at.has(oid)) at.set(oid, seq); };
    for (const e of this.stream.events) {
      if (e.k === "obj.new") { if ((e.snap.items?.length ?? 0) + (e.snap.entries?.length ?? 0) > 0 || (e.snap.attrs && Object.keys(e.snap.attrs).length > 0)) first(e.oid, e.seq); }
      else if (e.k === "obj.mut") {
        if (e.op === "pop" || e.op === "delete" || e.op === "clear") continue;
        if (e.op === "replace" && e.snap && (e.snap.items?.length ?? 0) + (e.snap.entries?.length ?? 0) === 0) continue;
        first(e.oid, e.seq);
      }
    }
    return this.filled = at;
  }
  private filled?: Map<number, number>;

  /** Panels whose structures are empty now and have never held anything: placed after the ones that show something. */
  private idlePanels(live: PanelSpec[], state: State): Set<string> {
    const idle = new Set<string>();
    for (const p of live) {
      if (!p.oids.length || !BAND_KINDS.has(p.kind)) continue;
      const empty = p.oids.every((id) => {
        const o = state.objects.get(id);
        return !!o && !o.trunc && o.items.length === 0 && o.entries.length === 0 && (this.filledAt.get(id) ?? Infinity) > state.seq;
      });
      if (empty) idle.add(p.id);
    }
    return idle;
  }

  private layoutBoxes(live: PanelSpec[], idle: Set<string> = new Set()): Map<string, Box> {
    return packStage(live.map((p) => ({
      idle: idle.has(p.id),
      flags: this.flagPanels.has(p.id) && (p.writes ?? 0) > 0,
      // A list drawn as the forest its entries make needs the room of a two-dimensional structure.
      id: p.id, kind: p.links || p.tree ? "heap" : p.kind, grid: p.grid, extent: Math.max(1, p.extent ?? 1), heat: p.heat ?? 0, writes: p.writes ?? 0,
    })), this.pinned, this.width, this.height);
  }

  // ---------------------------------------------------------------- seek
  /** Element ids at step i (pure: checkpoint + replay of recorded id ops). */
  idsAt(i: number): Map<number, string[]> {
    const c = Math.floor(i / this.K);
    const ids = new Map([...(this.idCheckpoints[c] ?? new Map<number, string[]>())].map(([k, v]) => [k, v.slice()]));
    for (let s = c * this.K; s <= i && s < this.steps.length; s++) for (const op of this.steps[s].ids) applyId(ids, op);
    return ids;
  }

  /**
   * Names whose assignments are the algorithm's progression: indexes, loop bounds,
   * values copied from those, and the scalar that was returned. Built from executed
   * lines and recorded values, not from what the names happen to be.
   */
  /**
   * Values a reader needs on every step, read from the replayed frame: running
   * totals, and elements a loop keeps testing against (`a[k - 1]`, an index the
   * loop item does not take part in). The last step repeats the final totals.
   */
  private standing(state: State, loops: Iteration[], done: boolean): StepRead[] {
    const frame = running(state);
    const out: StepRead[] = [];
    if (done && this.printed === null) {
      const text = this.stream.events.map((ev) => (ev.k === "x-io" && ev.stream === "stdout" ? String(ev.text ?? "") : "")).join("").trimEnd();
      this.printed = text.length > 60 ? `${text.slice(0, 59)}…` : text;
    }
    if (done && this.printed) out.push({ name: "printed", value: this.printed.replace(/\n/g, " ⏎ ") });
    for (const name of this.accumulated) {
      // Only what this frame holds now; a name declared but not yet given a value shows nothing.
      const v = frame?.locals[name];
      const now = v && (v.t === "int" || v.t === "float" || v.t === "bool" || v.t === "str") ? short(state, v, 18) : undefined;
      if (now !== undefined) this.totals.set(name, now);
      const value = now ?? (done ? this.totals.get(name) : undefined);
      if (value !== undefined) out.push({ name, value });
    }
    for (const it of done ? [] : loops) {
      for (let l = it.head + 1; frame && l <= it.end; l++) {
        for (const [expr, index] of code(this.lineOf(frame.fid, l) ?? "").matchAll(/\b[A-Za-z_]\w*\[([^[\]]+)\]/g)) {
          if (new RegExp(`(?<![\\w.])${it.item}(?!\\w)`).test(index) || out.some((r) => r.name === expr)) continue;
          const value = evaluateIn(expr, state, frame.fr);
          if (value !== null) out.push({ name: expr, value });
        }
      }
    }
    return out.slice(0, 4);
  }

  private progressNames(events: IrEvent[], cursors: Set<string>): Set<string> {
    const seeds = new Set<string>(cursors);
    const last = new Map<number, Map<string, string>>();
    const assign: [string, string[]][] = [];
    // A name an executed statement updates from its own value holds a running
    // result: every change to it is a step, whether or not it indexes anything.
    const accumulated = this.accumulated;
    const patterns = new Map<string, RegExp | null>();
    for (let at = 0; at < events.length; at++) {
      const e = events[at];
      if ((e.k === "line" || e.k === "branch") && e.loc) {
        const text = (this.lineOf(e.loc.f, e.loc.l) ?? "").trim();
        if (/^\s*(while|for)\b/.test(text)) for (const n of progressIdents(text)) seeds.add(n);
        const m = /^([A-Za-z_]\w*)\s*(?:\+=|-=|\*=|\/\/=|=)(?!=)\s*([^\n#]+)/.exec(text);
        if (m) assign.push([m[1], progressIdents(m[2])]);
      }
      if (e.k === "var.set" && e.loc) {
        const loc = causalLoc(events, e, (l) => this.lineOf(l?.f, l?.l) ?? "", at, this.exactLocs) ?? e.loc;
        let own = patterns.get(e.name);
        if (own === undefined) patterns.set(e.name, own = selfUpdate(e.name));
        if (own?.test(code(this.lineOf(loc.f, loc.l) ?? ""))) accumulated.add(e.name);
      }
      if (e.k === "var.set" && e.fr !== undefined && (e.v.t === "int" || e.v.t === "str" || e.v.t === "bool")) {
        const frame = last.get(e.fr) ?? new Map<string, string>();
        last.set(e.fr, frame);
        frame.set(e.name, scalarShown(e.v));
      }
      if (e.k === "frame.exit" && e.how === "return" && e.v && (e.v.t === "int" || e.v.t === "str" || e.v.t === "bool")) {
        const want = scalarShown(e.v);
        const frame = last.get(e.fr);
        if (frame) for (const [name, v] of frame) if (v === want) seeds.add(name);
      }
    }
    const out = new Set(seeds);
    for (let hop = 0; hop < 2; hop++) for (const [lhs, rhs] of assign) {
      if (out.has(lhs)) for (const r of rhs) out.add(r);
      if (rhs.some((r) => out.has(r))) out.add(lhs);
    }
    for (const n of NOT_PROGRESS) out.delete(n);
    for (const n of accumulated) out.add(n);
    return out;
  }

  /** Branch events keyed by frame:file:line for O(1) lineBranched checks. */
  private branchLines: Set<string> | null = null;

  private branchKey(fr: number | undefined, f: number | undefined, l: number | undefined): string {
    return `${fr ?? ""}:${f ?? ""}:${l ?? ""}`;
  }

  private ensureBranchIndex(events: IrEvent[]): Set<string> {
    if (this.branchLines) return this.branchLines;
    const set = new Set<string>();
    for (const n of events) {
      if (n.k === "branch" && n.loc) set.add(this.branchKey(n.fr, n.loc.f, n.loc.l));
    }
    this.branchLines = set;
    return set;
  }

  /** Python records a branch for this line, so the line itself is not a second loop step. */
  private lineBranched(events: IrEvent[], e: IrEvent): boolean {
    if (e.k !== "line" || e.loc === undefined) return false;
    return this.ensureBranchIndex(events).has(this.branchKey(e.fr, e.loc.f, e.loc.l));
  }

  /** A later structure operation on this statement already explains the store. */
  private sameStatementOp(events: IrEvent[], e: IrEvent, opAt: Map<number, SemanticOpV1[]>, atIndex?: number): boolean {
    if (e.k !== "var.set" || e.loc === undefined) return false;
    let i = atIndex ?? -1;
    if (i < 0 || events[i] !== e) {
      i = events.findIndex((n) => n.seq === e.seq);
      if (i < 0) return false;
    }
    for (let j = i + 1; j < events.length; j++) {
      const n = events[j];
      if (n.k === "line" && n.fr === e.fr) return false;
      if (n.k === "frame.exit" && n.fr === e.fr) return false;
      if (opAt.has(n.seq)) return true;
    }
    return false;
  }

  private progressSig(state: State, fr: number | undefined, progress: Set<string>): string {
    const frame = state.frames.find((f) => f.fr === fr);
    if (!frame) return "";
    const parts: string[] = [];
    for (const name of [...progress].sort()) {
      const v = frame.locals[name];
      if (!v) continue;
      if (v.t === "int" || v.t === "bool" || v.t === "str") parts.push(`${name}=${scalarShown(v)}`);
    }
    return parts.join(",");
  }

  /**
   * Semantic mode keeps one step for each change of an index, bound, or returned
   * scalar, and for a loop check that starts the loop, follows such a change, or
   * ends it. A step the recogniser already narrated (the same name and value) is
   * not repeated.
   */
  private promoteSemantic(
    e: IrEvent,
    before: State,
    state: State,
    loc: { f: number; l: number } | undefined,
    cursors: Set<string>,
    progress: Set<string>,
    loopSeen: Map<string, string>,
    events: IrEvent[],
    opAt: Map<number, SemanticOpV1[]>,
    push: (s: Omit<EngineStep, "i">) => boolean,
    atIndex?: number,
  ): void {
    if (e.k === "line" && !this.lineBranched(events, e)) {
      const text = (this.lineOf(e.loc?.f, e.loc?.l) ?? "").trim();
      const said = explainLoopLine(text, state, e.fr);
      if (!said) return;
      const key = `${e.fr ?? 0}:${e.loc?.f ?? 0}:${e.loc?.l ?? 0}`;
      const now = this.progressSig(state, e.fr, progress);
      const prev = loopSeen.get(key);
      if (!said.includes("the loop ends") && prev !== undefined && prev === now) return;
      loopSeen.set(key, now);
      push({ seq: e.seq, primitive: "compare", label: "Branch", sentence: said, evidence: [e.seq], fid: e.loc?.f ?? loc?.f, line: e.loc?.l ?? loc?.l, hl: [], ids: [] });
      return;
    }
    if (e.k === "branch") {
      const text = (this.lineOf(e.loc?.f, e.loc?.l) ?? "").trim();
      if (!/^\s*(while|for)\b/.test(text)) return;
      const jumpIf = (e as { x?: { py?: { jump_if?: boolean } } }).x?.py?.jump_if;
      const jumped = e.dir === "taken" || e.dir === "left";
      const held = typeof jumpIf === "boolean" ? (jumped ? jumpIf : !jumpIf) : jumped;
      const said = explainBranch(text, held, state, e.fr) ?? "";
      const key = `${e.fr ?? 0}:${e.loc?.f ?? 0}:${e.loc?.l ?? 0}`;
      const now = this.progressSig(state, e.fr, progress);
      const prev = loopSeen.get(key);
      const exit = said.includes("the loop ends");
      if (!exit && prev !== undefined && prev === now) return;
      loopSeen.set(key, now);
      this.extraStep(e, before, state, loc, cursors, "detailed", push, atIndex);
      return;
    }
    if (e.k !== "var.set" || this.sameStatementOp(events, e, opAt, atIndex)) return;
    const bound = e.name;
    const header = e.loc ? loopHeader(this.lineOf(e.loc.f, e.loc.l) ?? "") : null;
    if (header?.item === bound && state.frames.some((f) => f.locals[header.source]?.t === "ref")) return;
    if (!progress.has(bound)) return;
    if (e.v.t !== "int" && e.v.t !== "str" && e.v.t !== "bool") return;
    // A store of the value already held is not progress.
    const held = before.frames.find((f) => f.fr === e.fr)?.locals[bound];
    if (held && valueKey(held) === valueKey(e.v)) return;
    this.extraStep(e, before, state, loc, cursors, "detailed", push, atIndex);
  }

  /**
   * Generic presentation narration over the shared plan() pipeline.
   * Same events as the former independent genericSteps loop; causalLoc is
   * indexed. Respects grain: semantic = var/obj/frame; detailed/raw add extraStep.
   */
  private genericPresent(
    e: IrEvent,
    before: State,
    state: State,
    loc: { f: number; l: number } | undefined,
    grain: "semantic" | "detailed" | "raw",
    push: (s: Omit<EngineStep, "i">) => boolean,
    atIndex: number,
  ): void {
    const exiting = e.k === "frame.exit" ? before.frames.find((f) => f.fr === e.fr)?.locals : undefined;
    const leavingAt = e.k === "frame.exit"
      ? (() => {
          const f = before.frames.find((x) => x.fr === e.fr) ?? running(before);
          return f && f.fid !== undefined && f.line !== undefined ? { f: f.fid, l: f.line } : undefined;
        })()
      : undefined;
    let sentence: string | null = null;
    let label = "Step";
    let at = e.loc ? { f: e.loc.f, l: e.loc.l } : undefined;
    let primitive: Primitive = "none";
    if (e.k === "var.set") {
      if (e.v?.t === "none") return;
      const cause = causalLoc(this.stream.events, e, (here) => this.lineOf(here?.f, here?.l) ?? "", atIndex, this.exactLocs);
      const causeText = cause ? this.lineOf(cause.f, cause.l) : undefined;
      const sel = causeText ? explainAssignment(causeText, before, e.fr) : null;
      const shown = short(state, e.v, 48);
      const agreed = sel !== null && sel.name === e.name && numeric(e.v) === sel.result;
      const statement = causeText && assignsName(causeText, e.name) ? causeText.trim().replace(/;\s*$/, "") : "";
      sentence = agreed ? sel!.sentence : statement ? `${statement} → ${shown}` : `${e.name} = ${shown}`;
      label = agreed ? (sel!.kept ? "Keep" : "Update") : "Assign";
      if (cause) at = { f: cause.f, l: cause.l };
      primitive = "write";
    } else if (e.k === "obj.mut") {
      const who = this.genericNameOf(state, e.fr, e.oid) ?? "an object";
      const val = e.v ? short(state, e.v, 48) : "";
      const p0 = e.path?.[0];
      const sub = p0 === undefined ? "" : typeof p0 === "number" ? String(p0) : short(state, p0 as Value, 24);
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
      primitive = "write";
    } else if (e.k === "frame.enter") {
      label = "Call";
      const args = (e.args ?? []).slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 24)}`).join(", ");
      sentence = `Call ${e.fn.name}(${args})`;
      primitive = "frame-enter";
    } else if (e.k === "frame.exit" && e.how === "return") {
      sentence = `Return ${e.v ? this.genericDescribeReturn(state, e.v, exiting) : ""}`.trim();
      label = "Return";
      primitive = "frame-exit";
      if (!at && leavingAt) at = leavingAt;
    }
    if (sentence) {
      push({
        seq: e.seq, primitive, label, sentence, evidence: [e.seq],
        fid: at?.f ?? loc?.f, line: at?.l ?? loc?.l, hl: [], ids: [],
      });
      return;
    }
    if (grain === "detailed" || grain === "raw") {
      this.extraStep(e, before, state, loc, new Set(), grain, push, atIndex);
    }
  }

  /** Local / attribute name for an oid (generic captions only). */
  private genericNameOf(state: State, fr: number | undefined, oid: number): string | undefined {
    const own = fr ? frameOf(state, fr) : undefined;
    const order = own ? [own, ...nearFrames(state)] : nearFrames(state);
    for (const f of order) {
      for (const [k, v] of boundNames(f)) if (v.t === "ref" && v.oid === oid) return k;
    }
    for (const f of order) {
      for (const [k, v] of boundNames(f)) {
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

  private genericDescribeReturn(state: State, v: Value, locals: Record<string, Value> | undefined): string {
    const byOid = new Map<number, string>();
    for (const [k, x] of Object.entries(locals ?? {})) if (x.t === "ref" && !byOid.has(x.oid)) byOid.set(x.oid, k);
    const one = (x: Value): string => {
      if (x.t === "ref" && byOid.has(x.oid)) {
        const o = state.objects.get(x.oid);
        if (o?.kind === "object") return `${byOid.get(x.oid)} (${o.type?.name ?? "object"} object)`;
        const n = o ? (o.kind === "dict" ? o.entries.length : o.items.length) : 0;
        return `${byOid.get(x.oid)} (${o?.type?.name ?? o?.kind ?? "object"} of ${n})`;
      }
      return short(state, x, 48);
    };
    if (v.t === "ref") {
      const o = state.objects.get(v.oid);
      if (o && o.type?.name === "tuple" && !byOid.has(v.oid) && o.items.length <= 4) return o.items.map(one).join(" and ");
    }
    return one(v);
  }

  /**
   * A stop the semantic plan did not already make.
   * Detailed mode keeps source-level operations. Raw mode keeps every event.
   * Neither one invents an event: the sentence is the recorded kind and values.
   */
  private extraStep(
    e: IrEvent,
    before: State,
    state: State,
    loc: { f: number; l: number } | undefined,
    cursors: Set<string>,
    grain: "detailed" | "raw",
    push: (s: Omit<EngineStep, "i">) => boolean,
    atIndex?: number,
  ): void {
    let sentence = "";
    let label: string = e.k;
    let primitive: Primitive = "none";
    const hl: [string, Role][] = [];
    let cause: { f: number; l: number } | undefined;
    if (e.k === "var.set") {
      if (e.v.t === "none") return; // unread / unbound placeholder — never narrate as "None"
      const prev = before.frames.find((f) => f.fr === e.fr)?.locals[e.name];
      const now = short(state, e.v, 32);
      // Opaque/none previous values are not a real prior — first binding reads as "is", not "changes from None".
      const was = prev && prev.t !== "none" ? short(before, prev, 32) : undefined;
      const bound = e.name;
      cause = causalLoc(this.stream.events, e, (at) => this.lineOf(at?.f, at?.l) ?? "", atIndex, this.exactLocs);
      const sel = explainAssignment(cause ? this.lineOf(cause.f, cause.l) ?? "" : "", before, e.fr);
      const agreed = sel !== null && sel.name === bound && e.v.t === "int" && "v" in e.v && e.v.v === sel.result;
      sentence = agreed ? sel.sentence : was && was !== now ? `${bound} changes from ${was} to ${now}` : `${bound} is ${now}`;
      label = agreed ? (sel.kept ? "Keep" : "Update") : "Assign";
      if (cause) { loc = { f: cause.f, l: cause.l }; }
      primitive = e.v.t === "int" && cursors.has(bound) ? "pointer" : "write";
      if (primitive === "pointer" && e.v.t === "int" && "v" in e.v && Number.isInteger(e.v.v) && e.v.v >= 0) {
        if (this.panels.some((p) => p.kind === "string")) hl.push([`s:${e.v.v}`, "current"]);
        const lists = this.panels.filter((p) => p.kind === "array");
        if (lists.length === 1 && lists[0].oids[0] !== undefined) hl.push([`o:${lists[0].oids[0]}:${e.v.v}`, "current"]);
      }
    } else if (e.k === "branch") {
      const jumpIf = (e as { x?: { py?: { jump_if?: boolean } } }).x?.py?.jump_if;
      const jumped = e.dir === "taken" || e.dir === "left";
      const held = typeof jumpIf === "boolean" ? (jumped ? jumpIf : !jumpIf) : jumped;
      const text = (this.lineOf(e.loc?.f, e.loc?.l) ?? "").trim();
      sentence = explainBranch(text, held, state, e.fr) ?? (held ? "The branch is taken" : "The branch is not taken");
      label = "Branch";
      primitive = "compare";
    } else if (e.k === "compare") {
      sentence = `Compare ${short(state, e.l, 16)} ${e.op} ${short(state, e.r, 16)}, which is ${e.result ? "true" : "false"}`;
      label = "Compare";
      primitive = "compare";
    } else if (e.k === "line") {
      const text = (this.lineOf(e.loc.f, e.loc.l) ?? "").trim();
      sentence = text ? text.slice(0, 160) : `Line ${e.loc.l}`;
      label = "Line";
      primitive = "read";
    } else if (e.k === "exc.raise") {
      sentence = `Raises ${e.exc.type}`;
      label = "Exception";
      primitive = "highlight";
    } else if (e.k === "frame.enter") {
      sentence = `Call ${e.fn.name}`;
      label = "Call";
      primitive = "frame-enter";
    } else if (e.k === "frame.exit") {
      sentence = e.how === "unwind" ? (exitStatus(e) === undefined ? "The call unwinds" : leftEarly("The call", e)) : `Returns ${e.v ? short(state, e.v, 24) : ""}`.trim();
      label = "Return";
      primitive = "frame-exit";
    } else if (grain === "raw" && e.k === "obj.mut") {
      const slot = (e.path ?? []).filter((p): p is number => typeof p === "number").join(",");
      sentence = slot ? `${e.op} slot ${slot}` : e.op;
      label = "Update";
      primitive = "write";
    } else if (grain === "raw" && e.k === "obj.new") {
      sentence = `Create ${e.type.name}`;
      label = "Create";
      primitive = "create";
    } else if (grain === "raw" && e.k === "gap") {
      sentence = e.detail ? `Gap: ${e.detail}` : `Gap: ${e.reason.replace(/_/g, " ")}`;
      label = "Gap";
      primitive = "highlight";
    } else if (grain === "raw" && e.k === "diag") {
      sentence = e.message;
      label = "Diagnostic";
      primitive = "highlight";
    } else if (grain === "raw") {
      sentence = e.k.startsWith("x-") ? "Recorded output" : e.k;
    } else {
      return;
    }
    const here = cause ?? e.loc ?? loc;
    push({
      seq: e.seq, primitive, label, sentence, evidence: [e.seq],
      fid: here?.f, line: here?.l, hl, ids: [],
    });
  }

  private get exactLocs(): boolean {
    return !!this.stream.header?.producer.capabilities?.includes("loc:statement");
  }

  private lineOf(fid: number | undefined, line: number | undefined): string | undefined {
    if (fid === undefined || line === undefined || line < 1) return undefined;
    if (!this.sourceLines.has(fid)) {
      const text = this.stream.sources.get(fid)?.text;
      if (!text) return undefined;
      this.sourceLines.set(fid, analysisLines(text));
    }
    return this.sourceLines.get(fid)?.[line - 1];
  }

  /**
   * What the finished step says and where it points.
   *
   * The pointer is always where execution really ended: the last recorded `line` event. The text is
   * the last user-function return that carried a value. When the frame that returned it is also the
   * frame that ended the program, it is the program's result and reads "f returns v". When the
   * program kept running in another frame afterwards (for example `main` printing after a helper
   * returned), that value is only the last call's return, and the text says so instead of passing
   * it off as the result.
   */
  private finishedAnswer(resultText: string): { text: string; fid?: number; line?: number } {
    const names = new Map<number, { name: string; fid?: number; line?: number }>();
    const at = new Map<number, { f: number; l: number }>();
    let end: { fr: number; seq: number; loc: { f: number; l: number } } | undefined;
    let hit: { text: string; fr?: number; fid?: number; line?: number } = { text: "" };
    for (const e of this.stream.events) {
      if (e.k === "line") at.set(e.fr, e.loc);
      const here = (e as { loc?: { f: number; l: number } }).loc;
      if (here && typeof (e as { fr?: number }).fr === "number") end = { fr: (e as { fr: number }).fr, seq: e.seq, loc: here };
      if (e.k === "frame.enter") names.set(e.fr, { name: e.fn.name, fid: e.fn.fid, line: e.fn.line });
      if (e.k !== "frame.exit" || e.how !== "return" || !e.v || e.v.t === "none") continue;
      const fn = names.get(e.fr);
      const label = fn?.name;
      if (!fn || !label || label.startsWith("<") || this.classBody(fn.fid, fn.line, label)) continue;
      const loc = at.get(e.fr);
      // Freeze the value at return. The caller can mutate the same object later.
      hit = { text: resultText, fr: e.fr, fid: loc?.f ?? fn.fid, line: loc?.l ?? fn.line };
    }
    // Where execution ended: the later of the last step already shown and the last located event.
    const shown = this.steps[this.steps.length - 1];
    const stepLater = shown && shown.line !== undefined && shown.fid !== undefined && (!end || shown.seq >= end.seq);
    const fid = stepLater ? shown.fid : end?.loc.f ?? hit.fid;
    const line = stepLater ? shown.line : end?.loc.l ?? hit.line;
    const endFr = end?.fr;
    if (hit.text && endFr !== undefined && hit.fr !== endFr) hit.text = `last call ${hit.text.replace(" returns ", " returned ")}`;
    // An exit call ends the program under its open frames: that is how it ended.
    const status = this.stream.events.flatMap((e) => (e.k === "frame.exit" ? [exitStatus(e) ?? []].flat() : []))[0];
    if (status !== undefined) return { text: `the program exited with status ${status}`, fid, line };
    return { text: hit.text, fid, line };
  }

  setPinned(ids: string[]): void {
    this.pinned = ids.filter((id) => this.panels.some((p) => p.id === id));
  }

  sceneAt(i: number): Scene {
    const k = Math.max(0, Math.min(this.steps.length - 1, i));
    return this.draw(this.steps[k], k);
  }

  /** Seek exact event state. Earlier semantic steps supply identity, never stale highlights. */
  sceneAtEvent(seq: number): Scene {
    const target = Math.max(0, Math.min(this.stream.events.length, Math.trunc(seq)));
    let lo = 0, hi = this.steps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.steps[mid].seq <= target) lo = mid + 1;
      else hi = mid;
    }
    const k = lo - 1;
    const event = this.stream.events[target - 1];
    let step: EngineStep = { i: target, seq: target, primitive: "none", label: "", sentence: "", evidence: [], hl: [], ids: [] };
    const candidate = this.steps[k];
    if (candidate?.seq === target && candidate.evidence.every((s) => s <= target)) {
      step = { ...candidate, i: target };
    } else if (event?.k === "obj.mut") {
      step.primitive = OP_PRIMITIVE[event.op] ?? "write";
      const i = keyPart(event.path?.[0]);
      if (i !== undefined) step.hl.push([`o:${event.oid}:${i}`, "write"]);
    } else if (event?.k === "frame.enter" || event?.k === "frame.exit") {
      step.primitive = event.k === "frame.enter" ? "frame-enter" : "frame-exit";
    }
    return this.draw(step, k, true);
  }

  /**
   * For each object a variable of a repeatedly called function has held: true when no
   * other kind of holder (a one-off function, the module) ever did. These are the
   * per-call locals of a recursive or looping helper.
   */
  private get perCall(): Set<number> {
    if (this.perCallSet) return this.perCallSet;
    const calls = new Map<string, number>(), fnOf = new Map<number, string>();
    for (const e of this.stream.events) {
      if (e.k !== "frame.enter") continue;
      const name = `${e.fn.name}@${(e as { loc?: { f?: number } }).loc?.f ?? ""}`;
      fnOf.set(e.fr, name);
      calls.set(name, (calls.get(name) ?? 0) + 1);
    }
    const repeated = new Set<number>(), other = new Set<number>();
    for (const e of this.stream.events) {
      if (e.k !== "var.set") continue;
      const r = e.v ? refOid(e.v) : undefined;
      if (r === undefined) continue;
      const fn = fnOf.get(e.fr ?? -1);
      ((fn && (calls.get(fn) ?? 0) > 1) ? repeated : other).add(r);
    }
    return this.perCallSet = new Set([...repeated].filter((o) => !other.has(o)));
  }
  private perCallSet?: Set<number>;

  /**
   * Whether every object of a panel is a per-call local of a helper that has since
   * returned. The calls of a recursive function each make their own locals; once a
   * call returns they are not part of the picture, at the end as well.
   */
  private gone(oids: number[], state: State): boolean {
    if (!oids.length || !oids.every((o) => this.perCall.has(o))) return false; // text and call panels hold no objects
    return !oids.some((o) => this.reachableFrom(state).has(o));
  }
  private reach = new Map<number, Set<number>>();
  private reachableFrom(state: State): Set<number> {
    const hit = this.reach.get(state.seq);
    if (hit) return hit;
    const seen = new Set<number>();
    const todo: number[] = [];
    const take = (v: Value) => { const r = refOid(v); if (r !== undefined && !seen.has(r)) { seen.add(r); todo.push(r); } };
    for (const f of state.frames) for (const v of Object.values(f.locals)) take(v);
    // Whatever is not a per-call local holds what it points at, however it was reached.
    // No per-object arrays: this runs over the whole heap for each state drawn, and a long recording draws many.
    for (const [oid, o] of state.objects) {
      if (this.perCall.has(oid)) continue;
      for (const v of o.items) take(v);
      for (const e of o.entries) { take(e[0]); take(e[1]); }
    }
    while (todo.length) {
      const o = state.objects.get(todo.pop()!);
      if (!o) continue;
      for (const v of o.items) take(v);
      for (const [a, b] of o.entries) { take(a); take(b); }
    }
    if (this.reach.size > 64) this.reach.clear();
    this.reach.set(state.seq, seen);
    return seen;
  }

  private draw(step: EngineStep, k: number, raw = false): Scene {
    const state = this.replay.seek(step.seq);
    state.plain = this.plain;
    const ids = k < 0 ? new Map<number, string[]>() : this.idsAt(k);
    const hl = new Map(step.hl);
    for (const [cell, seq] of this.cellWritten) if (seq <= step.seq && !hl.has(cell)) hl.set(cell, "visited");
    const marks: Mark[] = [];
    const panels: PanelBox[] = [];
    const text = this.pickString(state) || (raw ? "" : this.stringAt[k]) || "";
    const present = this.panels.filter((p) => {
      if (p.kind === "string") return !!text;
      // Empty after the last return is still the call stack; only the first step precedes it.
      if (p.kind === "callstack") return state.frames.length > 0 || k > 0;
      if (p.kind === "calltree") return this.tree?.nodes.some((n) => n.enter <= step.seq);
      return p.oids.some((id) => state.objects.has(id));
    });
    // Per-call locals that have returned are retired, but never the last structure drawn:
    // a helper called once per test case keeps what its latest call built.
    const kept = present.filter((p) => !this.gone(p.oids, state));
    const inScope = kept.some((p) => p.kind !== "callstack" && p.kind !== "calltree") ? kept : present;
    // Once every call has returned, earlier copies of one structure say nothing more: each name is
    // drawn once, the last of them, and whatever is pinned.
    const name = (p: PanelSpec) => `${p.title} ${p.caption ?? ""}`;
    const last = new Map(inScope.map((p) => [name(p), p]));
    const copies = new Map<string, number>();
    for (const p of inScope) copies.set(name(p), (copies.get(name(p)) ?? 0) + 1);
    const live = state.frames.length ? inScope : inScope.filter((p) => last.get(name(p)) === p || this.pinned.includes(p.id));
    const boxes = new Map(this.layoutBoxes(live, this.idlePanels(live, state)));
    // Once every call has returned, the stack needs room for that one word and no more.
    if (!state.frames.length) for (const p of live) {
      const box = p.kind === "callstack" ? boxes.get(p.id) : undefined;
      if (box) boxes.set(p.id, { ...box, h: Math.min(box.h, EMPTY_STACK_H) });
    }
    for (const p of this.panels) {
      const oid = p.oids[0];
      // A list becomes a heap at the first heap call, including while the panel is hidden or only a chip.
      const heapLive = p.kind !== "heap" || this.heapFrom.get(oid) === undefined || step.seq > (this.heapFrom.get(oid) ?? 0);
      const drawnKind = p.kind === "heap" && !heapLive ? "array" : p.kind;
      const box = boxes.get(p.id);
      if (!box) {
        panels.push({ id: p.id, kind: drawnKind, title: drawnKind === "array" && p.kind === "heap" ? "List" : p.title, x: 0, y: 0, w: 0, h: 0, hidden: true });
        continue;
      }
      const caption = raw ? Object.entries(running(state)?.locals ?? {}).find(([, v]) => refOid(v) === p.oids[0] && v.t === "ref")?.[0] : p.caption;
      // Where one stands for several of its name, it says so: they may not be copies of one another.
      const several = state.frames.length || last.get(name(p)) !== p ? 1 : copies.get(name(p)) ?? 1; // a pinned earlier one says nothing
      const title = `${caption ? `${p.title} · ${caption}` : p.title}${several > 1 ? ` · latest of ${several}` : ""}`;
      const drawnTitle = drawnKind === "array" && p.kind === "heap" ? "List" : title;
      if (box.h <= CHIP_H) {
        const o = oid !== undefined ? state.objects.get(oid) : undefined;
        const n = o ? (p.kind === "map" ? o.entries.length : o.items.length) : 0;
        marks.push({ id: `chip:${p.id}`, kind: "rect", panel: p.id, x: box.x, y: box.y, w: box.w, h: box.h, label: chipLabel(drawnTitle, n, box.w), role: "muted", fs: 13, anchor: "start" });
        panels.push({ id: p.id, kind: drawnKind, title: drawnTitle, ...box });
        continue;
      }
      const ctx: Ctx = { state, ids, hl, panel: p.id };
      let note: string | undefined;
      switch (p.kind) {
        case "array": marks.push(...(p.tree ? layoutIndexTree(ctx, oid, box, p.tree, step.seq, this.changed.get(oid)) : p.links ? layoutForest(ctx, oid, box) : p.bars ? layoutBars(ctx, oid, box, ...(this.range.get(oid) ?? [0, 1])) : layoutRow(ctx, oid, box)));
          if (p.links && !p.tree) note = "circles: the list below, drawn as links";
          break;
        case "queue": marks.push(...layoutRow(ctx, oid, box, { ends: ["front", "back"] })); break;
        case "stack": marks.push(...layoutStack(ctx, oid, box, this.frontStacks.has(oid))); break;
        case "heap": {
          if (heapLive) { marks.push(...layoutHeap(ctx, oid, box, p.base ?? 0)); if (p.base === 1) note = "slot 0 unused"; }
          else marks.push(...layoutRow(ctx, oid, box));
          break;
        }
        case "matrix": marks.push(...layoutMatrix(ctx, oid, box)); break;
        case "linked_list": marks.push(...layoutList(ctx, p.oids, box, p.slots ?? [], p.twoWay)); break;
        case "tree": marks.push(...layoutTree(ctx, p.oids, box, p.slots ?? [])); break;
        case "graph": {
          // Keep a stable coordinate system but only draw edges that exist at this seq.
          const adj = this.adj(state, oid);
          // The list can exist before any row of it does: a blank box would not say why.
          if (!adj.keys.length) { marks.push({ id: `empty:${p.id}`, kind: "text", panel: p.id, x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0, label: "empty", role: "muted", fs: 13, anchor: "middle" }); break; }
          // Whether there are arrows is the graph model's call, the same one the API reports.
          const model = interpretGraph(adj, this.graphForm, this.finalGraph(oid));
          // A panel holds as many vertices as stay readable; a bigger graph is the neighbourhood of what the
          // algorithm is working on, and says so.
          const capacity = Math.max(6, Math.min(50, Math.floor((box.w * box.h) / 4200)));
          let shown = adj;
          let all = this.graphRoles(state, step, { ...adj, oid, pos: new Map(), directed: model.directed });
          if (adj.keys.length > capacity) {
            const near = new Map<string, Set<string>>(adj.keys.map((k) => [k, new Set<string>()]));
            for (const [a, b] of adj.edges) { near.get(a)?.add(b); near.get(b)?.add(a); }
            const seeds = adj.keys.filter((k) => isActiveRole(all.roles.get(k) ?? "idle"));
            const picked = new Set<string>();
            for (let frontier = seeds.length ? seeds : [adj.keys[0]]; frontier.length && picked.size < capacity;) {
              const next: string[] = [];
              for (const k of frontier) {
                if (picked.size >= capacity) break;
                if (picked.has(k)) continue;
                picked.add(k);
                for (const m of near.get(k) ?? []) if (!picked.has(m)) next.push(m);
              }
              frontier = next;
            }
            const keys = adj.keys.filter((k) => picked.has(k));
            shown = { ...adj, keys, edges: adj.edges.filter(([a, b]) => picked.has(a) && picked.has(b)) };
            note = `${keys.length} of ${adj.keys.length} vertices, around the active one`;
          } else if (model.uncertain.length) note = model.uncertain[0];
          const pos = shown === adj && this.graphPositions && adj.keys.every((key) => this.graphPositions!.has(key))
            ? this.graphPositions : layoutGraphLayers(shown.keys, shown.edges);
          const graph = { ...shown, oid, pos, directed: model.directed };
          if (shown !== adj) all = this.graphRoles(state, step, graph);
          marks.push(...layoutGraph(ctx, oid, graph, all.roles, box, all.order));
          break;
        }
        case "callstack": marks.push(...layoutCallStack(ctx, box)); break;
        case "calltree": if (this.tree) marks.push(...layoutCallTree(ctx, this.tree.nodes, this.tree.leaves, this.tree.depth, step.seq, box)); break;
        case "string": {
          const cells = layoutString(ctx, text, box, this.stringFocus(hl));
          marks.push(...cells);
          // The row is a window that moves with the active character: say which characters are in it.
          const drawn = cells.flatMap((m) => (m.kind === "rect" && m.id.startsWith("s:") ? [Number(m.id.slice(2))] : []));
          if (drawn.length && drawn.length < text.length) note = `${text.length} characters, ${drawn[0] ? `${drawn[0] + 1}–${drawn[drawn.length - 1] + 1}` : `first ${drawn.length}`} drawn`;
          break;
        }
        case "set": marks.push(...layoutSet(ctx, oid, box)); break;
        case "map": marks.push(...layoutMap(ctx, oid, box)); break;
      }
      const obj = oid !== undefined ? state.objects.get(oid) : undefined;
      const len = p.kind === "map" ? obj?.entries.length : obj?.items.length;
      if (p.kind !== "callstack" && p.kind !== "calltree" && p.kind !== "graph" && p.kind !== "string" && len !== undefined && !p.bars) {
        // One pass, no copies: a scrub draws this at every step.
        // A list drawn as a tree shows its items in the row under the nodes, which are circles.
        let cells = 0, rows = 0, clipped = false;
        for (const m of marks) {
          if (m.panel !== p.id) continue;
          if (m.kind === "rect") { if (m.id.includes("#row")) rows++; else cells++; }
          else if (m.id.startsWith("more:") || m.id.startsWith("before:")) clipped = true;
        }
        const inView = cells || rows;
        if (len > CAP_CELLS) note = `${len} items, ${Math.min(inView, CAP_CELLS)} in view; only the first ${CAP_CELLS} are windowed`;
        else if ((p.kind === "array" || p.kind === "queue") && inView < len && clipped) note = `${len} items, ${inView} in view around the active one`;
      }
      panels.push({ id: p.id, kind: drawnKind, title: drawnTitle, ...box, note });
    }
    this.pointers(state, marks, panels);
    this.cursorMarks(state, ids, marks, boxes);
    this.iterationMarks(step, state, ids, marks, boxes);
    // A label anchored below or beside its structure stays inside the panel that owns it.
    const stay = new Map(panels.map((q) => [q.id, q]));
    for (const m of marks) {
      const q = m.kind === "text" ? stay.get(m.panel) : undefined;
      if (!q) continue;
      m.y = Math.min(m.y, q.y + q.h - 4);
      m.x = Math.max(q.x + 4, Math.min(m.x, q.x + q.w - 4));
    }
    const scene: Scene = { step: step.i, primitive: step.primitive, width: this.width, height: this.height, panels, marks, available: live.map((p) => p.id) };
    if (step.shift) {
      const { oid, from, to } = step.shift;
      const items = ids.get(oid);
      if (items?.[from] && items[to]) scene.transfer = { from: items[from], to: items[to] };
    }
    return scene;
  }

  /** The loop variable, under the item its loop is on, for the whole iteration. */
  private iterationMarks(step: EngineStep, state: State, ids: Map<number, string[]>, marks: Mark[], boxes: ReadonlyMap<string, Box>) {
    for (const it of step.iters ?? []) {
      const length = state.objects.get(it.oid)?.items.length ?? 0;
      const id = itemIds({ state, ids, hl: new Map(), panel: "" }, it.oid, length)[it.k];
      const cell = marks.find((m) => m.id === id);
      if (!cell) continue;
      if (cell.kind === "circle" && this.panels.some((p) => p.id === cell.panel && p.links)) {
        marks.push({ id: `iter:${it.item}`, kind: "text", panel: cell.panel, w: 0, h: 0, role: "current", fs: 12, ...pointerSpot(cell, it.item, boxes.get(cell.panel), marks) });
        if (cell.role === "idle") cell.role = "current";
        continue;
      }
      const taken = marks.filter((m) => m.role === "current" && m.kind === "text" && Math.abs(m.x - (cell.x + cell.w / 2)) < 1).length;
      marks.push({ id: `iter:${it.item}`, kind: "text", panel: cell.panel, x: cell.x + cell.w / 2, y: cell.y + cell.h + 34 + taken * 14, w: 0, h: 0, label: `↑ ${it.item}`, role: "current", fs: 12, anchor: "middle" });
      if (cell.role === "idle") cell.role = "current";
    }
  }

  /** Local variables (top frame) that point at drawn nodes: small labels under the node. */
  private pointers(state: State, marks: Mark[], panels: Scene["panels"]) {
    const top = running(state);
    if (!top) return;
    const byNode = new Map<number, string[]>();
    for (const [name, v] of Object.entries(top.locals)) {
      const r = refOid(v);
      if (r === undefined) continue;
      if (!marks.some((m) => m.id === `n:${r}`)) continue;
      byNode.set(r, [...(byNode.get(r) ?? []), name]);
    }
    for (const [oid, names] of byNode) {
      const m = marks.find((x) => x.id === `n:${oid}`)!;
      // Under a rectangular node (a list cell); beside a round one, where the links to its children run below it.
      const round = m.kind === "circle";
      // Beside a round node on its right, or on its left where the right would run out of the panel.
      const panel = panels.find((p) => p.id === m.panel);
      names.sort().forEach((name, q) => {
        marks.push(round
          ? { id: `ptr:${name}`, kind: "text", panel: m.panel, w: 0, h: 0, role: "current", fs: 12, ...pointerSpot(m, name, panel, marks, q) }
          : { id: `ptr:${name}`, kind: "text", panel: m.panel, x: m.x + m.w / 2, y: m.y + m.h + 16 + q * 14, w: 0, h: 0, label: `↑ ${name}`, role: "current", fs: 12, anchor: "middle" });
      });
    }
  }

  /** Each container as it was first seen, which ever held something other than
   *  a flag, which had a key written twice, and which sit inside another. */
  private get containerHistory() {
    if (this.history) return this.history;
    const first = new Map<number, { items: Value[]; entries: [Value, Value][] }>();
    const other = new Set<number>(), nested = new Set<number>(), rewritten = new Set<number>();
    const flag = (v: Value) => v.t === "bool" || (v.t === "int" && "v" in v && (v.v === 0 || v.v === 1));
    // When the program first wrote each key, and first made it truthy: a flag counts as a mark
    // only if it was raised after the graph was built, never while the graph was being filled in.
    const wrote = new Map<number, Map<string, number>>(), raised = new Map<number, Map<string, number>>();
    const first1 = (m: Map<number, Map<string, number>>, oid: number, key: string, at: number) => {
      let per = m.get(oid);
      if (!per) m.set(oid, per = new Map());
      if (!per.has(key)) per.set(key, at);
    };
    // Who did what, for the walk: the vertices a frame took (received as an argument, or removed from a
    // work list) and every write that could mark one, with the frame that made it.
    const taken = new Map<number, { at: number; key: string }[]>();
    const marks = new Map<number, Map<string, { at: number; fr: number; raised: boolean; added?: boolean }[]>>();
    const recent: { oid: number; key: string; at: number; fr: number }[] = [];
    const lately: { key: string; at: number; fr: number }[] = []; // vertices just put on a work list or called with
    // The vertices a value names: itself, or the numbers and names a record (a queued pair) holds.
    const held = new Map<number, Value[]>();
    const vertices = (v: Value | undefined): Value[] => {
      if (!v) return [];
      // A pair shown as text, "3, 1" (a C++ std::pair), is the numbers it holds.
      if (v.t === "str" && /^-?\d+(\s*,\s*-?\d+){1,2}$/.test(v.v.trim())) return v.v.split(",").map((n) => ({ t: "int", v: Number(n) }) as Value);
      if (v.t === "int" || v.t === "str") return [v];
      // A queued record (a vertex and its distance), not a table: only a few fields.
      const inner = v.t === "ref" ? held.get(v.oid) : undefined;
      return inner && inner.length <= 3 ? inner.filter((x) => x.t === "int" || x.t === "str") : [];
    };
    // A call's arguments name the vertex it walks only where the function calls itself: any other function
    // is handed numbers (a start, a size) that say nothing about what it has taken.
    const recursive = new Set<string>();
    {
      const names: string[] = [], by = new Map<number, string>();
      for (const e of this.stream.events) {
        if (e.k === "frame.enter") { const at = `${e.fn.fid}:${e.fn.line}:${e.fn.qualname}`; if (names.includes(at)) recursive.add(at); names.push(at); by.set(e.fr, at); }
        else if (e.k === "frame.exit") { const at = names.lastIndexOf(by.get(e.fr) ?? ""); if (at >= 0) names.splice(at, 1); }
      }
    }
    const takeBy = (fr: number, v: Value | undefined, at: number) => {
      for (const x of vertices(v)) {
        const list = taken.get(fr) ?? [];
        list.push({ at, key: valueKey(x) });
        taken.set(fr, list);
      }
    };
    // A vertex added to a work list, or called with, soon after a flag was set for it, was marked as it was queued.
    const queued = (fr: number | undefined, v: Value | undefined, at: number) => {
      if (fr === undefined) return;
      for (const x of vertices(v)) {
        const key = valueKey(x);
        for (const r of recent) if (r.fr === fr && r.key === key && at - r.at <= 16) { const m = marks.get(r.oid)?.get(r.key)?.find((w) => w.at === r.at); if (m) m.added = true; }
        lately.push({ key, at, fr });
        if (lately.length > 64) lately.shift();
      }
    };
    let atFr: number | undefined;
    const write = (oid: number, key: string, v: Value | undefined, at: number) => {
      first1(wrote, oid, key, at);
      if (v && truthy(v)) first1(raised, oid, key, at);
      if (atFr === undefined) return;
      let per = marks.get(oid);
      if (!per) marks.set(oid, per = new Map());
      const list = per.get(key) ?? [];
      const raisedNow = !!v && truthy(v);
      // The start vertex is often queued first and flagged on the next line.
      list.push({ at, fr: atFr, raised: raisedNow, added: raisedNow && lately.some((q) => q.fr === atFr && q.key === key && at - q.at <= 16) });
      per.set(key, list);
      recent.push({ oid, key, at, fr: atFr });
      if (recent.length > 64) recent.shift();
    };
    // Each list as the program left it so far, to see which element a whole-list replacement removed.
    const sameItems = (a: Value[], b: Value[]) => a.length === b.length && a.every((x, i) => valueKey(x) === valueKey(b[i]));
    const open: number[] = [];
    for (const e of this.stream.events) {
      // An object made without a frame was made by the innermost call still running.
      atFr = e.k === "obj.mut" || e.k === "obj.new" ? (e as { fr?: number }).fr ?? open.at(-1) : undefined;
      if (e.k === "frame.exit") { const at = open.lastIndexOf(e.fr); if (at >= 0) open.splice(at, 1); }
      if (e.k === "frame.enter") {
        open.push(e.fr);
        if (recursive.has(`${e.fn.fid}:${e.fn.line}:${e.fn.qualname}`)) for (const arg of e.args ?? []) if (arg.v.t === "int" || arg.v.t === "str") takeBy(e.fr, arg.v, e.seq);
      }
      if (e.k === "obj.new" && e.snap.kind !== "dict") held.set(e.oid, [...(e.snap.items ?? [])]);
      else if (e.k === "obj.mut" && !(e.snap?.kind === "dict")) {
        const before = held.get(e.oid);
        if (e.op === "replace" && e.snap) {
          const now = e.snap.items ?? [];
          if (before && now.length < before.length) {
            if (sameItems(now, before.slice(1))) takeBy(e.fr ?? -1, before[0], e.seq);
            else if (sameItems(now, before.slice(0, -1))) takeBy(e.fr ?? -1, before.at(-1), e.seq);
          } else if (before && now.length > before.length && !nested.has(e.oid)) queued(e.fr, now.at(-1), e.seq);
          held.set(e.oid, [...now]);
        } else if ((e.op === "pop" || e.op === "delete") && before) {
          const i = typeof e.path?.[0] === "number" ? e.path[0] : before.length - 1;
          takeBy(e.fr ?? -1, e.old ?? before[i < 0 ? before.length + i : i], e.seq);
          before.splice(i < 0 ? Math.max(0, before.length + i) : i, 1);
        } else if ((e.op === "append" || e.op === "insert") && before) { if (e.v && !nested.has(e.oid)) queued(e.fr, e.v, e.seq); before.push(...(e.v ? [e.v] : [])); }
        else if (e.op === "set" && before && typeof e.path?.[0] === "number" && e.v) before[e.path[0]] = e.v;
      }
      if (e.k === "obj.mut") {
        const k0 = e.path?.[0];
        if (e.op === "set" && k0 !== undefined) write(e.oid, typeof k0 === "number" ? valueKey({ t: "int", v: k0 } as Value) : valueKey(k0), e.v, e.seq);
        else if ((e.op === "insert" || e.op === "append") && e.v) write(e.oid, valueKey(e.v), { t: "bool", v: true } as Value, e.seq);
        else if (e.op === "replace" && e.snap) {
          const was = first.get(e.oid);
          // Looked up through maps: a long set or dict is replaced whole, and is not searched item by item.
          const members = new Set(e.snap.kind === "set" || e.snap.kind === "frozenset" ? (was?.items ?? []).map(valueKey) : []);
          const held0 = new Map<string, Value>();
          for (const [bk, bv] of was?.entries ?? []) if (!held0.has(valueKey(bk))) held0.set(valueKey(bk), bv);
          (e.snap.items ?? []).forEach((v, i) => {
            const kind = e.snap!.kind;
            const key = kind === "set" || kind === "frozenset" ? valueKey(v) : valueKey({ t: "int", v: i } as Value);
            const before = was?.items[i];
            if (kind === "set" || kind === "frozenset" ? !members.has(key) : !(before && truthy(before)) ) write(e.oid, key, kind === "set" || kind === "frozenset" ? ({ t: "bool", v: true } as Value) : v, e.seq);
          });
          for (const [k, v] of e.snap.entries ?? []) {
            const before = held0.get(valueKey(k));
            if (!(before && truthy(before))) write(e.oid, valueKey(k), v, e.seq);
          }
        }
      }
      if (e.k === "obj.new") {
        const items = e.snap.items ?? [], entries = e.snap.entries ?? [];
        // A work list born holding the start vertex ("queue = [start]", "deque([(start, 0)])"): that vertex was queued as it was marked.
        if (e.snap.kind === "list" && !nested.has(e.oid) && items.length <= 2) for (const v of items) queued(atFr, v, e.seq);
        // Born with members (a seen-set seeded with the start vertex): written when it was made.
        if (e.snap.kind === "set" || e.snap.kind === "frozenset") for (const v of items) write(e.oid, valueKey(v), { t: "bool", v: true } as Value, e.seq);
        for (const [k, v] of entries) write(e.oid, valueKey(k), v, e.seq);
        first.set(e.oid, { items, entries });
        if (!items.every(flag) || !entries.every(([, v]) => flag(v))) other.add(e.oid);
        if (e.snap.kind === "list" || e.snap.kind === "tuple") for (const v of items) { const r = refOid(v); if (r !== undefined) nested.add(r); }
      } else if (e.k === "obj.mut") {
        if (e.op === "set" && e.old) rewritten.add(e.oid);
        if (e.v && !flag(e.v)) other.add(e.oid);
        if (e.snap && (!(e.snap.items ?? []).every(flag) || !(e.snap.entries ?? []).every(([, v]) => flag(v)))) other.add(e.oid);
        const r = e.v ? refOid(e.v) : undefined;
        if (r !== undefined) nested.add(r);
      }
    }
    return this.history = { first, other, nested, rewritten, wrote, raised, taken, marks };
  }
  private history?: { first: Map<number, { items: Value[]; entries: [Value, Value][] }>; other: Set<number>; nested: Set<number>; rewritten: Set<number>; wrote: Map<number, Map<string, number>>; raised: Map<number, Map<string, number>>; taken: Map<number, { at: number; key: string }[]>; marks: Map<number, Map<string, { at: number; fr: number; raised: boolean; added?: boolean }[]>> };

  /** lists the program added to while it ran */
  private get grown(): Set<number> {
    return this.grownLists ??= new Set(this.stream.events.flatMap((e) => (e.k === "obj.mut" && (e.op === "append" || e.op === "insert" || e.op === "replace" || e.op === "set") ? [e.oid] : [])));
  }
  private grownLists?: Set<number>;

  /** For each object: the seq of its first growth and of its last mutation of any kind. */
  private get touched(): { firstGrow: Map<number, number>; grows: Map<number, number[]> } {
    if (this.touchedAt) return this.touchedAt;
    const firstGrow = new Map<number, number>(), grows = new Map<number, number[]>();
    for (const e of this.stream.events) {
      if (e.k !== "obj.mut") continue;
      if (e.op === "append" || e.op === "insert" || e.op === "replace" || e.op === "set") {
        if (!firstGrow.has(e.oid)) firstGrow.set(e.oid, e.seq);
        (grows.get(e.oid) ?? grows.set(e.oid, []).get(e.oid)!).push(e.seq);
      }
    }
    return this.touchedAt = { firstGrow, grows };
  }
  private touchedAt?: { firstGrow: Map<number, number>; grows: Map<number, number[]> };

  private graphRoles(state: State, step: EngineStep, g: GraphLayout & { oid: number }) {
    const roles = new Map<string, Role>();
    const keys = new Set(g.keys);
    // A node is visited when the program itself marked it while running: it grew
    // a set, raised a flag, or entered the key in a map it writes once per key
    // (parents, final distances). What an input already held says nothing.
    const facts = this.containerHistory;
    // The adjacency is still being written until its last growth up to this step; a key
    // marked before then belongs to the building (a data array indexed by vertex), not a walk.
    const { firstGrow, grows } = this.touched;
    const lastGrow = (oid: number | undefined) => {
      const list = oid === undefined ? undefined : grows.get(oid);
      if (!list) return -1;
      let lo = 0, hi = list.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (list[mid] <= state.seq) lo = mid + 1; else hi = mid; }
      return lo ? list[lo - 1] : -1;
    };
    const graphObj = state.objects.get(g.oid);
    const rowOids = new Set([...(graphObj?.items ?? []), ...(graphObj?.entries.map(([, v]) => v) ?? [])].map(refOid));
    // The whole run's last growth, not this step's: a flag raised while rows are still being
    // appended is part of the building even though more rows are yet to come.
    const lastEver = (oid: number | undefined) => (oid === undefined ? -1 : grows.get(oid)?.at(-1) ?? -1);
    const builtAt = Math.max(lastEver(g.oid), ...[...rowOids].map(lastEver));
    // A mark is the walk's own when a frame that had taken a vertex (been called with it, or removed it from a
    // work list) wrote it or a neighbour of it, or when it was queued as it was marked. Where in the run it
    // happened says nothing: a table of data written after the graph was built, or while it was being built,
    // is not a walk unless a vertex was being taken.
    const near = new Map<string, Set<string>>();
    for (const [a, b] of g.edges) {
      (near.get(a) ?? near.set(a, new Set()).get(a)!).add(b);
      (near.get(b) ?? near.set(b, new Set()).get(b)!).add(a);
    }
    const caused = (oid: number, key: string, flagsOnly: boolean): boolean =>
      (facts.marks.get(oid)?.get(key) ?? []).some((w) => (!flagsOnly || w.raised) && w.at <= state.seq && (w.added
        || (facts.taken.get(w.fr) ?? []).some((t) => t.at <= w.at && (t.key === key || near.get(t.key)?.has(key)))));
    void builtAt;
    const unreached = (v: Value) => v.t === "ref" || v.t === "none" || (v.t === "bool" && !v.v) || ((v.t === "int" || v.t === "float") && !(Number(numeric(v)) >= 0 && Number.isFinite(Number(numeric(v)))));
    const markVisited = (oid: number, o: { kind: string; items: Value[]; entries: [Value, Value][] }) => {
      const first = facts.first.get(oid);
      if (!first) return;
      const flags = !facts.other.has(oid);
      if (o.kind === "set" || o.kind === "frozenset") {
        const had = new Set(first.items.map(valueKey));
        if (o.items.every((v) => had.has(valueKey(v)))) return;
        for (const v of o.items) if (keys.has(valueKey(v)) && caused(oid, valueKey(v), false)) roles.set(valueKey(v), "visited");
      } else if (o.kind === "dict") {
        const was = new Map(first.entries.map(([k, v]) => [valueKey(k), v]));
        for (const [k, v] of o.entries) {
          const key = valueKey(k), before = was.get(key);
          if (!keys.has(key)) continue;
          if (flags ? truthy(v) && !(before && truthy(before)) && caused(oid, key, true) : !facts.rewritten.has(oid) && !unreached(v) && caused(oid, key, false)) roles.set(key, "visited");
        }
      } else if (o.kind === "list" && flags && !facts.nested.has(oid)) {
        o.items.forEach((v, q) => {
          const k = valueKey({ t: "int", v: q } as Value);
          if (keys.has(k) && q < first.items.length && truthy(v) && !truthy(first.items[q]) && caused(oid, k, true)) roles.set(k, "visited");
        });
      }
    };
    // visit-op targets, plus any live set/dict that currently holds graph node keys
    // (a seen-set's adds may be recognised as insert, not visit)
    const container = state.objects.get(g.oid);
    const adjacencyRows = new Set([...(container?.items ?? []), ...(container?.entries.map(([, v]) => v) ?? [])].map(refOid));
    for (const [oid, o] of state.objects) if (oid !== g.oid && !adjacencyRows.has(oid)) markVisited(oid, o);
    for (const p of this.panels) if (p.kind === "stack" || p.kind === "queue" || p.kind === "heap") {
      for (const v of state.objects.get(p.oids[0])?.items ?? []) { const k = this.graphKey(state, v); if (k && keys.has(k) && !roles.has(k)) roles.set(k, "frontier"); }
    }
    for (const [k, r] of step.hl) if (k.startsWith("gk:")) roles.set(k.slice(3), r === "visit" ? "current" : r);
    const hot = [...step.hl].filter(([k]) => k.startsWith("gk:")).map(([k]) => k.slice(3));
    const current = [...roles.entries()].find(([k, r]) => !k.startsWith("e:") && (r === "current" || r === "visit"));
    if (current) for (const h of hot) if (h !== current[0]) roles.set(`e:${current[0]}>${h}`, "current");
    // A list of node keys is a result. Number that order. Paint it as a path only when
    // consecutive entries are real edges; a visit order is not a path.
    const frontierOids = new Set(this.panels.filter((p) => p.kind === "stack" || p.kind === "queue" || p.kind === "heap").map((p) => p.oids[0]));
    let best: string[] = [];
    // A list is an order of something only once the graph is built: a list that was
    // filled while the adjacency was still being written is how it was built, not
    // how it was walked.
    // Growth up to this step only: removals (an Euler walk popping edges) are not building.
    const built = Math.max(lastGrow(g.oid), ...[...adjacencyRows].map(lastGrow));
    for (const [oid, o] of state.objects) {
      // Only a list the program built up is a result: an input record that happens
      // to hold node ids is not an order of anything.
      if (o.kind !== "list" || oid === g.oid || adjacencyRows.has(oid) || frontierOids.has(oid) || !this.grown.has(oid) || (firstGrow.get(oid) ?? -1) < built) continue;
      const seq = o.items.map((v) => this.graphKey(state, v)).filter((k): k is string => !!k && keys.has(k));
      // A trail accumulates: about one growth event per element. A pair assigned in one
      // go (a candidate edge, a (u, v) result) is a value, not the order something was visited.
      const growth = grows.get(oid)?.length ?? 0;
      const accumulated = growth >= seq.length - 1 && (seq.length >= 3 || growth >= seq.length);
      if (accumulated && seq.length >= 2 && seq.length === o.items.length && new Set(seq).size === seq.length && seq.length > best.length) best = seq;
    }
    const touch = new Set(g.edges.flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`]));
    const isPath = best.length > 1 && best.every((k, i) => i === 0 || touch.has(`${best[i - 1]}>${k}`));
    if (isPath) {
      // Same user-visible path paint as M2: path-role nodes + link-role edges along the trail.
      for (const k of best) roles.set(k, "path");
      for (let i = 1; i < best.length; i++) if (!roles.has(`e:${best[i - 1]}>${best[i]}`)) roles.set(`e:${best[i - 1]}>${best[i]}`, "link");
    }
    return { roles, order: new Map(best.map((k, i) => [k, i + 1])) };
  }

  /**
   * Generic-scene steps: thin adapter over plan({ presentation: "generic" }).
   * Same state reconstruction, push, grain, and indexed causalLoc as structure plans.
   */
  static genericSteps(
    stream: IrStream,
    opts: { grain?: EngineOptions["grain"]; maxSteps?: number; from?: EngineOptions["from"] } = {},
    page: { first: number; next?: number } = { first: 0 },
  ): {
    i: number; scene: "generic"; tone: "start" | "note"; label?: string; p: "inferred";
    confidence: number; evidence: number[]; seq: number; fr?: number; fid?: number; line?: number; sentence: string;
  }[] {
    const eng = new Engine(stream, recognize(stream), {
      presentation: "generic",
      done: false,
      maxSteps: opts.maxSteps ?? 50_000,
      grain: opts.grain ?? "semantic",
      from: opts.from,
    });
    page.first = eng.first;
    page.next = eng.next;
    const bySeq = new Map(stream.events.map((ev) => [ev.seq, ev]));
    const drawn: ReturnType<typeof Engine.genericSteps> = eng.steps.map((s) => {
      const ev = bySeq.get(s.seq);
      const fr = ev && "fr" in ev ? (ev as { fr?: number }).fr : undefined;
      return {
        i: s.i,
        scene: "generic" as const,
        tone: (eng.first + s.i === 0 ? "start" : "note") as "start" | "note",
        label: s.label,
        p: "inferred" as const,
        confidence: 1,
        evidence: s.evidence,
        seq: s.seq,
        fr,
        fid: s.fid,
        line: s.line,
        sentence: s.sentence,
      };
    });
    return drawn;
  }
}

/** Index of the last element of an ascending list whose key is at most `limit`, or -1. */
function lastAtMost<T>(list: T[], limit: number, key: (x: T) => number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(list[mid]) <= limit) lo = mid + 1; else hi = mid;
  }
  return lo - 1;
}

const truthy = (v: Value) => !(v.t === "none" || (v.t === "bool" && !(v as { v: boolean }).v) || ((v.t === "int" || v.t === "float") && Number((v as { v: unknown }).v) === 0));
const i0 = (t: OpTarget): number | undefined => (typeof t.path?.[0] === "number" ? (t.path[0] as number) : undefined);

/** Apply one id operation to the list in `ids`, in place: a copy per operation made a seek cost the list's length. */
function applyId(ids: Map<number, string[]>, op: IdOp) {
  let cur = ids.get(op.oid);
  if (!cur) ids.set(op.oid, (cur = []));
  applyIdOp(cur, op);
}
function applyIdOp(a: string[], op: IdOp): void {
  if (op.k === "swap") { if (op.i < a.length && op.j < a.length) [a[op.i], a[op.j]] = [a[op.j], a[op.i]]; }
  else if (op.k === "ins") a.splice(Math.min(op.i, a.length), 0, op.id);
  else if (op.k === "del") { if (op.i >= 0 && op.i < a.length) a.splice(op.i, 1); }
  else if (op.n < a.length) a.length = op.n;
}
function simulate(cur: string[], ops: IdOp[]): string[] {
  const a = cur.slice();
  for (const op of ops) applyIdOp(a, op);
  return a;
}

