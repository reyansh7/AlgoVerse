/**
 * What a step changed, read from replayed frames. Names are captions of
 * recorded bindings. Nothing here is inferred from an algorithm's name.
 */
import type { FrameState, State } from "../replay";
import type { Value } from "../types";
import { refOid, short } from "./layout";

export interface StepChange {
  name: string;
  prev: string;
  next: string;
}

export interface StepRead {
  name: string;
  value: string;
}

export interface StepNote {
  fn?: string;
  expr?: string;
  changes: StepChange[];
  reads: StepRead[];
  /** Return already recorded by this step. Empty before that return. */
  result?: string;
  /** Negation whose operand and result are both in the recorded step. */
  eval?: string;
}

export interface LiveBind {
  text: string;
  oid?: number;
  len?: number;
}

const MAX = 6;

function frame(state: State): FrameState | undefined {
  for (let i = state.frames.length - 1; i >= 0; i--) {
    const f = state.frames[i];
    const label = f.name;
    if (label && !label.startsWith("<") && !f.implicit) return f;
  }
  return state.frames[state.frames.length - 1];
}

function lengthOf(state: State, v: Value): number | undefined {
  const oid = refOid(v);
  if (oid === undefined) return undefined;
  const o = state.objects.get(oid);
  if (!o) return undefined;
  if (o.kind === "list" || o.kind === "tuple" || o.kind === "set" || o.kind === "deque") return o.items.length;
  if (o.kind === "dict") return o.entries.length;
  return undefined;
}

function shown(state: State, v: Value): string {
  const n = lengthOf(state, v);
  if (n !== undefined) return String(n);
  return short(state, v, 18);
}

/** Bindings of the active frame, keyed by local name. */
export function snapLive(state: State): Map<string, LiveBind> {
  const out = new Map<string, LiveBind>();
  const f = frame(state);
  if (!f) return out;
  for (const [bound, v] of Object.entries(f.locals)) {
    if (bound === "self") continue;
    out.set(bound, { text: shown(state, v), oid: refOid(v), len: lengthOf(state, v) });
  }
  return out;
}

/** Changes since the previous step. A name written twice keeps the value just before the latest write.
 * A name leaving scope when its frame returns is not a change; the return value is recorded separately. */
export function absorb(live: Map<string, LiveBind>, pending: Map<string, StepChange>, now: Map<string, LiveBind>): void {
  for (const [name, b] of now) {
    const old = live.get(name);
    if (old && old.text === b.text) continue;
    if (b.text.startsWith("<")) continue;
    // A container is shown as its size, and the label has to say so.
    const label = b.len !== undefined ? `len(${name})` : name;
    pending.set(label, { name: label, prev: old?.text ?? "—", next: b.text });
  }
  live.clear();
  for (const [name, b] of now) live.set(name, b);
}

function mentioned(expr: string): string[] {
  const reserved = new Set(["and", "or", "not", "in", "is", "if", "else", "return", "for", "while", "True", "False", "None", "len"]);
  const names: string[] = [];
  for (const m of expr.matchAll(/\b[A-Za-z_]\w*/g)) if (!reserved.has(m[0]) && !names.includes(m[0])) names.push(m[0]);
  return names;
}

function negation(expr: string, changes: StepChange[], sentence: string): string | undefined {
  const m = expr.match(/^\s*([A-Za-z_]\w*)\s*=\s*-\s*\S/);
  if (!m) return undefined;
  const wrote = changes.find((c) => c.name === m[1]);
  if (!wrote) return undefined;
  const next = Number(wrote.next);
  if (!Number.isFinite(next)) return undefined;
  const want = -next;
  const nums = [...sentence.matchAll(/-?\d+(?:\.\d+)?/g)].map((x) => Number(x[0]));
  if (!nums.some((n) => n === want)) return undefined;
  return `-(${want}) = ${wrote.next}`;
}

export function finishNote(pending: Map<string, StepChange>, after: State, expr: string | undefined, sentence: string, result: string | undefined, standing: StepRead[] = []): StepNote | undefined {
  const changes = [...pending.values()].slice(0, MAX);
  pending.clear();
  const f = frame(after);
  const reads: StepRead[] = [];
  const text = expr?.trim();
  const changed = new Set(changes.map((c) => c.name.replace(/^len\((.*)\)$/, "$1")));
  if (text && f) {
    for (const name of mentioned(text)) {
      if (changed.has(name) || reads.length >= 4) continue;
      const v = f.locals[name];
      if (!v) continue;
      reads.push({ name: lengthOf(after, v) === undefined ? name : `len(${name})`, value: shown(after, v) });
    }
  }
  for (const { name: shownAs, value } of standing) if (!changed.has(shownAs) && reads.every((x) => x.name !== shownAs)) reads.push({ name: shownAs, value });
  const title = f?.name;
  const note: StepNote = {
    fn: title && !title.startsWith("<") ? title : undefined,
    expr: text && text.length < 160 ? text : undefined,
    changes,
    reads,
    result: result || undefined,
    eval: text ? negation(text, changes, sentence) : undefined,
  };
  if (!note.changes.length && !note.reads.length && !note.result && !note.eval && !note.expr) return undefined;
  return note;
}
