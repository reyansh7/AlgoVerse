/**
 * Replay a legacy v0.x TraceDocument inside Studio (M6).
 *
 * The document is validated and reduced with the existing v0 reducer. Frames
 * become an Analysis the current stages already know how to draw (array,
 * graph, or generic). Steps are stamped `p: "reconstructed"`: they come from
 * a saved document, not live IR v1 events. Semantic recognition (C5) is not
 * run and no IR v1 events are invented. The inspector shows frame variables
 * converted into the same Value / object shapes the IR inspector uses.
 */
import { parseTrace } from "../serializer";
import { reduceTrace } from "../reduce";
import type { Frame, TraceDocument, TraceGraphEdge } from "../schema";
import type { Value } from "./types";
import { newLocals, type FrameState, type ObjState } from "./replay";
import type {
  Analysis,
  ArrayDelta,
  ArrayMeta,
  ArrayStep,
  GraphMeta,
  GraphStep,
  GenericStep,
  Step,
  Tone,
} from "./semantics";

export interface LegacyState {
  seq: number;
  frames: FrameState[];
  objects: [number, ObjState][];
  evidence: [];
}

export interface LegacyLoad {
  analysis: Analysis;
  sources: { fid: number; path: string; text?: string }[];
  states: LegacyState[];
  problems: string[];
  version: string;
}

const TONE_OF: Record<string, Tone> = {
  compare: "compare",
  cmp: "compare",
  swap: "swap",
  assign: "write",
  write: "write",
  set: "write",
  update: "write",
  call: "start",
  enter: "start",
  return: "done",
  done: "done",
  end: "done",
  visit: "visit",
  error: "error",
  exception: "error",
  fail: "error",
};

const TONE_SENTENCE: Record<Tone, string> = {
  start: "Start",
  compare: "Compare",
  swap: "Swap",
  write: "Write",
  structure: "Update structure",
  visit: "Visit",
  discover: "Discover",
  look: "Look",
  path: "Path",
  done: "Done",
  note: "Note",
  error: "Error",
  gap: "Gap",
};

export function loadLegacyV0(json: string): LegacyLoad {
  const doc = parseTrace(json);
  const frames = reduceTrace(doc);
  if (!frames.length) {
    throw new Error("legacy v0.x document reduced to zero frames");
  }
  const problems = [
    `Legacy v0.${doc.version.slice(2)} document: Studio is replaying reduced frames from the saved file, not IR v1 events. Semantic recognition is not applied.`,
  ];
  const sources = sourcesOf(doc);
  const array = arrayScene(frames, doc);
  const graph = array ? null : graphScene(frames);
  const steps: Step[] = array?.steps ?? graph?.steps ?? genericSteps(frames);
  const last = frames[frames.length - 1];
  // The recorder writes this when it failed part way (instrument/session.py).
  const incomplete = typeof doc.metadata.incomplete === "string" ? doc.metadata.incomplete : null;
  if (incomplete) problems.push(`This recording is incomplete: ${incomplete}`);
  const failed = (last.execution?.status && last.execution.status !== "success") || !!last.execution?.error || last.operation === "error";
  const analysis: Analysis = {
    scene: array ? "array" : graph ? "graph" : "generic",
    steps,
    array: array?.meta,
    graph: graph?.meta,
    entry: {
      name: doc.algorithm,
      fid: sources[0]?.fid,
      line: firstLine(frames, sources[0]?.text),
    },
    complete: !incomplete,
    outcome: failed ? "exception" : "return",
    events: doc.events.length,
    gaps: incomplete ? 1 : 0,
    problems,
    legacy: { version: doc.version },
  };
  const states = frames.map((f, i) => stateOf(f, i, steps[i]?.seq ?? i + 1));
  return { analysis, sources, states, problems, version: doc.version };
}

function sourcesOf(doc: TraceDocument): { fid: number; path: string; text?: string }[] {
  const path = doc.source?.path || "trace";
  const text = doc.source?.code;
  return [{ fid: 1, path, text }];
}

function firstLine(frames: Frame[], text?: string): number | undefined {
  if (text) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const def = lines.findIndex((l) => /^\s*(async\s+)?def\s|^\s*(export\s+)?(async\s+)?function\s|^\s*(pub\s+)?fn\s/.test(l));
    if (def >= 0) return def + 1;
  }
  return frames[0]?.line || 1;
}

