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
import type { IrStream } from "../stream";
import { cursorTargets, discoverCursors } from "../cursors";
import { apply, emptyState, numeric, Replay, valueKey, type State } from "../replay";
import type { IrEvent, Value } from "../types";
import { STR_CELL, type Recognition, type SemanticOpV1, type OpTarget } from "../recognize";
import { choosePanels, describe, streamHasString } from "../structures";
import type { Mark, PanelBox, Primitive, Role, Scene } from "./marks";
import { absorb, finishNote, snapLive, type LiveBind, type StepChange, type StepNote } from "./note";
import {
  adjacency, CAP_CELLS, CAP_FRAMES, itemIds, heapKey, heapOk, layoutBars, layoutCallStack, layoutCallTree, type CallNode, layoutGraph, layoutGraphLayers, layoutHeap, layoutList,
  layoutMap, layoutMatrix, layoutRow, layoutSet, layoutStack, layoutString, layoutTree, nodeSlots, packStage, refOid, short, type Box, type Ctx, type GraphLayout, type PanelKind,
} from "./layout";

export interface PanelSpec { id: string; kind: PanelKind; oids: number[]; title: string; caption?: string; bars?: boolean; base?: 0 | 1; slots?: string[]; extent?: number; heat?: number }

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
  /** Values read and written, from the replayed frame. Absent when nothing was bound. */
  note?: StepNote;
}

export interface EngineOptions {
  width?: number;
  height?: number;
  graphOid?: number | null;
  callStack?: boolean;
  maxSteps?: number;
  checkpointEvery?: number;
  /** add a final "Done" step (the program returned normally) */
  done?: boolean;
  /** How many structures to track. Unset means every recognised structure. */
  maxStructures?: number;
}

const OP_PRIMITIVE: Record<string, Primitive> = {
  swap: "swap", compare: "compare", read: "read", write: "write", push: "push", pop: "pop", enqueue: "enqueue", dequeue: "dequeue",
  insert: "insert", delete: "delete", link: "link", unlink: "unlink", visit: "visit", relax: "write", cell_update: "cell-update",
};
const OP_ROLE: Record<string, Role> = {
  swap: "swap", compare: "compare", read: "compare", write: "write", relax: "write", cell_update: "write", push: "write", enqueue: "write",
  insert: "write", pop: "focus", dequeue: "focus", delete: "focus", link: "link", unlink: "link", visit: "visit",
};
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

export class Engine {
  readonly steps: EngineStep[] = [];
  readonly panels: PanelSpec[] = [];
  /** Panel ids the user pinned. They take a large cell ahead of automatic focus. */
  pinned: string[] = [];
  readonly omitted: number = 0;
  readonly width: number;
  readonly height: number;
  private replay: Replay;
  private idCheckpoints: Map<number, string[]>[] = [];
  private K = 128;
  private boxes = new Map<string, Box>();
  private graph?: GraphLayout & { oid: number; containers: Set<number> };
  private maxAbs = new Map<number, number>();
  private matrixCells = new Map<number, number>();
  private rowOf = new Map<number, [number, number]>();
  /** int variables that index a drawn sequence: used inside a subscript in the executed source AND in range (evidence, never names) */
  cursors: string[] = [];
  /** matrix cell key -> seq of its first observed write, so computed cells stay distinct from the initial fill */
  private cellWritten = new Map<string, number>();
  /** visit order of graph keys collected into a result list at the state being drawn */
  private visitOrder = new Map<string, number>();
  private targets = new Map<string, Set<string>>();
  /** observed calls (implicit scopes such as <genexpr> / <module> are folded away) */
  private calls = new Map<number, CallNode>();
  private callVis = new Map<number, number | undefined>();
  private tree: { nodes: CallNode[]; leaves: number; depth: number } | null = null;
  /** String shown at each step. After the frame returns, the last text stays so the panel does not go blank. */
  private stringAt: string[] = [];
  /** First heapq or priority-queue call for a list. Earlier steps are still an array. */
  private heapFrom = new Map<number, number>();

  constructor(private stream: IrStream, private rec: Recognition, private opts: EngineOptions = {}) {
    this.width = opts.width ?? 1000;
    this.height = opts.height ?? 560;
    this.replay = new Replay(stream.events, opts.checkpointEvery ?? 2048);
    for (const e of stream.events) {
      if (e.k !== "call.native" || !(e.fn.startsWith("heapq.heap") || e.fn.startsWith("std.priority_queue."))) continue;
      const a = e.args?.[0];
      if (a && a.t === "ref" && !this.heapFrom.has(a.oid)) this.heapFrom.set(a.oid, e.seq);
    }
    this.choose(opts);
    this.omitted = this.plan(opts.maxSteps ?? 20000);
    this.addCallTree();
    this.place();
  }

