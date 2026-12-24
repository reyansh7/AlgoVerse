/**
 * Structure scene selection and narration (M4, used by the M5 engine):
 * which recognised structures (ADR-0016) get a panel, and the sentence for
 * each recognised op, read from REPLAYED state. Layout lives in engine/.
 */
import { display, entryAt, frameOf, running, type ObjState, type State } from "./replay";
import { entryText, nodeLabel } from "./engine/layout";
import type { IrEvent, Value } from "./types";
import { STR_CELL, type Recognition, type SemanticOpV1, type StructureKind, type OpTarget } from "./recognize";

export type PanelKind = "array" | "stack" | "queue" | "heap" | "matrix" | "linked_list" | "tree" | "string" | "set" | "map";
export interface OpRef {
  op: string; p: "inferred" | "annotated"; basis: "observed" | "reconstructed"; confidence: number;
  evidence: number[]; why: string; structure?: StructureKind;
  decision?: SemanticOpV1["decision"];
  targets?: OpTarget[];
}

const DRAWN: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix", "array", "string", "set", "map"]);
const SPECIAL: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix"]);
const PREFERRED: ReadonlySet<StructureKind> = new Set(["heap", "linked_list", "tree", "stack", "queue", "matrix", "string", "set", "map"]);

export const opRef = (o: SemanticOpV1): OpRef => ({ op: o.op, p: o.p, basis: o.basis, confidence: o.confidence, evidence: o.evidence, why: o.why, structure: o.structure, decision: o.decision, targets: o.targets });

/** Frame arguments that are strings: enough to draw a text panel without a recognised string oid. */
/** The one local variable that holds object `oid`, innermost call first; undefined when none does or several different names do. */
function holderName(s: State, oid: number): string | undefined {
  // The innermost few calls: a name from further out would be a different variable of a different call.
  // The two outermost are where a program's globals and captured lists live, however deep the call.
  const n = s.frames.length;
  const near = [...new Set([n - 1, n - 2, n - 3, 1, 0])].filter((i) => i >= 0 && i < n);
  for (const i of near) {
    const names = Object.entries(s.frames[i].locals).filter(([, v]) => v.t === "ref" && v.oid === oid).map(([n]) => n);
    if (names.length === 1) return names[0];
    if (names.length > 1) return undefined;
  }
  return undefined;
}

const localNames = (locals: Record<string, Value>, oid: number) => Object.entries(locals).filter(([, v]) => v.t === "ref" && v.oid === oid).map(([n]) => n);
/**
 * What the running code calls list `oid`: its one local in the current call, else a field of an object
 * that call holds (`self.tree`), else its one name in a caller. Two different names are no name.
 */
export function listName(s: State, oid: number): string | undefined {
  const top = running(s);
  if (top) {
    const own = localNames(top.locals, oid);
    if (own.length) return own.length === 1 ? own[0] : undefined;
    const fields: string[] = [];
    for (const [local, v] of Object.entries(top.locals)) {
      const owner = v.t === "ref" ? s.objects.get(v.oid) : undefined;
      if (owner?.kind !== "object") continue;
      for (const [k, held] of owner.entries) if (k.t === "str" && held.t === "ref" && held.oid === oid) fields.push(`${local}.${k.v}`);
    }
    if (fields.length) return fields.length === 1 ? fields[0] : undefined;
  }
  return holderName(s, oid);
}
/**
 * What to call list `oid` in a sentence: its one name, else the field of an object among the targets
 * that holds it. Two variables on one node give no single name, and `cur.ch` and `root.ch` are one list.
 */