function toneOf(frame: Frame): Tone {
  if (frame.execution?.error) return "error";
  const op = (frame.operation || "").toLowerCase();
  if (TONE_OF[op]) return TONE_OF[op];
  if (op.includes("swap")) return "swap";
  if (op.includes("compar")) return "compare";
  if (op.includes("error") || op.includes("exception")) return "error";
  return "note";
}

function sentenceOf(frame: Frame, tone: Tone): string {
  const d = (frame.description || "").trim();
  if (d) return d;
  if (frame.execution?.error?.message) return frame.execution.error.message;
  return TONE_SENTENCE[tone] ?? "Step";
}

function numericArray(values: unknown): number[] | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  const out: number[] = [];
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
    else return null;
  }
  return out;
}

function arrayDelta(prev: number[] | undefined, cur: number[]): ArrayDelta | undefined {
  if (!prev) return undefined;
  if (prev.length === cur.length) {
    const changed: number[] = [];
    for (let i = 0; i < cur.length; i++) if (prev[i] !== cur[i]) changed.push(i);
    if (!changed.length) return undefined;
    if (
      changed.length === 2 &&
      prev[changed[0]] === cur[changed[1]] &&
      prev[changed[1]] === cur[changed[0]]
    ) {
      return { type: "swap", i: changed[0], j: changed[1] };
    }
    if (changed.length === 1) {
      return { type: "set", index: changed[0], value: cur[changed[0]], label: String(cur[changed[0]]) };
    }
    return { type: "replace", values: cur.slice(), labels: cur.map(String) };
  }
  if (cur.length === prev.length + 1) {
    let i = 0;
    while (i < prev.length && prev[i] === cur[i]) i++;
    return { type: "insert", index: i, value: cur[i], label: String(cur[i]) };
  }
  if (cur.length === prev.length - 1) {
    let i = 0;
    while (i < cur.length && prev[i] === cur[i]) i++;
    return { type: "remove", index: i };
  }
  return { type: "replace", values: cur.slice(), labels: cur.map(String) };
}

function arrayScene(frames: Frame[], doc: TraceDocument): { meta: ArrayMeta; steps: ArrayStep[] } | null {
  const initial =
    numericArray(doc.metadata?.initial?.array) ??
    numericArray(frames.map((f) => f.structures.array).find((a) => Array.isArray(a) && a.length));
  if (!initial) return null;
  let prev: number[] | undefined;
  const steps: ArrayStep[] = frames.map((f, i) => {
    const cur = numericArray(f.structures.array) ?? prev ?? initial;
    const tone = i === 0 ? "start" : i === frames.length - 1 && toneOf(f) === "note" ? "done" : toneOf(f);
    const delta = arrayDelta(prev, cur);
    const active = (f.highlights.indices ?? []).filter((n) => n >= 0 && n < cur.length);
    const step: ArrayStep = {
      i,
      scene: "array",
      tone,
      p: "reconstructed",
      confidence: 1,
      evidence: [],
      seq: i + 1,
      fid: 1,
      line: f.line || undefined,
      sentence: i === 0 && !f.description ? "Start" : sentenceOf(f, tone),
      delta,
      active: active.length ? active : delta?.type === "swap" ? [delta.i, delta.j] : delta?.type === "set" || delta?.type === "insert" ? [delta.index] : [],
      arc: delta?.type === "swap" ? [delta.i, delta.j] : undefined,
    };
    prev = cur;
    return step;
  });
  const last = prev ?? initial;
  const sortedAtEnd = last.length > 1 && last.every((v, i) => i === 0 || last[i - 1] <= v);
  return {
    meta: {
      oid: 0,
      initial: initial.slice(),
      labels: initial.map(String),
      settledFrom: null,
      sortedAtEnd,
      name: "array",
    },
    steps,
  };
}

