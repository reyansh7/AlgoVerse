/**
 * Structure scene selection and narration (M4, used by the M5 engine):
 * which recognised structures (ADR-0016) get a panel, and the sentence for
 * each recognised op, read from REPLAYED state. Layout lives in engine/.
 */
import { display, type ObjState, type State } from "./replay";
import type { IrEvent, Value } from "./types";
import type { Recognition, SemanticOpV1, StructureKind, OpTarget } from "./recognize";

export type PanelKind = "array" | "stack" | "queue" | "heap" | "matrix" | "linked_list" | "tree" | "string" | "set" | "map";
export interface OpRef {
  op: string; p: "inferred" | "annotated"; basis: "observed" | "reconstructed"; confidence: number;
  evidence: number[]; why: string; structure?: StructureKind;
}

const DRAWN: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix", "array", "string", "set", "map"]);
const SPECIAL: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix"]);
const PREFERRED: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix", "string", "set", "map"]);

export const opRef = (o: SemanticOpV1): OpRef => ({ op: o.op, p: o.p, basis: o.basis, confidence: o.confidence, evidence: o.evidence, why: o.why, structure: o.structure });

/** Frame arguments that are strings: enough to draw a text panel without a recognised string oid. */
export function streamHasString(events: IrEvent[]): boolean {
  for (const e of events) {
    if (e.k !== "frame.enter") continue;
    for (const a of e.args ?? []) if (a.v && a.v.t === "str" && a.v.v.length >= 2) return true;
  }
  return false;
}

/**
 * True when the recognition has a structure the array/graph scenes cannot
 * show AND the drawable panels carry at least half of the recognised
 * non-read ops. Otherwise most of the program's activity would be off stage,
 * and the generic view (every object) is the more truthful picture.
 */
export function wantsStructureScene(rec: Recognition): boolean {
  const special = rec.structures.filter((s) => SPECIAL.has(s.kind));
  const actingOnSpecial = rec.ops.some((o) => o.op !== "read" && special.some((s) => s.oids.length && touches(o, s.oids)));
  const acting = rec.ops.filter((o) => o.op !== "read" && o.targets.length > 0);
  const panels = choosePanels(rec);
  const legacy = panels.filter((p) => p.kind !== "string" && p.kind !== "set" && p.kind !== "map");
  const added = panels.filter((p) => p.kind === "string" || p.kind === "set" || p.kind === "map");
  // Legacy specialised panels keep the original coverage rule, and a newly drawn
  // map/set panel must not raise coverage enough to steal a generic object scene.
  if (actingOnSpecial) {
    const covered = acting.filter((o) => legacy.some((p) => touches(o, p.oids))).length;
    return acting.length > 0 && covered / acting.length >= 0.5;
  }
  // A tree or list that is only read (or only received as input) still has a shape to draw.
  // An active array or graph keeps the coverage rule above, so this does not steal a sort.
  if (!acting.length && legacy.some((p) => p.kind === "tree" || p.kind === "linked_list" || p.kind === "heap")) return true;
  // map / set / string as the programme's own structures (no heap/list/tree/...)
  if (!added.length) return false;
  if (!acting.length) return added.some((p) => p.kind === "string");
  const covered = acting.filter((o) => added.some((p) => p.kind !== "string" && touches(o, p.oids))).length;
  return covered / acting.length >= 0.5;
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
    .filter((p) => p.ops > 0 || ((p.kind === "tree" || p.kind === "linked_list") && p.oids.length >= 2))
    .sort((a, b) => (Number(PREFERRED.has(b.kind)) - Number(PREFERRED.has(a.kind))) || b.ops - a.ops || b.oids.length - a.oids.length);
  for (const p of ranked) {
    // an array that is also a heap/stack/queue is drawn once, as the richer kind
    const oids = p.oids.filter((o) => !used.has(o));
    if (!oids.length) continue;
    if (p.kind === "array" || p.kind === "stack" || p.kind === "queue" || p.kind === "heap" || p.kind === "matrix" || p.kind === "set" || p.kind === "map") {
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
  if (out.length < 3 && rec.structures.some((s) => s.kind === "string")) {
    const reads = rec.ops.filter((o) => o.op === "read" || o.op === "compare" || o.op === "write").length;
    out.push({ kind: "string", oids: [], ops: Math.max(1, reads) });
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
// ------------------------------------------------------------------ narration
const LABEL: Record<string, string> = {
  swap: "Swap", compare: "Compare", write: "Write", push: "Push", pop: "Pop", enqueue: "Enqueue", dequeue: "Dequeue",
  insert: "Insert", delete: "Delete", link: "Link", unlink: "Unlink", visit: "Visit", relax: "Relax", cell_update: "Fill cell",
};

export function describe(o: SemanticOpV1, s: State, before: State): { sentence: string; label: string } {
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
    case "read": {
      const v = t0 && idx !== undefined ? at(s, t0.oid, idx) : undefined;
      if (t0 && typeof t0.path?.[0] === "number" && typeof t0.path?.[1] === "number") {
        const row = s.objects.get(refOid(s.objects.get(t0.oid)?.items[t0.path[0]]) ?? -1);
        return { label: "Read", sentence: `Read cell [${t0.path[0]}][${t0.path[1]}] = ${short(s, row?.items[t0.path[1]])}` };
      }
      const field = t0?.path?.[0];
      if (t0 && field && typeof field === "object" && (field as Value).t === "str") {
        const name = (field as { t: "str"; v: string }).v;
        const owner = s.objects.get(t0.oid);
        const en = owner?.kind === "object" ? owner.entries.find((e) => e[0].t === "str" && e[0].v === name) : undefined;
        const who = owner?.kind === "object" ? nodeLabel(s, owner) : "object";
        return { label: "Read", sentence: `Read ${who}.${name}${en ? " = " + short(s, en[1]) : ""}` };
      }
      return { label: "Read", sentence: idx !== undefined ? `Read slot ${idx} = ${short(s, v)}` : "Read a value" };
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
    case "visit": {
      const k = t0?.path?.[0];
      const name = k && typeof k === "object" ? short(s, k as Value) : undefined;
      return { label, sentence: name ? `Visit ${name}` : "Visit a node" };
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