function containerName(s: State, targets: OpTarget[], oid: number): string | undefined {
  const named = listName(s, oid);
  if (named) return named;
  for (const t of targets) {
    const key = t.path?.[0];
    const owner = s.objects.get(t.oid);
    if (owner?.kind !== "object" || !key || typeof key !== "object" || key.t !== "str") continue;
    const held = owner.entries.find(([k]) => k.t === "str" && k.v === key.v)?.[1];
    if (held?.t === "ref" && held.oid === oid) return `${ownerName(s, t.oid, owner)}.${key.v}`;
  }
  return undefined;
}
/** `self` for a plain object the current call holds under one name; a node keeps its value label. */
function ownerName(s: State, oid: number, owner: ObjState): string {
  const own = s.plain?.has(oid) ? localNames(running(s)?.locals ?? {}, oid) : [];
  return own.length === 1 ? own[0] : nodeLabel(s, owner);
}

/** The list slots a read touched, a row and the cell inside it as one: `grid[1][2] = 5`. */
function slotReads(s: State, targets: OpTarget[]): string[] {
  const slots = targets.filter((t) => {
    const kind = s.objects.get(t.oid)?.kind;
    return (kind === "list" || kind === "tuple") && t.path?.length === 1 && typeof t.path[0] === "number";
  });
  const out: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    const { oid } = slots[i];
    const path = [slots[i].path![0] as number];
    let value = s.objects.get(oid)?.items[path[0]];
    while (value?.t === "ref" && slots[i + 1]?.oid === value.oid) {
      const inner = slots[++i];
      path.push(inner.path![0] as number);
      value = s.objects.get(inner.oid)?.items[inner.path![0] as number];
    }
    const name = containerName(s, targets, oid);
    const said = `${name ? `${name}[${path.join("][")}]` : `slot ${path.join("][")}`} = ${short(s, value)}`;
    if (!out.includes(said)) out.push(said);
  }
  return out;
}