  // ---------------------------------------------------------------- panels
  private choose(opts: EngineOptions) {
    const rec = this.rec;
    const budget = opts.maxStructures && opts.maxStructures > 0 ? opts.maxStructures : Number.POSITIVE_INFINITY;
    const ps = choosePanels(rec, budget);
    // Every recognised structure is tracked. The stage draws four large and
    // lists the rest. maxStructures is the only ceiling, and it is optional.
    if (opts.graphOid !== undefined && opts.graphOid !== null) this.panels.push({ id: "graph", kind: "graph", oids: [opts.graphOid], title: TITLE.graph });
    for (const p of ps) {
      if (this.panels.length >= budget) break;
      this.panels.push({ id: `${p.kind}:${p.oids[0] ?? "main"}`, kind: p.kind, oids: p.oids, title: TITLE[p.kind] });
    }
    // String structures often have no object id in Recognition; still draw a text panel
    // when the stream itself carries a string value (do not retune the recogniser).
    if (!this.panels.some((p) => p.kind === "string") && this.panels.length < budget && this.tracedString()) {
      this.panels.push({ id: "string:main", kind: "string", oids: [], title: TITLE.string });
    }
    if (opts.callStack ?? rec.structures.some((s) => s.kind === "call_tree")) this.panels.push({ id: "callstack", kind: "callstack", oids: [], title: TITLE.callstack });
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
    const listPanels = this.panels.filter((p) => p.kind === "array" || p.kind === "stack" || p.kind === "queue" || p.kind === "heap" || p.kind === "set");
    const listOids = new Set(listPanels.map((p) => p.oids[0]));
    const nodePanelOids = new Set(this.panels.filter((p) => p.kind === "linked_list" || p.kind === "tree").flatMap((p) => p.oids));
    const panelOids = new Set(this.panels.flatMap((p) => p.oids));
    const hasFrames = this.panels.some((p) => p.kind === "callstack");
    const graphPanel = this.panels.find((p) => p.kind === "graph");
    const visitContainers = new Set<number>();
    for (const o of rec.ops) if (o.op === "visit") for (const t of o.targets) visitContainers.add(t.oid);

    const hasString = this.panels.some((p) => p.kind === "string");
    const onPanel = (o: SemanticOpV1) => o.targets.some((t) => panelOids.has(t.oid) || this.rowParent(t.oid) !== undefined);
    // ops worth a step: anything on a drawn panel, every compare (they narrate decisions), visits (graph roles).
    // string panels have no object ids, so index/read/write/compare on a character still become steps.
    const ops = rec.ops
      .filter((o) => (o.op === "read" ? onPanel(o) || hasString : o.op === "compare" || o.op === "visit" || onPanel(o) || (hasString && o.op === "write") || panelOids.size === 0))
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
    let bi = 0;
    const ids = new Map<number, string[]>();
    let mint = 0;
    const fresh = (oid: number) => `${oid}:${mint++}`;
    const heapVotes = new Map<number, [number, number]>();
    const slotSeen = new Map<string, string[]>();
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
    const liveBinds: Map<string, LiveBind> = new Map();
    const pending: Map<string, StepChange> = new Map();

    const push = (s: Omit<EngineStep, "i">) => {
      if (this.steps.length >= maxSteps) return false;
      if (this.steps.length % this.K === 0) this.idCheckpoints.push(new Map([...ids].map(([k, v]) => [k, v.slice()])));
      const live = this.pickString(state);
      this.stringAt.push(live || this.stringAt[this.stringAt.length - 1] || "");
      const note = finishNote(pending, state, this.lineOf(s.fid, s.line), s.sentence, resultText);
      this.steps.push({ ...s, note, i: this.steps.length });
      for (const op of s.ids) applyId(ids, op);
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

    // Start step: the scene at the first recorded event (structures appear through create steps)
    const firstSeq = events.length ? events[0].seq : 0;
    for (let q = 0; q < events.length; q++) {
      const e = events[q];
      while (bi < events.length && events[bi].seq < e.seq) apply(before, events[bi++]);
      apply(state, e);
      if (e.k === "frame.exit" && e.how === "return" && e.v && e.v.t !== "none") {
        const name = before.frames.find((f) => f.fr === e.fr)?.name ?? "";
        if (name && !name.startsWith("<")) resultText = `${name} returns ${short(state, e.v, 24)}`;
      }
      absorb(liveBinds, pending, snapLive(state));
      this.track(e, state, panelOids, maxLen);
      if (hasFrames) this.noteCall(e, state);
      // obj.* events carry no location: use the line the active frame is on
      const top = state.frames[state.frames.length - 1];
      const loc = e.loc ?? (top?.line !== undefined ? { f: top.fid ?? 0, l: top.line } : undefined);
      // A tree or linked structure that arrives as an argument is complete at the call,
      // not at the first object allocation. Starting there shows the input, not an empty frame.
      const deferInput = nodePanelOids.size > 0 && !hasFrames;
      if (!deferInput && (e.seq === firstSeq || (q === 0 && firstSeq > events.length))) {
        const out: IdOp[] = [];
        reconcile(out);
        push({ seq: e.seq, primitive: "none", label: "Start", sentence: "Start", evidence: [], fid: loc?.f, line: loc?.l, hl: [], ids: out });
      }
      if (deferInput && !sawLine && e.k === "frame.enter" && !this.steps.some((s) => s.label === "Input")) {
        const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 8)}`).join(", ");
        const out: IdOp[] = [];
        reconcile(out);
        push({ seq: e.seq, primitive: "none", label: "Input", sentence: args ? `Call ${e.fn.name}(${args})` : `Call ${e.fn.name}()`, evidence: [e.seq], fid: e.fn.fid ?? loc?.f, line: e.fn.line ?? loc?.l, hl: [], ids: out });
      }
      // ---- creation of drawn objects (the panel object itself, or a node joining a node structure)
      if (e.k === "line") sawLine = true;
      // objects first seen while the call is being set up (arguments) existed before: part of Start
      if (e.k === "obj.new" && panelOids.has(e.oid) && !created.has(e.oid) && e.seq > firstSeq && sawLine) {
        created.add(e.oid);
        const out: IdOp[] = [];
        reconcile(out);
        const node = nodePanelOids.has(e.oid);
        const spec = this.panelOf(e.oid)!;
        push({ seq: e.seq, primitive: node ? "allocate" : "create", label: node ? "Allocate" : "Create", sentence: node ? `Allocate a ${e.type.name}` : `Create the ${TITLE[spec.kind].toLowerCase()}`,
          evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: node ? [[`n:${e.oid}`, "focus"]] : [], ids: out });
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
      if (hasFrames && (e.k === "frame.enter" || e.k === "frame.exit") && e.seq > firstSeq) {
        const depth = state.frames.length;
        if (e.k === "frame.enter") {
          const cs = this.panels.find((p) => p.kind === "callstack");
          if (cs) cs.heat = (cs.heat ?? 0) + 1;
          const args = (e.args ?? []).filter((a) => !a.receiver).slice(0, 3).map((a) => `${a.name}=${short(state, a.v, 8)}`).join(", ");
          const collapse = depth === CAP_FRAMES + 1;
          // Highlight the call site (the caller's current line), not the callee's `def`.
          // A top-level entry has no caller, so the function's own line still stands.
          const caller = before.frames[before.frames.length - 1];
          const callFid = caller ? caller.fid : (e.fn.fid ?? loc?.f);
          const callLine = caller ? caller.line : (e.fn.line ?? loc?.l);
          push({ seq: e.seq, primitive: collapse ? "collapse" : "frame-enter", label: collapse ? "Collapse" : "Call", sentence: `Call ${e.fn.name}(${args})${collapse ? " — older frames fold away" : ""}`,
            evidence: [e.seq], fid: callFid, line: callLine, hl: [[`f:${e.fr}`, "frame-top"]], ids: [] });
        } else if (e.how !== "yield") {
          const name = before.frames.find((f) => f.fr === e.fr)?.name ?? "frame";
          const expand = depth === CAP_FRAMES;
          const out = e.how === "unwind" ? `${name} unwinds (exception)` : `${name} returns ${e.v ? short(state, e.v, 12) : "None"}`;
          push({ seq: e.seq, primitive: expand ? "expand" : "frame-exit", label: expand ? "Expand" : "Return", sentence: out + (expand ? " — folded frames return to view" : ""),
            evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: returnedIndex(e.v), ids: [] });
        }
      } else if (e.k === "frame.exit" && e.seq > firstSeq && e.how !== "yield" && (nodePanelOids.size > 0 || returnedIndex(e.v).length > 0 || holdsText(e.fr))) {
        const name = before.frames.find((f) => f.fr === e.fr)?.name ?? "The function";
        const out = e.how === "unwind" ? `${name} unwinds (exception)` : `${name} returns ${e.v ? short(state, e.v, 16) : "None"}`;
        push({ seq: e.seq, primitive: "frame-exit", label: "Return", sentence: out, evidence: [e.seq], fid: loc?.f, line: loc?.l, hl: returnedIndex(e.v), ids: [] });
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
        let sent = sentence, lab = label;
        if (o.op === "write" && t0 && i0(t0) !== undefined && this.rowParent(t0.oid) !== undefined) primitive = "cell-update";
        // a write that copies the neighbour's old value is a shift: show it as a move
        if (o.op === "write" && t0 && listOids.has(t0.oid) && i0(t0) !== undefined) {
          const k = i0(t0)!;
          const pv = before.objects.get(t0.oid)?.items ?? [];
          const nv = state.objects.get(t0.oid)?.items[k];
          for (const nb of [k - 1, k + 1]) if (nv && pv[nb] && pv[k] && valueKey(pv[nb]) === valueKey(nv) && valueKey(pv[k]) !== valueKey(nv)) { primitive = "move"; lab = "Shift"; sent = `Shift ${short(state, nv)} from slot ${nb} to slot ${k}`; break; }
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
        for (const spec of touched) spec.heat = (spec.heat ?? 0) + 1;
        const role: Role = o.op === "compare" ? compareRole(o.why) : (OP_ROLE[o.op] ?? "focus");
        const graphKeys = graphPanel ? new Set(adjacency(state, graphPanel.oids[0]).keys) : null;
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
        if (push({ seq: e.seq, primitive, label: lab, sentence: sent, op: o, evidence: o.evidence, fid: o.fid ?? loc?.f, line: o.line ?? loc?.l, hl, ids: out })) usedOps++;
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
        if (spec && (spec.kind === "array" || spec.kind === "stack" || spec.kind === "queue")) {
          const items = state.objects.get(oid)?.items ?? [];
          for (const v of items) { const n = numeric(v); if (n !== null) this.maxAbs.set(oid, Math.max(this.maxAbs.get(oid) ?? 0, Math.abs(n))); }
        }
        if (spec && (spec.kind === "linked_list" || spec.kind === "tree")) {
          const nodes = new Set(spec.oids.filter((x) => state.objects.has(x)));
          const s = nodeSlots(state, nodes);
          if (s.length >= (slotSeen.get(spec.id)?.length ?? 0)) slotSeen.set(spec.id, s);
        }
      }
      // Early-exit: once the step cap is reached, do not apply the rest of a huge write-heavy stream.
      if (this.steps.length >= maxSteps) {
        omitted += Math.max(0, ops.length - usedOps);
        capped = true;
        break;
      }
    }
    if (!this.steps.length) push({ seq: 0, primitive: "none", label: "Start", sentence: "Start", evidence: [], hl: [], ids: [] });
    // Done: the final replayed state, no leftover highlights (the result is the layout itself)
    // A capped plan stops at maxSteps and does not pretend the program finished.
    if (this.opts.done && !capped) {
      const out: IdOp[] = [];
      reconcile(out);
      const answer = this.finishedAnswer(state);
      push({ seq: events.length, primitive: "highlight", label: "Done", sentence: answer.text ? `Finished · ${answer.text}` : "Finished", evidence: this.stream.end ? [this.stream.end.seq] : [], fid: answer.fid, line: answer.line, hl: [], ids: out });
    }

    if (this.panels.some((p) => p.kind === "array" || p.kind === "string")) { this.cursors = discoverCursors(events, this.stream.sources.values()); this.targets = cursorTargets(this.stream.sources.values()); }
    for (const p of this.panels) {
      if (p.kind === "heap") { const [b0, b1] = heapVotes.get(p.oids[0]) ?? [0, 0]; p.base = b1 > b0 ? 1 : 0; }
      if (p.kind === "array") p.bars = (maxLen.get(p.oids[0]) ?? 0) > 24 && (this.maxAbs.get(p.oids[0]) ?? 0) > 0;
      if (p.kind === "linked_list" || p.kind === "tree") p.slots = slotSeen.get(p.id) ?? [];
      p.caption = this.captionFor(p);
    }
    if (graphPanel) {
      const oid = graphPanel.oids[0];
      const adj = adjacency(state, oid);
      const pairs = new Set(adj.edges.map(([a, b]) => `${a}>${b}`));
      const directed = adj.edges.some(([a, b]) => !pairs.has(`${b}>${a}`));
      this.graph = { ...adj, oid, directed, pos: layoutGraphLayers(adj.keys, adj.edges), containers: visitContainers };
    }
    for (const p of this.panels) {
      if (p.kind === "graph") p.extent = Math.max(1, this.graph?.keys.length ?? 1);
      else if (p.kind === "matrix") p.extent = Math.max(1, this.matrixCells.get(p.oids[0]) ?? 1);
      else if (p.kind === "tree" || p.kind === "linked_list") p.extent = Math.max(1, p.oids.length);
      else p.extent = Math.max(1, maxLen.get(p.oids[0]) ?? (p.oids.length || 1));
    }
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
      if (c) { c.exit = e.seq; c.unwound = e.how === "unwind"; c.ret = e.v ? short(state, e.v, 8) : "None"; }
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

  /** Slide a labelled marker under the cell each cursor currently names (same id every step: it glides). */
  private cursorMarks(state: State, ids: Map<number, string[]>, marks: Mark[]) {
    if (!this.cursors.length) return;
    const top = state.frames[state.frames.length - 1];
    if (!top) return;
    const taken = new Map<string, number>();
    for (const name of this.cursors) {
      const v = top.locals[name];
      if (!v || v.t !== "int") continue;
      const k = Number((v as { v: unknown }).v);
      if (!Number.isInteger(k) || k < 0) continue;
      for (const p of this.panels) {
        let ax: number | undefined, ay: number | undefined;
        const tg = this.targets.get(name);
        // names the panel's sequence is bound to in any live frame (a helper's parameter is not the caller's variable)
        const bound = new Set<string>();
        const txt = p.kind === "string" ? this.pickStringVar(state)?.[1] : undefined;
        for (const f of state.frames) for (const [n, v] of Object.entries(f.locals)) if ((p.kind === "array" && refOid(v) === p.oids[0]) || (txt !== undefined && v.t === "str" && v.v === txt)) bound.add(n);
        if (tg && bound.size && ![...bound].some((n) => tg.has(n))) continue;
        if (p.kind === "string") {
          const c = marks.find((m) => m.id === `s:${k}`);
          if (c) {
            ax = c.x + c.w / 2; ay = c.y + c.h + 30;
            if (c.role === "idle" || c.role === "muted") c.role = "focus";
          }
        } else if (p.kind === "array") {
          const o = state.objects.get(p.oids[0]);
          if (!o || k >= o.items.length || k >= CAP_CELLS * (p.bars ? 40 : 1)) continue;
          const c = marks.find((m) => m.id === itemIds({ state, ids, hl: new Map(), panel: p.id }, p.oids[0], o.items.length)[k]);
          if (c) { ax = c.x + c.w / 2; ay = c.kind === "bar" ? c.y + c.h + 26 : c.y + c.h + 32; }
        }
        if (ax === undefined || ay === undefined) continue;
        const slot = `${p.id}:${k}`;
        const q = taken.get(slot) ?? 0;
        taken.set(slot, q + 1);
        marks.push({ id: `cur:${name}`, kind: "text", panel: p.id, x: ax, y: ay + q * 14, w: 0, h: 0, label: `▲ ${name}`, role: "current", fs: 12, anchor: "middle" });
        break;
      }
    }
  }

  /** caption per oid: the name bound in the shallowest frame (the caller's name, not a helper's parameter) */
  private names = new Map<number, [number, string]>();
  private name(oid: number, depth: number, name: string) {
    const cur = this.names.get(oid);
    if (!cur || depth < cur[0]) this.names.set(oid, [depth, name]);
  }
  private track(e: IrEvent, state: State, panelOids: Set<number>, maxLen: Map<number, number>) {
    if (e.k === "var.set") { const r = refOid(e.v); const d = state.frames.findIndex((f) => f.fr === e.fr); if (r !== undefined && panelOids.has(r)) this.name(r, d < 0 ? 0 : d + 1, e.name); }
    if (e.k === "frame.enter") for (const a of e.args ?? []) { const r = refOid(a.v); if (r !== undefined && panelOids.has(r)) this.name(r, state.frames.length, a.name); }
    if (e.k === "obj.new" || e.k === "obj.mut") {
      const oid = (e as { oid: number }).oid;
      const o = state.objects.get(oid);
      if (o && panelOids.has(oid)) maxLen.set(oid, Math.max(maxLen.get(oid) ?? 0, o.items.length));
      if (o && this.panelOf(oid)?.kind === "matrix") {
        let cells = 0;
        for (const v of o.items) cells += state.objects.get(refOid(v) ?? -1)?.items.length ?? 1;
        this.matrixCells.set(oid, Math.max(this.matrixCells.get(oid) ?? 0, cells));
      }
      // matrix rows: remember which (matrix, row) a row list is, so a write to the row lights the right cell
      if (o && panelOids.has(oid) && this.panelOf(oid)?.kind === "matrix") o.items.forEach((v, r) => { const ro = refOid(v); if (ro !== undefined) this.rowOf.set(ro, [oid, r]); });
    }
  }
  private rowParent(oid: number) { return this.rowOf.get(oid); }
  private captionFor(p: PanelSpec): string | undefined {
    // node structures: the pointer labels already name head/cur/...; a single caption would pick one arbitrarily
    if (p.kind === "callstack" || p.kind === "linked_list" || p.kind === "tree") return undefined;
    const got = p.oids.map((o) => this.names.get(o)).filter((x): x is [number, string] => !!x).sort((a, b) => a[0] - b[0]);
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
      const keys = new Set(adjacency(state, this.panels.find((p) => p.kind === "graph")!.oids[0]).keys);
      for (const x of tup.items) if (keys.has(valueKey(x))) return valueKey(x);
      return undefined;
    }
    return valueKey(v);
  }

  // ---------------------------------------------------------------- placement (once per run)
  private weight(k: PanelKind): number {
    if (k === "string") return 1.2;
    if (k === "calltree") return 4;
    if (k === "array" || k === "queue" || k === "set") return 1.4;
    if (k === "map" || k === "linked_list") return 1.8;
    if (k === "heap") return 3.6;
    return 3;
  }

  /** Longest string local in the topmost frame that has one (string panels have no object id). */
  private pickString(state: State): string | undefined { return this.pickStringVar(state)?.[1]; }
  private pickStringVar(state: State): [string, string] | undefined {
    for (let i = state.frames.length - 1; i >= 0; i--) {
      let best: [string, string] | undefined;
      for (const [k, v] of Object.entries(state.frames[i].locals)) {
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

  private panelEmpty(p: PanelSpec, state: State, step?: number): boolean {
    if (p.kind === "callstack") return state.frames.length === 0;
    if (p.kind === "calltree") return false;
    if (p.kind === "string") return !(this.pickString(state) || (step !== undefined && this.stringAt[step]));
    if (p.kind === "graph") return !this.graph;
    const o = p.oids[0] !== undefined ? state.objects.get(p.oids[0]) : undefined;
    if (!o) return p.kind === "linked_list" || p.kind === "tree" ? p.oids.every((id) => !state.objects.has(id)) : true;
    if (p.kind === "map") return o.entries.length === 0;
    if (p.kind === "linked_list" || p.kind === "tree") return false;
    return o.items.length === 0;
  }

  /**
   * More than four structures. Space follows shape and how often each
   * structure was touched, not a fixed combination. Two-dimensional
   * structures share the tall region in proportion to that score. One
   * linear structure takes a full-width band. Stacks and the call stack
   * take a side rail. A pin is drawn even when its score is low, and the
   * first pin of a class is placed first in that class. The rest stay in
   * the pin row. Scores are run-wide, so the boxes do not move between steps.
   */
  private layoutMany(): Map<string, Box> {
    return packStage(this.panels.map((p) => ({
      id: p.id,
      kind: p.kind,
      extent: p.kind === "graph" ? Math.max(1, this.graph?.keys.length ?? p.extent ?? 1) : Math.max(1, p.extent ?? 1),
      heat: p.heat ?? 0,
    })), this.pinned, this.width, this.height);
  }

  private layoutBoxes(state: State, step?: number): Map<string, Box> {
    const pool = this.panels.filter((p) => p.kind !== "callstack" && p.kind !== "calltree");
    if (pool.length > 4) return this.layoutMany();
    const W = this.width, H = this.height, pad = 18, top = 30, COLLAPSED = 28;
    const side = this.panels.filter((p) => p.kind === "callstack" || p.kind === "stack");
    const main = this.panels.filter((p) => !side.includes(p));
    const primary = main[0]?.id;
    const empty = (p: PanelSpec) => p.id !== primary && this.panelEmpty(p, state, step);
    const boxes = new Map<string, Box>();
    let right = W - pad;
    for (const p of side.slice().reverse()) {
      const collapsed = empty(p);
      const w = collapsed ? COLLAPSED : (main.length ? (p.kind === "callstack" ? 230 : 200) : Math.floor((W - 2 * pad - 24 * (side.length - 1)) / side.length));
      const x = Math.max(pad, right - w);
      boxes.set(p.id, { x, y: top, w: right - x, h: H - top - pad });
      right = x - (collapsed ? 10 : 24);
    }
    const width = Math.max(40, right - pad);
    // Three or more structures share the stage as a grid, so a graph and the
    // collections it updates stay visible together. Two or fewer stay stacked.
    if (main.length >= 3) {
      const show = [...main].sort((a, b) => this.gridRank(a.kind) - this.gridRank(b.kind));
      const live = show.filter((p) => !empty(p));
      const dead = show.filter((p) => empty(p));
      // Rows need room for the lower panel's title, which sits above its box.
      const gap = 16, rowGap = 32;
      const deadH = dead.length ? dead.length * COLLAPSED + (dead.length - 1) * 8 + rowGap : 0;
      const gridH = Math.max(COLLAPSED, H - top - pad - deadH);
      const cols = 2;
      const rows = Math.max(1, Math.ceil(live.length / cols));
      const cw = (width - gap * (cols - 1)) / cols;
      const ch = (gridH - rowGap * (rows - 1)) / rows;
      live.forEach((p, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        boxes.set(p.id, { x: pad + c * (cw + gap), y: top + r * (ch + rowGap), w: cw, h: ch });
      });
      let y = top + gridH + (dead.length ? rowGap : 0);
      for (const p of dead) {
        boxes.set(p.id, { x: pad, y, w: width, h: COLLAPSED });
        y += COLLAPSED + 8;
      }
      return boxes;
    }
    const live: boolean[] = main.map((p) => !empty(p));
    const total = main.reduce((s, p, i) => s + (live[i] ? this.weight(p.kind) : 0), 0) || 1;
    const gaps = Math.max(0, main.length - 1) * (top + 6);
    let collapsedH = 0; for (let i = 0; i < main.length; i++) if (!live[i]) collapsedH += COLLAPSED;
    const avail = Math.max(COLLAPSED, H - top - pad - gaps - collapsedH);
    let y = top;
    for (let i = 0; i < main.length; i++) {
      const p = main[i];
      const h = live[i] ? (avail * this.weight(p.kind)) / total : COLLAPSED;
      boxes.set(p.id, { x: pad, y, w: width, h });
      y += h + top + 6;
    }
    return boxes;
  }

  /** Reading order for a shared stage: the structure, then what drives it, then tables. */
  private gridRank(k: PanelKind): number {
    if (k === "graph" || k === "tree" || k === "linked_list" || k === "calltree") return 0;
    if (k === "heap" || k === "stack" || k === "queue") return 1;
    if (k === "array" || k === "matrix" || k === "string") return 2;
    return 3;
  }

  private place() {
    // Default packing (all panels treated as occupied); sceneAt uses layoutBoxes per step.
    const W = this.width, H = this.height, pad = 18, top = 30;
    const side = this.panels.filter((p) => p.kind === "callstack" || p.kind === "stack");
    const main = this.panels.filter((p) => !side.includes(p));
    let right = W - pad;
    for (const p of side.slice().reverse()) {
      const w = main.length ? (p.kind === "callstack" ? 230 : 200) : Math.floor((W - 2 * pad - 24 * (side.length - 1)) / side.length);
      const x = Math.max(pad, right - w);
      this.boxes.set(p.id, { x, y: top, w: right - x, h: H - top - pad });
      right = x - 24;
    }
    const total = main.reduce((s, p) => s + this.weight(p.kind), 0) || 1;
    let y = top;
    const avail = H - top - pad - (main.length - 1) * (top + 6);
    for (const p of main) {
      const h = (avail * this.weight(p.kind)) / total;
      this.boxes.set(p.id, { x: pad, y, w: right - pad, h });
      y += h + top + 6;
    }
  }

  // ---------------------------------------------------------------- seek
  /** Element ids at step i (pure: checkpoint + replay of recorded id ops). */
  idsAt(i: number): Map<number, string[]> {
    const c = Math.floor(i / this.K);
    const ids = new Map([...(this.idCheckpoints[c] ?? new Map<number, string[]>())].map(([k, v]) => [k, v.slice()]));
    for (let s = c * this.K; s <= i && s < this.steps.length; s++) for (const op of this.steps[s].ids) applyId(ids, op);
    return ids;
  }

  private lineOf(fid: number | undefined, line: number | undefined): string | undefined {
    if (fid === undefined || line === undefined || line < 1) return undefined;
    const text = this.stream.sources.get(fid)?.text;
    if (!text) return undefined;
    return text.split("\n")[line - 1];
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
  private finishedAnswer(state: State): { text: string; fid?: number; line?: number } {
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
      if (!fn || !label || label.startsWith("<")) continue;
      const loc = at.get(e.fr);
      hit = { text: `${fn.name} returns ${short(state, e.v, 24)}`, fr: e.fr, fid: loc?.f ?? fn.fid, line: loc?.l ?? fn.line };
    }
    // Where execution ended: the later of the last step already shown and the last located event.
    const shown = this.steps[this.steps.length - 1];
    const stepLater = shown && shown.line !== undefined && shown.fid !== undefined && (!end || shown.seq >= end.seq);
    const fid = stepLater ? shown.fid : end?.loc.f ?? hit.fid;
    const line = stepLater ? shown.line : end?.loc.l ?? hit.line;
    const endFr = end?.fr;
    if (hit.text && endFr !== undefined && hit.fr !== endFr) hit.text = `last call ${hit.text.replace(" returns ", " returned ")}`;
    return { text: hit.text, fid, line };
  }

  setPinned(ids: string[]): void {
    this.pinned = ids.filter((id) => this.panels.some((p) => p.id === id));
  }

  sceneAt(i: number): Scene {
    const k = Math.max(0, Math.min(this.steps.length - 1, i));
    const step = this.steps[k];
    const state = this.replay.seek(step.seq);
    const ids = this.idsAt(k);
    const hl = new Map(step.hl);
    for (const [cell, seq] of this.cellWritten) if (seq <= step.seq && !hl.has(cell)) hl.set(cell, "visited");
    const marks: Mark[] = [];
    const panels: PanelBox[] = [];
    const boxes = this.layoutBoxes(state, k);
    for (const p of this.panels) {
      const box = boxes.get(p.id);
      if (!box) continue;
      if (box.h <= 40) {
        const o = p.oids[0] !== undefined ? state.objects.get(p.oids[0]) : undefined;
        const n = o ? (p.kind === "map" ? o.entries.length : o.items.length) : 0;
        const title = p.caption ? `${p.title} · ${p.caption}` : p.title;
        marks.push({ id: `chip:${p.id}`, kind: "rect", panel: p.id, x: box.x, y: box.y, w: box.w, h: box.h, label: `${title} · ${n}`, role: "muted", fs: 13, anchor: "start" });
        panels.push({ id: p.id, kind: p.kind, title, ...box });
        continue;
      }
      const ctx: Ctx = { state, ids, hl, panel: p.id };
      let note: string | undefined;
      const oid = p.oids[0];
      const heapLive = p.kind !== "heap" || this.heapFrom.get(oid) === undefined || step.seq > (this.heapFrom.get(oid) ?? 0);
      const drawnKind = p.kind === "heap" && !heapLive ? "array" : p.kind;
      const drawnTitle = drawnKind === "array" && p.kind === "heap" ? "List" : (p.caption ? `${p.title} · ${p.caption}` : p.title);
      switch (p.kind) {
        case "array": marks.push(...(p.bars ? layoutBars(ctx, oid, box, this.maxAbs.get(oid) ?? 1) : layoutRow(ctx, oid, box))); break;
        case "queue": marks.push(...layoutRow(ctx, oid, box, { ends: ["front", "back"] })); break;
        case "stack": marks.push(...layoutStack(ctx, oid, box)); break;
        case "heap": {
          if (heapLive) { marks.push(...layoutHeap(ctx, oid, box, p.base ?? 0)); if (p.base === 1) note = "slot 0 unused"; }
          else marks.push(...layoutRow(ctx, oid, box));
          break;
        }
        case "matrix": marks.push(...layoutMatrix(ctx, oid, box)); break;
        case "linked_list": marks.push(...layoutList(ctx, p.oids, box, p.slots ?? [])); break;
        case "tree": marks.push(...layoutTree(ctx, p.oids, box, p.slots ?? [])); break;
        case "graph": {
          const roles = this.graphRoles(state, step);
          marks.push(...layoutGraph(ctx, oid, this.graph!, roles, box, this.visitOrder));
          break;
        }
        case "callstack": marks.push(...layoutCallStack(ctx, box)); break;
        case "calltree": if (this.tree) marks.push(...layoutCallTree(ctx, this.tree.nodes, this.tree.leaves, this.tree.depth, step.seq, box)); break;
        case "string": {
          const text = this.pickString(state) || this.stringAt[k] || "";
          marks.push(...layoutString(ctx, text, box, this.stringFocus(hl)));
          if (text.length > CAP_CELLS) note = `${text.length} characters, first ${CAP_CELLS} drawn`;
          break;
        }
        case "set": marks.push(...layoutSet(ctx, oid, box)); break;
        case "map": marks.push(...layoutMap(ctx, oid, box)); break;
      }
      const obj = oid !== undefined ? state.objects.get(oid) : undefined;
      const len = p.kind === "map" ? obj?.entries.length : obj?.items.length;
      if (p.kind !== "callstack" && p.kind !== "calltree" && p.kind !== "graph" && p.kind !== "string" && len !== undefined && len > CAP_CELLS && !p.bars) note = `${len} items, first ${CAP_CELLS} drawn`;
      panels.push({ id: p.id, kind: drawnKind, title: drawnTitle, ...box, note });
    }
    this.pointers(state, marks);
    this.cursorMarks(state, ids, marks);
    return { step: k, primitive: step.primitive, width: this.width, height: this.height, panels, marks };
  }

  /** Local variables (top frame) that point at drawn nodes: small labels under the node. */
  private pointers(state: State, marks: Mark[]) {
    const top = state.frames[state.frames.length - 1];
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
      names.sort().forEach((name, q) => marks.push({ id: `ptr:${name}`, kind: "text", panel: m.panel, x: m.x + m.w / 2, y: m.y + m.h + 16 + q * 14, w: 0, h: 0, label: `↑ ${name}`, role: "current", fs: 12, anchor: "middle" }));
    }
  }

  private graphRoles(state: State, step: EngineStep): Map<string, Role> {
    const roles = new Map<string, Role>();
    const g = this.graph!;
    const keys = new Set(g.keys);
    const markVisited = (o: { kind: string; items: Value[]; entries: [Value, Value][] }) => {
      if (o.kind === "set" || o.kind === "frozenset") for (const v of o.items) { const k = valueKey(v); if (keys.has(k)) roles.set(k, "visited"); }
      if (o.kind === "dict") for (const [k, v] of o.entries) if (keys.has(valueKey(k)) && truthy(v)) roles.set(valueKey(k), "visited");
      if (o.kind === "list") o.items.forEach((v, q) => { const k = valueKey({ t: "int", v: q } as Value); if (keys.has(k) && truthy(v)) roles.set(k, "visited"); });
    };
    // visit-op targets, plus any live set/dict that currently holds graph node keys
    // (a seen-set's adds may be recognised as insert, not visit)
    const considered = new Set<number>([...g.containers, ...state.objects.keys()]);
    for (const oid of considered) { const o = state.objects.get(oid); if (o && o.oid !== g.oid) markVisited(o); }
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
    for (const [oid, o] of state.objects) {
      if (o.kind !== "list" || oid === g.oid || frontierOids.has(oid)) continue;
      const seq = o.items.map((v) => this.graphKey(state, v)).filter((k): k is string => !!k && keys.has(k));
      if (seq.length >= 2 && seq.length === o.items.length && seq.length > best.length) best = seq;
    }
    const touch = new Set(g.edges.flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`]));
    const isPath = best.length > 1 && best.every((k, i) => i === 0 || touch.has(`${best[i - 1]}>${k}`));
    if (isPath) for (let i = 1; i < best.length; i++) if (!roles.has(`e:${best[i - 1]}>${best[i]}`)) roles.set(`e:${best[i - 1]}>${best[i]}`, "link");
    this.visitOrder = new Map(best.map((k, i) => [k, i + 1]));
    return roles;
  }
}

const truthy = (v: Value) => !(v.t === "none" || (v.t === "bool" && !(v as { v: boolean }).v) || ((v.t === "int" || v.t === "float") && Number((v as { v: unknown }).v) === 0));
const i0 = (t: OpTarget): number | undefined => (typeof t.path?.[0] === "number" ? (t.path[0] as number) : undefined);

function applyId(ids: Map<number, string[]>, op: IdOp) {
  const cur = ids.get(op.oid) ?? [];
  ids.set(op.oid, simulate(cur, [op]));
}
function simulate(cur: string[], ops: IdOp[]): string[] {
  let a = cur.slice();
  for (const op of ops) {
    if (op.k === "swap") { if (op.i < a.length && op.j < a.length) [a[op.i], a[op.j]] = [a[op.j], a[op.i]]; }
    else if (op.k === "ins") a.splice(Math.min(op.i, a.length), 0, op.id);
    else if (op.k === "del") { if (op.i >= 0 && op.i < a.length) a.splice(op.i, 1); }
    else a = a.slice(0, op.n);
  }
  return a;
}