function graphScene(frames: Frame[]): { meta: GraphMeta; steps: GraphStep[] } | null {
  const g = frames.map((f) => f.structures.graph).find((x) => x && Array.isArray(x.nodes) && x.nodes.length);
  if (!g) return null;
  const nodes = g.nodes.map((n) => ({ key: n.id, label: String(n.value ?? n.id) }));
  const edges: [string, string][] = (g.edges ?? []).map((e) => [e.from, e.to]);
  const byId = new Map<string, TraceGraphEdge>((g.edges ?? []).map((e) => [e.id, e]));
  const meta: GraphMeta = {
    oid: 0,
    nodes,
    edges,
    directed: !!g.directed,
    name: "graph",
  };
  const steps: GraphStep[] = frames.map((f, i) => {
    const tone = i === 0 ? "start" : i === frames.length - 1 && toneOf(f) === "note" ? "done" : toneOf(f);
    const cur = f.highlights.nodes?.[0] ?? null;
    const edgeId = f.highlights.edges?.[0];
    const focusEdge = edgeId && byId.get(edgeId) ? ([byId.get(edgeId)!.from, byId.get(edgeId)!.to] as [string, string]) : undefined;
    const step: GraphStep = {
      i,
      scene: "graph",
      tone,
      p: "reconstructed",
      confidence: 1,
      evidence: [],
      seq: i + 1,
      fid: 1,
      line: f.line || undefined,
      sentence: sentenceOf(f, tone),
      frontier: [],
      visited: [],
      current: cur,
      tree: [],
      trail: [],
      focus: cur ?? undefined,
      focusEdge,
    };
    return step;
  });
  return { meta, steps };
}

function genericSteps(frames: Frame[]): GenericStep[] {
  return frames.map((f, i) => {
    const tone = i === 0 ? "start" : i === frames.length - 1 && toneOf(f) === "note" ? "done" : toneOf(f);
    const step: GenericStep = {
      i,
      scene: "generic",
      tone,
      p: "reconstructed",
      confidence: 1,
      evidence: [],
      seq: i + 1,
      fid: 1,
      line: f.line || undefined,
      sentence: sentenceOf(f, tone),
      label: f.operation || undefined,
    };
    return step;
  });
}

function encode(x: unknown, objects: Map<number, ObjState>, next: { n: number }): Value {
  if (x === null || x === undefined) return { t: "none" };
  if (typeof x === "boolean") return { t: "bool", v: x };
  if (typeof x === "number") {
    if (!Number.isFinite(x)) return { t: "float", s: Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf" };
    if (Number.isInteger(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER) return { t: "int", v: x };
    return { t: "float", v: x };
  }
  if (typeof x === "string") {
    return x.length > 200 ? { t: "str", v: x.slice(0, 200), len: x.length, trunc: true } : { t: "str", v: x };
  }
  if (Array.isArray(x)) {
    const oid = next.n++;
    const items = x.slice(0, 64).map((v) => encode(v, objects, next));
    objects.set(oid, {
      oid,
      type: { name: "list", kind: "list" },
      kind: "list",
      items,
      entries: [],
      trunc: x.length > 64,
    });
    return { t: "ref", oid };
  }
  if (typeof x === "object") {
    const oid = next.n++;
    const entries = Object.entries(x as Record<string, unknown>)
      .slice(0, 64)
      .map(([k, v]) => [{ t: "str", v: k } as Value, encode(v, objects, next)] as [Value, Value]);
    objects.set(oid, {
      oid,
      type: { name: "dict", kind: "dict" },
      kind: "dict",
      items: [],
      entries,
      trunc: Object.keys(x as object).length > 64,
    });
    return { t: "ref", oid };
  }
  return { t: "opaque", type: typeof x };
}

function stateOf(frame: Frame, _index: number, seq: number): LegacyState {
  const objects = new Map<number, ObjState>();
  const next = { n: 1 };
  const locals = newLocals();
  for (const [k, v] of Object.entries(frame.variables ?? {})) locals[k] = encode(v, objects, next);
  // Surface the primary structure when variables did not already name it.
  if (frame.structures.array && locals.array === undefined && locals.nums === undefined) {
    locals.array = encode(frame.structures.array, objects, next);
  }
  if (frame.structures.map && locals.map === undefined) locals.map = encode(frame.structures.map, objects, next);
  const frames: FrameState[] = [
    {
      fr: 1,
      name: frame.callStack?.[0] || frame.algorithm || "frame",
      line: frame.line || undefined,
      locals,
    },
  ];
  // Deeper call-stack names, if the reducer recorded them, as ancestor frames
  // with no locals (the v0 document does not give per-frame bindings).
  if (frame.callStack && frame.callStack.length > 1) {
    const named = frame.callStack.slice();
    frames.length = 0;
    named.forEach((name, i) => {
      frames.push({
        fr: i + 1,
        name,
        parent: i === 0 ? undefined : i,
        line: i === named.length - 1 ? frame.line || undefined : undefined,
        locals: i === named.length - 1 ? locals : {},
      });
    });
  }
  return { seq, frames, objects: [...objects.entries()], evidence: [] };
}

// silence unused in some build settings