export function streamHasString(events: IrEvent[]): boolean {
  for (const e of events) {
    if (e.k !== "frame.enter") continue;
    for (const a of e.args ?? []) if (a.v && a.v.t === "str" && a.v.v.length >= 1) return true;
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
  const specialOids = new Set(special.flatMap((s) => (s.oids.length ? [...s.oids, ...(s.parts ?? [])] : [])));
  const actingOnSpecial = rec.ops.some((o) => o.op !== "read" && touches(o, specialOids));
  const acting = rec.ops.filter((o) => o.op !== "read" && o.targets.length > 0);
  const panels = choosePanels(rec);
  const legacy = panels.filter((p) => p.kind !== "string" && p.kind !== "set" && p.kind !== "map");
  const added = panels.filter((p) => p.kind === "string" || p.kind === "set" || p.kind === "map");
  // Legacy specialised panels keep the original coverage rule, and a newly drawn
  // map/set panel must not raise coverage enough to steal a generic object scene.
  if (actingOnSpecial) {
    const shownOids = new Set([...rec.structures.flatMap((s) => s.parts ?? []), ...legacy.flatMap((p) => p.oids)]);
    const covered = acting.filter((o) => touches(o, shownOids)).length;
    return acting.length > 0 && covered / acting.length >= 0.5;
  }
  // A tree or list that is only read (or only received as input) still has a shape to draw.
  // An active array or graph keeps the coverage rule above, so this does not steal a sort.
  if (!acting.length && legacy.some((p) => p.kind === "tree" || p.kind === "linked_list" || p.kind === "heap")) return true;
  // map / set / string as the programme's own structures (no heap/list/tree/...)
  if (!added.length) return false;
  if (!acting.length) return added.some((p) => p.kind === "string");
  const addedOids = new Set(added.flatMap((p) => (p.kind === "string" ? [] : p.oids)));
  const covered = acting.filter((o) => touches(o, addedOids)).length;
  return covered / acting.length >= 0.5;
}


const touches = (o: SemanticOpV1, oids: ReadonlySet<number>) => o.targets.some((t) => oids.has(t.oid));

interface Panel { kind: PanelKind; oids: number[]; ops: number }

/**
 * Structures the ops act on, special kinds first. A read counts: a lookup map
 * that is never written is still a structure. `budget` is a resource limit
 * from the caller. The default keeps every recognised structure.
 */
export function choosePanels(rec: Recognition, budget = Number.POSITIVE_INFINITY): Panel[] {
  const used = new Set<number>();
  const out: Panel[] = [];
  const ranked = rec.structures
    .filter((s) => DRAWN.has(s.kind))
    .map((s) => {
      const own = new Set(s.oids);
      let writes = 0, reads = 0;
      for (const o of rec.ops) if (touches(o, own)) o.op === "read" || o.op === "compare" ? reads++ : writes++;
      return { kind: s.kind as PanelKind, oids: s.oids, ops: writes, reads };
    })
    .filter((p) => p.ops > 0 || p.reads > 0 || ((p.kind === "tree" || p.kind === "linked_list") && p.oids.length >= 2))
    .sort((a, b) => (Number(PREFERRED.has(b.kind)) - Number(PREFERRED.has(a.kind))) || b.ops - a.ops || b.reads - a.reads || b.oids.length - a.oids.length);
  for (const p of ranked) {
    // an array that is also a heap/stack/queue is drawn once, as the richer kind
    const oids = p.oids.filter((o) => !used.has(o));
    if (!oids.length) continue;
    if (p.kind === "array" || p.kind === "stack" || p.kind === "queue" || p.kind === "heap" || p.kind === "matrix" || p.kind === "set" || p.kind === "map") {
      for (const oid of oids) {
        if (out.length >= budget) break;
        out.push({ kind: p.kind, oids: [oid], ops: p.ops });
        used.add(oid);
      }
    } else if (out.length < budget) {
      out.push({ kind: p.kind, oids, ops: p.ops });
      oids.forEach((o) => used.add(o));
    }
  }
  if (out.length < budget && rec.structures.some((s) => s.kind === "string")) {
    const reads = rec.ops.filter((o) => o.op === "read" || o.op === "compare" || o.op === "write").length;
    out.push({ kind: "string", oids: [], ops: Math.max(1, reads) });
  }
  return out;
}

// ------------------------------------------------------------------ helpers
function refOid(v: Value | undefined): number | undefined {
  return v && v.t === "ref" ? v.oid : undefined;
}
function short(state: State, v: Value | undefined, seen?: Set<number>): string {
  if (!v) return "?";
  if (v.t === "ref") {
    const o = state.objects.get(v.oid);
    if (!o) return "…";
    const visiting = seen ?? new Set<number>();
    // Four items a level, each the same list as the next, is a billion spellings at fifteen levels.
    if (visiting.size >= 5) return "…";
    if (visiting.has(v.oid)) return o.kind === "dict" || o.kind === "set" ? "{…}" : "[…]";
    visiting.add(v.oid);
    let text: string | undefined;
    if (o.kind === "tuple" && o.items.length <= 3) text = `(${o.items.map((x) => short(state, x, visiting)).join(", ")})`;
    else if (o.kind === "list" && o.items.length <= 4) text = `[${o.items.map((x) => short(state, x, visiting)).join(", ")}]`;
    else if (o.kind === "dict" && o.entries.length === 1) {
      const [k, val] = o.entries[0];
      text = `{${short(state, k, visiting)}: ${short(state, val, visiting)}}`;
    }
    visiting.delete(v.oid);
    if (text !== undefined && text.length <= 24) return text;
    if (o.kind === "object") return nodeLabel(state, o);
    return o.kind === "dict" || o.kind === "set" ? "{…}" : "[…]";
  }
  const s = display(v);
  return s.length > 10 ? s.slice(0, 9) + "…" : s;
}
/** A node's caption: its first scalar field, in attribute order. */
function vkey(v: Value): string {
  if (v.t === "ref") return `ref:${v.oid}`;
  if (v.t === "int" || v.t === "float") return `${v.t}:${"v" in v ? v.v : v.s}`;
  if (v.t === "str") return `str:${v.v}`;
  if (v.t === "bool") return `b:${v.v}`;
  if (v.t === "none") return "none";
  return `${v.t}`;
}

/** The one element a length change of 1 added or removed. Its index is where it sits in the longer list. */
function oneListChange(prev: Value[] | undefined, next: Value[] | undefined): { v: Value; at: number; grow: boolean } | undefined {
  if (!prev || !next) return undefined;
  const d = next.length - prev.length;
  if (d !== 1 && d !== -1) return undefined;
  const grow = d === 1;
  // Both states hold the values the events carried, so what did not move is the same object: a long list
  // is not spelled out again at every step to find its one new element.
  const long = grow ? next : prev, short_ = grow ? prev : next;
  let head = 0;
  while (head < short_.length && short_[head] === long[head]) head++;
  let tail = short_.length;
  while (tail > head && short_[tail - 1] === long[tail]) tail--;
  if (tail === head) return { v: long[head], at: head, grow };
  const left = new Map<string, number>();
  for (const v of (grow ? prev : next)) left.set(vkey(v), (left.get(vkey(v)) ?? 0) + 1);
  const scan = grow ? next : prev;
  let hit: { v: Value; at: number } | undefined;
  for (let i = 0; i < scan.length; i++) {
    const n = left.get(vkey(scan[i])) ?? 0;
    if (n > 0) { left.set(vkey(scan[i]), n - 1); continue; }
    if (hit) return undefined;
    hit = { v: scan[i], at: i };
  }
  return hit ? { ...hit, grow } : undefined;
}

function entryChange(prev: ObjState | undefined, next: ObjState | undefined, key: Value): ReturnType<typeof oneEntryChange> {
  if (!prev || !next) return undefined;
  const was = prev.entries[entryAt(prev, key)], now = next.entries[entryAt(next, key)];
  if (!was) return now ? { kind: "add", key: now[0], val: now[1] } : undefined;
  if (!now) return { kind: "del", key: was[0] };
  return vkey(was[1]) !== vkey(now[1]) ? { kind: "set", key: now[0], val: now[1] } : undefined;
}

function oneEntryChange(prev: [Value, Value][] | undefined, next: [Value, Value][] | undefined): { kind: "add" | "set" | "del"; key: Value; val?: Value } | undefined {
  if (!prev || !next) return undefined;
  const pm = new Map(prev.map(([k, v]) => [vkey(k), { k, v }]));
  const nm = new Map(next.map(([k, v]) => [vkey(k), { k, v }]));
  const added: string[] = [], removed: string[] = [], changed: string[] = [];
  for (const [k, nv] of nm) {
    const pv = pm.get(k);
    if (!pv) added.push(k);
    else if (vkey(pv.v) !== vkey(nv.v)) changed.push(k);
  }
  for (const k of pm.keys()) if (!nm.has(k)) removed.push(k);
  if (added.length === 1 && !removed.length && !changed.length) { const e = nm.get(added[0])!; return { kind: "add", key: e.k, val: e.v }; }
  if (changed.length === 1 && !added.length && !removed.length) { const e = nm.get(changed[0])!; return { kind: "set", key: e.k, val: e.v }; }
  if (removed.length === 1 && !added.length && !changed.length) return { kind: "del", key: pm.get(removed[0])!.k };
  return undefined;
}

/** Longest string in the topmost frame that has one. Character reads are recorded against that text. */
function drawnText(s: State): string {
  for (let i = s.frames.length - 1; i >= 0; i--) {
    let best = "";
    for (const v of Object.values(s.frames[i].locals)) if (v.t === "str" && !("trunc" in v && v.trunc) && v.v.length > best.length) best = v.v;
    if (best) return best;
  }
  return "";
}
function listItems(st: State, oid: number | undefined): Value[] | undefined {
  if (oid === undefined) return undefined;
  const o = st.objects.get(oid);
  return o && (o.kind === "list" || o.kind === "tuple" || o.kind === "set") ? o.items : undefined;
}

// ------------------------------------------------------------------ narration
const LABEL: Record<string, string> = {
  swap: "Swap", compare: "Compare", write: "Write", push: "Push", pop: "Pop", enqueue: "Enqueue", dequeue: "Dequeue",
  insert: "Insert", delete: "Delete", link: "Link", unlink: "Unlink", visit: "Visit", relax: "Relax", cell_update: "Fill cell",
};

export function describe(o: SemanticOpV1, s: State, before: State): { sentence: string; label: string } {
  if (o.why.startsWith("selection kept ") || o.why.startsWith("selection updated ")) {
    const kept = o.why.startsWith("selection kept ");
    return { label: kept ? "Keep" : "Update", sentence: o.why.slice(kept ? "selection kept ".length : "selection updated ".length) };
  }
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
      if (o.decision) {
        const { expression, operands, outcome, effect } = o.decision;
        const action = effect === "continue" ? "skip this iteration" : effect === "skip branch" ? "run the next statement" : effect;
        const subject = t0?.path?.length === 2 && !t1 ? `Cell [${idx}][${t0.path[1]}]` : `Compare ${expression}`;
        return { label, sentence: `${subject} · ${operands} — ${outcome}${action ? " → " + action : ""}` };
      }
      const m = /(?:agrees with|operands of) (.*?) evaluated on replayed state(?: · (.+?) · (match|differ))?$/.exec(o.why);
      if (!m) return { label, sentence: "Compare two values" };
      const expr = m[1].trim();
      if (m[2] && m[3]) return { label, sentence: `Compare ${expr}: ${m[2].trim()} — ${m[3] === "match" ? "true" : "false"}` };
      return { label, sentence: `Compare ${expr}` };
    }
    case "push": case "enqueue": case "insert": {
      const keyed = t0?.path?.[0];
      if (keyed && typeof keyed === "object" && obj?.kind === "dict") {
        const en = obj.entries[entryAt(obj, keyed as Value)];
        if (en) return { label: "Insert", sentence: `Insert ${short(s, en[0])} = ${entryText(s, en[1], 10)}` };
      }
      const n = obj?.items.length ?? 0;
      const changed = idx === undefined ? oneListChange(listItems(before, t0?.oid), listItems(s, t0?.oid)) : undefined;
      if ((obj?.kind === "set" || o.structure === "set") && (changed || (idx !== undefined && at(s, t0!.oid, idx)))) {
        const member = changed?.v ?? (idx !== undefined ? at(s, t0!.oid, idx) : undefined);
        return { label, sentence: `${label} ${member ? short(s, member) : "a value"}` };
      }
      const v = idx !== undefined ? at(s, t0!.oid, idx) : changed?.v ?? (obj?.kind === "list" ? obj.items[n - 1] : undefined);
      const shown = v ? short(s, v) : "a value";
      if (o.structure === "heap") {
        const which = o.why.includes("max-heap") ? "max-heap" : o.why.includes("min-heap") ? "min-heap" : "heap";
        return { label: "Insert", sentence: `Insert ${shown} into the ${which}` };
      }
      const name = Object.entries(frameOf(s, o.fr)?.locals ?? {}).find(([, value]) => refOid(value) === t0?.oid)?.[0];
      const pos = idx ?? changed?.at;
      if (name && pos !== undefined && o.op === "insert") return { label, sentence: `Insert ${shown} into ${name}[${pos}]` };
      const side = /\b(?:at|from) the (front|back) of a FIFO/.exec(o.why)?.[1];
      const where = o.op === "push" ? "onto the top" : o.op === "enqueue" ? (side ? `at the ${side}` : "") : idx !== undefined ? `at position ${idx}` : changed ? `at position ${changed.at}` : "";
      return { label, sentence: `${label} ${shown}${where ? " " + where : ""}` };
    }
    case "pop": case "dequeue": case "delete": {
      const prev = t0 ? before.objects.get(t0.oid) : undefined;
      const keyed = t0?.path?.[0];
      if (o.op === "delete" && keyed && typeof keyed === "object") {
        const owner = prev ?? obj;
        if (owner && (owner.kind === "dict" || owner.kind === "set" || owner.kind === "frozenset" || o.structure === "set")) {
          return { label: "Delete", sentence: `Delete ${short(before, keyed)}` };
        }
      }
      const changed = idx === undefined ? oneListChange(prev?.items, obj?.kind === "list" ? obj.items : undefined) : undefined;
      const side = /\bfrom the (front|back) of a FIFO/.exec(o.why)?.[1];
      const v = idx !== undefined ? prev?.items[idx] : changed?.v ?? (o.op === "pop" || side === "back" ? prev?.items[prev.items.length - 1] : side === "front" ? prev?.items[0] : undefined);
      const shown = v ? short(before, v) : "a value";
      if (o.structure === "heap") {
        const pulled = /^extracted (.+) from a (min-heap|max-heap|heap);/.exec(o.why);
        // The recogniser cannot print a compound value; the heap's head can be.
        const root = pulled && pulled[1] === "?" && prev?.items[0] ? short(before, prev.items[0]) : pulled?.[1];
        if (pulled) return { label: "Extract", sentence: `Extract ${root} from the ${pulled[2]}` };
        const which = o.why.includes("max-heap") ? "max-heap" : o.why.includes("min-heap") ? "min-heap" : "heap";
        const head = prev?.items[0];
        if (changed && head && vkey(changed.v) === vkey(head)) return { label: "Extract", sentence: `Extract ${short(before, changed.v)} from the ${which}` };
        return { label: "Remove", sentence: `Remove ${shown} from the ${which}` };
      }
      const where = o.op === "pop" ? " from the top" : o.op === "dequeue" && side ? ` from the ${side}` : "";
      return { label, sentence: `${label} ${shown}${where}` };
    }
    case "read": {
      if (t0?.oid === STR_CELL && typeof idx === "number") {
        const text = drawnText(s);
        const ch = idx >= 0 && idx < text.length ? text[idx] : undefined;
        return { label: "Read", sentence: ch !== undefined ? `Read character ${idx} '${ch}'` : `Read character ${idx}` };
      }
      const v = t0 && idx !== undefined ? at(s, t0.oid, idx) : undefined;
      if (v?.t === "ref" && t0?.path?.length === 1 && s.objects.get(v.oid)?.kind === "list")
        return { label: "Read row", sentence: `Read row ${idx} = ${short(s, v)}` };
      if (t0 && typeof t0.path?.[0] === "number" && typeof t0.path?.[1] === "number") {
        const row = s.objects.get(refOid(s.objects.get(t0.oid)?.items[t0.path[0]]) ?? -1);
        return { label: "Read", sentence: `Read cell [${t0.path[0]}][${t0.path[1]}] = ${short(s, row?.items[t0.path[1]])}` };
      }
      const field = t0?.path?.[0];
      if (t0 && field && typeof field === "object" && obj?.kind === "dict") {
        const en = obj.entries[entryAt(obj, field as Value)];
        return { label: "Read", sentence: en ? `Read ${short(s, en[0])} = ${short(s, en[1])}` : `Read ${short(s, field)}` };
      }
      if (t0 && field && typeof field === "object" && (field as Value).t === "str") {
        const name = (field as { t: "str"; v: string }).v;
        const owner = s.objects.get(t0.oid);
        const en = owner?.kind === "object" ? owner.entries.find((e) => e[0].t === "str" && e[0].v === name) : undefined;
        const who = owner?.kind === "object" ? ownerName(s, t0.oid, owner) : "object";
        // Reading a field to index into it reads the slot: that is what the line used.
        const slots = slotReads(s, o.targets);
        if (slots.length) return { label: "Read", sentence: `Read ${slots.slice(0, 3).join(" and ")}` };
        // A collection too big to write inline is named, not shown as a placeholder.
        const shown = en ? short(s, en[1]) : "";
        const value = en && shown !== "{…}" && shown !== "[…]" ? " = " + shown : "";
        return { label: "Read", sentence: `Read ${who}.${name}${value}` };
      }
      const held = t0 ? containerName(s, o.targets, t0.oid) : undefined;
      // A lookup whose key was not recorded still says which container it looked in.
      if (idx === undefined) return { label: "Read", sentence: held ? `Read from ${held}` : "Read a value" };
      return { label: "Read", sentence: `Read ${held ? `${held}[${idx}]` : `slot ${idx}`} = ${short(s, v)}` };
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
      if (o.why === "the list is arranged into a min-heap") return { label: "Build heap", sentence: "Arrange the list into a min-heap" };
      if (t0 && (o.why === "the dict contents are replaced" || o.why === "an existing key is overwritten" || o.why === "a new key is added")) {
        const prevEntries = before.objects.get(t0.oid)?.entries;
        // The write names its key, so only that entry is compared: a long dict is not walked at every step.
        const delta = typeof k0 === "object" ? entryChange(before.objects.get(t0.oid), s.objects.get(t0.oid), k0)
          : oneEntryChange(prevEntries, s.objects.get(t0.oid)?.entries);
        if (delta?.kind === "add" && delta.val) return { label: "Insert", sentence: `Insert ${short(s, delta.key)} = ${short(s, delta.val)}` };
        if (delta?.kind === "set" && delta.val) {
          const prior = before.objects.get(t0.oid);
          const old = prior && prevEntries?.[entryAt(prior, delta.key)]?.[1];
          const from = old ? ` from ${short(before, old)}` : "";
          return { label: "Set", sentence: `Set ${short(s, delta.key)}${from} to ${short(s, delta.val)}` };
        }
        if (delta?.kind === "del") return { label: "Delete", sentence: `Delete ${short(before, delta.key)}` };
      }
      const v = idx !== undefined ? at(s, t0!.oid, idx) : undefined;
      const verb = o.op === "relax" ? "Lower" : "Set";
      const field = t0?.path?.[0];
      const owner = t0 ? s.objects.get(t0.oid) : undefined;
      if (owner?.kind === "object" && field && typeof field === "object" && (field as Value).t === "str") {
        const name = (field as { t: "str"; v: string }).v;
        const en = owner.entries.find((e) => e[0].t === "str" && e[0].v === name);
        if (en) return { label, sentence: `${verb} ${ownerName(s, t0!.oid, owner)}.${name} to ${short(s, en[1])}` };
      }
      if (idx !== undefined) return { label, sentence: `${verb} ${t0 && listName(s, t0.oid) ? `${listName(s, t0.oid)}[${idx}]` : `slot ${idx}`} to ${short(s, v)}` };
      // A whole-list write (a C++ vector reported as one replace) that changed exactly one slot is that slot's write.
      const was = t0 ? before.objects.get(t0.oid)?.items : undefined, now = t0 ? s.objects.get(t0.oid)?.items : undefined;
      if (t0 && was && now && was.length === now.length) {
        const changed = now.flatMap((x, i) => (JSON.stringify(x) === JSON.stringify(was[i]) ? [] : [i]));
        if (changed.length === 1) {
          const who = listName(s, t0.oid);
          return { label, sentence: `${verb} ${who ? `${who}[${changed[0]}]` : `slot ${changed[0]}`} to ${short(s, now[changed[0]])}` };
        }
      }
      // Several cells at once (a sort, a move, a whole-row store): say which list, at least.
      const who = t0 ? listName(s, t0.oid) : undefined;
      if (!who) return { label, sentence: `${verb} a value` };
      return { label, sentence: now && !now.length ? `Empty ${who}` : `${verb} the items of ${who}` };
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
      // The field, so that `prev` is not read as `next`.
      const key = t0?.path?.[0];
      const field = key && typeof key === "object" && (key as Value).t === "str" ? `.${(key as { v: string }).v}` : "";
      return { label, sentence: o.op === "link" ? `Link node ${an}${field} → node ${bn}` : `Unlink node ${an}${field} from node ${bn}` };
    }
    default:
      return { label, sentence: label };
  }
}
