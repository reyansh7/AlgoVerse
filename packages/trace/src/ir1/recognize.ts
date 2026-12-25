/**
 * Semantic recognizer v1 (M4, contract C5): IR v1 events -> structure labels
 * and semantic operations, from evidence only.
 *
 * Pure function of the event stream (ADR-0005). It routes ONLY on observed
 * shapes: object kinds and snapshots, mutation positions and values, frame
 * nesting, branch outcomes, and the source text of lines that actually ran
 * (to evaluate a comparison against replayed state, or to see that a
 * subscript was loaded). It never routes on function, type, file, module or
 * variable NAMES; identifiers in source are only resolved to their replayed
 * values, never compared against words. `scripts/check-no-algorithm-branching.mjs`
 * scans this file.
 *
 * Provenance (ADR-0003 / ADR-0016): an op label is always an interpretation,
 * so every op and structure has `p: "inferred"`. `basis` is the weakest
 * provenance of the producer events it rests on (observed > reconstructed),
 * downgraded to "reconstructed" when a value was read from replayed state. No
 * op is ever stamped "observed".
 */
import { Program, edgeUse, type EdgeUse, rowsAreNeighbours, rowsAreOnlyBuilt, rowsArePicked, rowsAreWalked } from "./graph-evidence";
import { emitsBranches, looksPython, publishesWholeVectors, readsAsPython } from "./language";
import { analysisLines, type IrStream } from "./stream";
import { loopHeader } from "./engine/loops";
import { IndexTreeEvidence, type IndexTree } from "./index-tree";
import { apply, emptyState, entryAt, frameOf, numeric, running, valueKey, type ObjState, type State } from "./replay";
import type { IrEvent, SemanticOp, SemanticOpKind, SemanticStructureKind, Value } from "./types";
import { checkEvents } from "./validate";
import { SourceUse } from "./source-use";
import { Followed, pair } from "./followed";

export const STRUCTURE_KINDS = ["array", "string", "matrix", "map", "set", "linked_list", "stack", "queue", "tree", "heap", "graph", "call_tree"] as const;
export const OP_KINDS = ["swap", "compare", "read", "write", "push", "pop", "enqueue", "dequeue", "insert", "delete", "link", "unlink", "visit", "relax", "cell_update"] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];
export type OpKind = (typeof OP_KINDS)[number];
export type Basis = "observed" | "reconstructed";

export interface OpTarget { oid: number; path?: (number | Value)[] }

/** The predicate is replayed. Only an explicit branch event confirms its result. */
export interface Decision {
  expression: string;
  operands: string;
  outcome: boolean;
  confirmed: boolean;
  effect?: "continue" | "enter loop" | "exit loop" | "check next condition" | "skip branch";
}

/** A character of the string drawn on the text panel. Strings are values, not heap objects. */
export const STR_CELL = -1;

/** C5 SemanticOp v1 (frozen, additive only; see docs/architecture/adr/0016-semantic-op-c5.md). */
export interface SemanticOpV1 extends SemanticOp {
  op: OpKind | `x-${string}`;
  p: "inferred" | "annotated";
  basis: Basis;
  confidence: number;
  evidence: number[];
  targets: OpTarget[];
  seq: number;
  fr?: number;
  fid?: number;
  line?: number;
  structure?: StructureKind;
  decision?: Decision;
  why: string;
}

export interface StructureLabel {
  kind: StructureKind;
  oids: number[];
  p: "inferred";
  basis: Basis;
  confidence: number;
  evidence: number[];
  why: string;
  /** containers that hold the structure's own links: a write to one is a write to the structure */
  parts?: number[];
}

export interface Recognition {
  structures: StructureLabel[];
  ops: SemanticOpV1[];
  /** lists the run used as trees, parent and children named by position */
  indexTrees?: IndexTree[];
  /** what was left out of this reading because the recording asks for more work than analysis does */
  limits?: string[];
}

// A recording can be handed to anyone, and a few bytes of source can ask for millions of reads. These are
// far past what a program's own lines do, and whatever is cut is said in `Recognition.limits`.
/** Element reads or compared elements kept for one executed line. */
const MAX_LINE_TARGETS = 64;
/** Subscripts looked at on one line when they cannot be evaluated as a whole. */
const MAX_LINE_SUBSCRIPTS = 64;
/** Reads and compared elements kept for a whole recording. */
const MAX_RUN_TARGETS = 1_500_000;
/** Characters of source re-read, over all executed lines of a recording. */
const MAX_RUN_SOURCE = 100_000_000;
/** Container items walked while asking whether containers are a graph or a tree. */
const MAX_RUN_ITEMS = 2_000_000;

const targetId = (t: OpTarget) => `${t.oid}:${(t.path ?? []).map(keyId).join(",")}`;

// ---------------------------------------------------------------- facts
interface Mut { seq: number; p: string; oid: number; op: string; key?: number | Value; key2?: number | Value; v?: Value; old?: Value; lenBefore: number; lenAfter?: number; existed: boolean; atFront?: boolean }
interface Batch { seq: number; fr?: number; fid?: number; line?: number; muts: Mut[] }
interface CompareFact { seq: number; fr?: number; fid?: number; line?: number; targets: OpTarget[]; text: string; partial?: boolean; values?: string; hit?: boolean; confirmed?: boolean; effect?: Decision["effect"]; lineSeq?: number; narration?: string }
interface ReadFact { seq: number; fr?: number; fid?: number; line?: number; targets: OpTarget[]; conditional: boolean; narration?: string }
interface HeapCheck { minOk: boolean; maxOk: boolean; min1: boolean; max1: boolean; sorted: boolean; len: number }

const REL_SRC = ["===", "!==", "<=", ">=", "==", "!=", "<", ">"] as const;
type Rel = "==" | "!=" | "<=" | ">=" | "<" | ">";
const canonRel = (op: string): Rel => (op === "===" ? "==" : op === "!==" ? "!=" : op as Rel);

function rank(p: string): number {
  return p === "observed" ? 2 : p === "reconstructed" ? 1 : 0;
}
function weakest(ps: string[]): Basis {
  return ps.some((p) => rank(p) < 2) ? "reconstructed" : "observed";
}
const keyId = (k: unknown) => (typeof k === "number" ? `n:${k}` : valueKey(k as Value));
const isRef = (v?: Value): v is { t: "ref"; oid: number } => !!v && v.t === "ref";
const isScalar = (v?: Value) => !!v && (v.t === "int" || v.t === "float" || v.t === "str" || v.t === "bool" || v.t === "none");
function num(v?: Value): number | null {
  if (!v) return null;
  if (v.t === "float" && "s" in v) return v.s === "inf" ? Infinity : v.s === "-inf" ? -Infinity : null;
  return numeric(v);
}

// ------------------------------------------------- tiny expression evaluator
type EV = { kind: "num"; v: number } | { kind: "str"; v: string } | { kind: "ref"; oid: number } | { kind: "none" } | { kind: "bool"; v: boolean };
interface Ctx { state: State; fr?: number; reads: OpTarget[] }

function toEV(v: Value | undefined): EV | null {
  if (!v) return null;
  if (v.t === "ref") return { kind: "ref", oid: v.oid };
  if (v.t === "none") return { kind: "none" };
  if (v.t === "bool") return { kind: "bool", v: v.v };
  if (v.t === "str") return v.trunc ? null : { kind: "str", v: v.v };
  const n = num(v);
  return n === null ? null : { kind: "num", v: n };
}

class Parser {
  i = 0;
  constructor(private s: string, private ctx: Ctx) {}
  ws() { while (this.s[this.i] === " ") this.i++; }
  peek(t: string) { this.ws(); return this.s.startsWith(t, this.i); }
  eat(t: string) { if (this.peek(t)) { this.i += t.length; return true; } return false; }
  done() { this.ws(); return this.i >= this.s.length; }
  // additive
  expr(): EV | null {
    let a = this.term();
    for (;;) {
      if (this.eat("+")) { const b = this.term(); a = arith(a, b, (x, y) => x + y); }
      else if (this.peek("-")) { this.i++; const b = this.term(); a = arith(a, b, (x, y) => x - y); }
      else return a;
    }
  }
  term(): EV | null {
    let a = this.unary();
    for (;;) {
      if (this.eat("//")) { const b = this.unary(); a = arith(a, b, (x, y) => (y === 0 ? NaN : Math.floor(x / y))); }
      else if (this.peek("*") && !this.peek("**")) { this.i++; const b = this.unary(); a = arith(a, b, (x, y) => x * y); }
      else if (this.eat("%")) { const b = this.unary(); a = arith(a, b, (x, y) => (y === 0 ? NaN : ((x % y) + y) % y)); }
      else return a;
    }
  }
  unary(): EV | null {
    if (this.eat("-")) { const a = this.unary(); return a && a.kind === "num" ? { kind: "num", v: -a.v } : null; }
    return this.postfix(this.atom());
  }
  atom(): EV | null {
    this.ws();
    const rest = this.s.slice(this.i);
    let m = /^\d+(\.\d+)?/.exec(rest);
    if (m) { this.i += m[0].length; return { kind: "num", v: Number(m[0]) }; }
    m = /^(['"])((?:(?!\1).)*)\1/.exec(rest);
    if (m) { this.i += m[0].length; return { kind: "str", v: m[2] }; }
    if (this.eat("float('inf')") || this.eat('float("inf")')) return { kind: "num", v: Infinity };
    if (this.eat("(")) { const a = this.expr(); return this.eat(")") ? a : null; }
    // min/max of numbers already stored on the frame. This is the mathematical
    // result of those values, not a second call. A local with the same name is left alone.
    m = /^(Math\.|std::)?(max|min)\s*\(/.exec(rest);
    if (m) {
      const qual = m[1] ?? "";
      const fn = m[2];
      const frame = frameOf(this.ctx.state, this.ctx.fr);
      const shadowName = qual === "Math." ? "Math" : qual === "std::" ? "" : fn;
      const shadowed = shadowName !== "" && !!frame && Object.hasOwn(frame.locals, shadowName);
      if (!shadowed) {
        this.i += m[0].length;
        const args: EV[] = [];
        if (!this.peek(")")) {
          for (;;) {
            const a = this.expr();
            if (!a || a.kind !== "num" || !Number.isSafeInteger(a.v)) return null;
            args.push(a);
            if (this.eat(",")) continue;
            break;
          }
        }
        if (!this.eat(")") || args.length < 2) return null;
        const vals = args.map((a) => (a as { kind: "num"; v: number }).v);
        return { kind: "num", v: fn === "max" ? Math.max(...vals) : Math.min(...vals) };
      }
    }
    m = /^len\(/.exec(rest);
    if (m) {
      this.i += 4;
      const a = this.expr();
      if (!this.eat(")") || !a) return null;
      if (a.kind === "str") return { kind: "num", v: a.v.length };
      if (a.kind === "ref") { const o = this.ctx.state.objects.get(a.oid); return o && !o.trunc ? { kind: "num", v: o.kind === "dict" ? o.entries.length : o.items.length } : null; }
      return null;
    }
    m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(rest);
    if (m) {
      const id = m[0];
      if (id === "None") { this.i += 4; return { kind: "none" }; }
      if (id === "True" || id === "False") { this.i += id.length; return { kind: "bool", v: id === "True" }; }
      if (["and", "or", "not", "in", "is", "if", "else", "for", "lambda"].includes(id)) return null;
      this.i += id.length;
      if (this.s[this.i] === "(") return null; // calls are not evaluated (no side effects, no guessing)
      const f = frameOf(this.ctx.state, this.ctx.fr);
      return f ? toEV(f.locals[id]) : null;
    }
    return null;
  }
  postfix(a: EV | null): EV | null {
    let parent: OpTarget | undefined;
    for (;;) {
      if (this.peek("[")) {
        this.ws(); this.i++;
        const k = this.expr();
        if (!this.eat("]")) return null;
        const reads = this.ctx.reads;
        const start = reads.length;
        a = subscript(this.ctx, a, k);
        const target = reads[start];
        // Only combine consecutive subscripts of this expression. A row may
        // be shared by several matrices, or itself be read via a local alias.
        if (parent && typeof target?.path?.[0] === "number" && target.oid !== STR_CELL) {
          parent.path!.push(target.path[0]);
          reads.pop();
        } else {
          parent = typeof target?.path?.[0] === "number" && a?.kind === "ref" ? target : undefined;
        }
      } else if (this.peek(".") && /^\.[A-Za-z_]/.test(this.s.slice(this.i))) {
        parent = undefined;
        const m = /^\.([A-Za-z_][A-Za-z_0-9]*)/.exec(this.s.slice(this.i))!;
        const call = this.s[this.i + m[0].length] === "(";
        // One integer argument on a recorded string is an index (`s.charAt(i)`, `s.at(i)`).
        // The character comes from the value already captured. The call is not run again.
        if (call && a?.kind === "str" && (m[1] === "charAt" || m[1] === "at")) {
          this.i += m[0].length + 1;
          const k = this.expr();
          if (!this.eat(")")) return null;
          a = subscript(this.ctx, a, k);
          continue;
        }
        if (call) return null;
        this.i += m[0].length;
        a = attribute(this.ctx, a, m[1]);
      } else return a;
    }
  }
}
function arith(a: EV | null, b: EV | null, f: (x: number, y: number) => number): EV | null {
  if (!a || !b || a.kind !== "num" || b.kind !== "num") return null;
  const v = f(a.v, b.v);
  return Number.isNaN(v) ? null : { kind: "num", v };
}
/** Longest text in the topmost frame that has one: the string the panel draws. */
function shownText(ctx: Ctx): string {
  const frames = ctx.state.frames;
  for (let i = frames.length - 1; i >= 0; i--) {
    let best = "";
    for (const v of Object.values(frames[i].locals)) if (v.t === "str" && v.v.length > best.length) best = v.v;
    if (best.length >= 1) return best;
  }
  return "";
}
/** The entry that stands earliest in `o` among those that any of `keys` names. */
function firstEntry(o: ObjState, keys: string[]): [Value, Value] | undefined {
  const found = keys.map((key) => entryAt(o, key)).filter((i) => i >= 0);
  return found.length ? o.entries[Math.min(...found)] : undefined;
}

function subscript(ctx: Ctx, a: EV | null, k: EV | null): EV | null {
  if (!a || !k) return null;
  if (a.kind === "str" && k.kind === "num" && Number.isInteger(k.v)) {
    const i = k.v < 0 ? a.v.length + k.v : k.v;
    if (i >= 0 && i < a.v.length) {
      // Record the character only when it belongs to the text on screen.
      if (a.v === shownText(ctx)) ctx.reads.push({ oid: STR_CELL, path: [i] });
      return { kind: "str", v: a.v[i] };
    }
    return null;
  }
  if (a.kind !== "ref") return null;
  const o = ctx.state.objects.get(a.oid);
  if (!o || o.trunc) return null;
  if (o.kind === "dict") {
    const kk = k.kind === "num" ? [`i:${k.v}`, `f:${k.v}`] : k.kind === "str" ? [`s:${k.v}`] : k.kind === "ref" ? [`r:${k.oid}`] : [];
    const en = firstEntry(o, kk);
    if (!en) return null;
    ctx.reads.push({ oid: o.oid, path: [en[0]] });
    return toEV(en[1]);
  }
  if ((o.kind === "list" || o.kind === "tuple") && k.kind === "num" && Number.isInteger(k.v)) {
    const i = k.v < 0 && ctx.state.wraps ? o.items.length + k.v : k.v;
    if (i < 0 || i >= o.items.length) return null;
    ctx.reads.push({ oid: o.oid, path: [i] });
    return toEV(o.items[i]);
  }
  return null;
}
function attribute(ctx: Ctx, a: EV | null, name: string): EV | null {
  if (!a || a.kind !== "ref") return null;
  const o = ctx.state.objects.get(a.oid);
  if (!o || o.kind !== "object") return null;
  // Python name mangling: `__x` inside a class body is stored as `_<Class>__x`
  const stored = name.startsWith("__") && !name.endsWith("__") ? [name, `_${o.type.name.replace(/^_+/, "")}${name}`] : [name];
  const en = firstEntry(o, stored.map((key) => `s:${key}`));
  if (!en) return null;
  ctx.reads.push({ oid: o.oid, path: [en[0]] });
  return toEV(en[1]);
}
function relate(a: EV, b: EV, op: Rel): boolean | null {
  if (op === "==" || op === "!=") {
    let eq: boolean;
    if (a.kind === "num" && b.kind === "num") eq = a.v === b.v;
    else if (a.kind === "str" && b.kind === "str") eq = a.v === b.v;
    else if (a.kind === "none" || b.kind === "none") eq = a.kind === b.kind;
    else if (a.kind === "bool" && b.kind === "bool") eq = a.v === b.v;
    else return null;
    return op === "==" ? eq : !eq;
  }
  let x: number | string, y: number | string;
  if (a.kind === "num" && b.kind === "num") { x = a.v; y = b.v; }
  else if (a.kind === "str" && b.kind === "str") { x = a.v; y = b.v; }
  else return null;
  return op === "<" ? x < y : op === "<=" ? x <= y : op === ">" ? x > y : x >= y;
}

/** Split `s` on a top-level token (outside brackets/strings). */
function splitTop(s: string, tok: string): string[] {
  const out: string[] = [];
  let depth = 0, q = "", start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && s.startsWith(tok, i) && /\s/.test(s[i - 1] ?? " ") && /\s/.test(s[i + tok.length] ?? " ")) {
      out.push(s.slice(start, i)); start = i + tok.length; i += tok.length - 1;
    }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim());
}
function splitRel(s: string): [string, Rel, string] | null {
  let depth = 0, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0) {
      for (const op of REL_SRC) if (s.startsWith(op, i)) {
        const l = s.slice(0, i).trim(), r = s.slice(i + op.length).trim();
        if (!l || !r || /[<>=!]$/.test(l) || /^[<>=]/.test(r)) return null;
        if (splitRel(r)) return null; // chained comparisons are not evaluated
        return [l, canonRel(op), r];
      }
    }
  }
  return null;
}
function evalFull(src: string, ctx: Ctx): EV | null {
  const p = new Parser(src, ctx);
  const v = p.expr();
  return p.done() ? v : null;
}
/** The value an expression has in a replayed state, when the recording supplies every operand. */
export function evaluateIn(src: string, state: State, fr: number): string | null {
  const v = evalFull(src, { state, fr, reads: [] });
  return v && v.kind !== "ref" && v.kind !== "none" ? showEV(v) : null;
}
/** A comparison written inside an expression (`return a if x.v == y.v + z.v else b`),
 * evaluated only from values the tracer already captured. */
function expressionCompare(text: string, ctx: Ctx): { targets: OpTarget[]; text: string; values?: string; hit?: boolean } | null {
  const body = text.replace(/#.*$/, "").trim();
  const tern = /^return\b[\s\S]*?\bif\s+(\S(?:.*?\S)?)\s+else\b/.exec(body);
  const expr = (tern ? tern[1] : (/^return\s+(.+)$/.exec(body)?.[1] ?? "")).trim();
  if (!expr || /\b(lambda|if)\b/.test(expr)) return null;
  const rel = splitRel(expr);
  if (!rel) return null;
  if (![rel[0], rel[2]].some((s) => s.includes(".") || s.includes("["))) return null;
  const targets: OpTarget[] = [];
  const a = evalFull(rel[0], { state: ctx.state, fr: ctx.fr, reads: targets });
  const b = evalFull(rel[2], { state: ctx.state, fr: ctx.fr, reads: targets });
  const hit = a && b ? relate(a, b, rel[1]) : null;
  if (!a || !b || hit === null || !targets.length) return null;
  const shown = (v: EV) => v.kind === "num" || v.kind === "bool" ? String(v.v) : v.kind === "str" ? (v.v.length <= 8 ? `'${v.v}'` : `'${v.v.slice(0, 7)}…'`) : "";
  const av = shown(a), bv = shown(b);
  return { targets, text: expr, values: av && bv ? `${av} ${rel[1]} ${bv}` : undefined, hit };
}
/** A non-final conjunct: a comparison, `X is (not) None`, or a bare truthy operand. */
function evalCond(src: string, ctx: Ctx): boolean | null {
  const t = src.trim();
  let m = /^(.*)\sis\s+not\s+None$/.exec(t);
  if (m) { const a = evalFull(m[1], ctx); return a ? a.kind !== "none" : null; }
  m = /^(.*)\sis\s+None$/.exec(t);
  if (m) { const a = evalFull(m[1], ctx); return a ? a.kind === "none" : null; }
  const r = splitRel(t);
  if (r) { const a = evalFull(r[0], ctx), b = evalFull(r[2], ctx); return a && b ? relate(a, b, r[1]) : null; }
  m = /^not\s+(.*)$/.exec(t);
  if (m) { const v = truthy(evalFull(m[1], ctx), ctx); return v === null ? null : !v; }
  return truthy(evalFull(t, ctx), ctx);
}
function truthy(a: EV | null, ctx: Ctx): boolean | null {
  if (!a) return null;
  if (a.kind === "none") return false;
  if (a.kind === "bool") return a.v;
  if (a.kind === "num") return a.v !== 0;
  if (a.kind === "str") return a.v.length > 0;
  const o = ctx.state.objects.get(a.oid);
  if (!o || o.trunc) return null;
  if (o.kind === "object") return null; // user objects may define __bool__/__len__
  return (o.kind === "dict" ? o.entries.length : o.items.length) > 0;
}

// ------------------------------------------------------------ the recogniser
// Each group starts, and a lazy one also ends, on something that is not a blank:
// where it could start anywhere in a run of blanks, the runs multiply.
const FOR_RE = /^\s*for\s+(\S(?:.*?\S)?)\s+in\s+(\S.*):\s*(#.*)?$/;
const COND_RE = /^\s*(?:if|elif|while)\s+(\S.*?):\s*(#.*)?$/;
/** The condition text of an `if`/`elif`/`while`, Python or C-like. */
function conditionOf(text: string): string | null {
  const cm = COND_RE.exec(text);
  if (cm) return cm[1];
  const head = /^\s*(?:if|elif|while)\s*\(/.exec(text);
  if (!head) return null;
  let depth = 0, start = -1;
  for (let i = head[0].length - 1; i < text.length; i++) {
    if (text[i] === "(") { if (depth === 0) start = i + 1; depth++; }
    else if (text[i] === ")") { depth--; if (depth === 0 && start >= 0) return text.slice(start, i).trim(); }
  }
  return null;
}
function showEV(v: EV): string {
  if (v.kind === "str") return v.v.length <= 8 ? `'${v.v}'` : `'${v.v.slice(0, 7)}…'`;
  if (v.kind === "num") return Number.isInteger(v.v) ? String(v.v) : String(Math.round(v.v * 1000) / 1000);
  if (v.kind === "bool") return v.v ? "True" : "False";
  return "?";
}

/** The same value as far as it was captured: a longer string with the same recorded prefix is another value. */
function sameCaptured(a: Value, b: Value): boolean {
  if (valueKey(a) !== valueKey(b)) return false;
  const x = a as { len?: number; trunc?: boolean }, y = b as { len?: number; trunc?: boolean };
  return x.len === y.len && x.trunc === y.trunc;
}

export function recognize(stream: IrStream): Recognition {
  checkEvents(stream);
  const events = stream.events;
  const srcLines = new Map<number, string[]>();
  const lineText = (fid?: number, l?: number): string | null => {
    if (!fid || !l) return null;
    let ls = srcLines.get(fid);
    if (!ls) {
      const t = stream.sources.get(fid)?.text;
      if (!t) return null;
      ls = analysisLines(t);
      srcLines.set(fid, ls);
    }
    return ls[l - 1] ?? null;
  };

  const limits = new Set<string>();
  let keptTargets = 0, readSource = 0;
  /** No more targets than are kept for a line or for the run. A read is listed once; the two sides of a comparison may be one element. */
  const keep = (targets: OpTarget[], once = false): OpTarget[] => {
    let out = targets;
    if (once && out.length > 1) {
      const seen = new Set<string>();
      out = out.filter((t) => { const id = targetId(t); return !seen.has(id) && !!seen.add(id); });
    }
    if (out.length > MAX_LINE_TARGETS) {
      out = out.slice(0, MAX_LINE_TARGETS);
      limits.add(`Some lines read more than ${MAX_LINE_TARGETS} elements. Only the first ${MAX_LINE_TARGETS} of each are highlighted.`);
    }
    if (keptTargets + out.length > MAX_RUN_TARGETS) {
      out = out.slice(0, MAX_RUN_TARGETS - keptTargets);
      limits.add("This recording has more element reads than the drawing keeps. Later reads and comparisons are not highlighted.");
    }
    keptTargets += out.length;
    return out;
  };
  const afford = (text: string) => {
    readSource += text.length;
    if (readSource <= MAX_RUN_SOURCE) return true;
    limits.add("This recording runs more source than analysis re-reads. Reads and comparisons stop part-way through it.");
    return false;
  };

  const state = emptyState();
  const batches: Batch[] = [];
  const compares: CompareFact[] = [];
  const lineFacts: CompareFact[] = [];
  const branched = new Set<number>();
  const lastLine = new Map<number, { line: number; seq: number }>();
  const reads: ReadFact[] = [];
  const heapChecks = new Map<number, HeapCheck[]>();
  const recursion: number[] = [];
  const strIter: { seq: number }[] = [];
  const strRead: number[] = [];
  const touchedOids = new Set<number>();
  const rowJoin = new Map<number, number>();
  /** per frame: names whose current value was loaded from a container element */
  const derived = new Map<number, Set<string>>();
  const fnKey = new Map<number, string>();
  const selfRefAttrs = new Map<string, Set<string>>(); // type key -> attr names that pointed to the same type
  const typeKey = (o?: ObjState) => (o ? `${o.type.module ?? ""}:${o.type.name}` : "");

  const restChecks = new Map<number, HeapCheck[]>();
  const heapCalls: HeapNative[] = [];
  let openHeap: HeapNative | null = null;
  const mutatedBy = new Map<number, Set<number>>();
  const check = (oid: number, into: Map<number, HeapCheck[]>) => {
    {
      const o = state.objects.get(oid);
      if (o && o.kind === "list" && o.items.length <= 256) {
        const ks = o.items.map((v) => heapKey(state, v));
        if (ks.every((k) => k !== null)) {
          const a = ks as number[];
          let minOk = true, maxOk = true, min1 = true, max1 = true, asc = true, desc = true;
          for (let i = 1; i < a.length; i++) {
            const p = (i - 1) >> 1;
            if (a[p] > a[i]) minOk = false;
            if (a[p] < a[i]) maxOk = false;
            if (i >= 2) { const q = i >> 1; if (a[q] > a[i]) min1 = false; if (a[q] < a[i]) max1 = false; }
            if (a[i - 1] > a[i]) asc = false;
            if (a[i - 1] < a[i]) desc = false;
          }
          const sorted = asc || desc;
          let arr = into.get(oid);
          if (!arr) into.set(oid, (arr = []));
          arr.push({ minOk, maxOk, min1, max1, sorted, len: a.length });
        }
      }
    }
  };
  let cur: Batch | null = null;
  const flush = () => {
    if (!cur) return;
    batches.push(cur);
    for (const oid of new Set(cur.muts.map((m) => m.oid))) {
      check(oid, heapChecks);
      if (cur.fr !== undefined) (mutatedBy.get(cur.fr) ?? mutatedBy.set(cur.fr, new Set()).get(cur.fr)!).add(oid);
    }
    cur = null;
  };

  // One statement can jump several times (`a and b`, `a or b`): consecutive branch
  // events, in evaluation order. `superseded` holds all but the last of each run.
  const superseded = new Set<number>();
  const chains = new Map<number, Extract<IrEvent, { k: "branch" }>[]>();
  let at = 0;
  for (let i = 0; i + 1 < events.length; i++) {
    const a = events[i], b = events[i + 1];
    if (a.k === "branch" && b.k === "branch" && a.fr === b.fr && a.loc?.l === b.loc?.l && a.loc?.f === b.loc?.f) {
      superseded.add(a.seq);
      const run = chains.get(a.seq) ?? [a];
      chains.delete(a.seq);
      run.push(b);
      chains.set(b.seq, run);
    }
  }
  // Next store of each (fr, name) after index i, before the next line/exit in that frame.
  // Built once (CR-05) so selection checks do not rescan the recording per line.
  const nextStoreAfter = buildNextStoreIndex(events);
  const ran = completedLines(events);
  const python = (fid?: number) => looksPython(fid === undefined ? undefined : stream.sources.get(fid));
  const indexTrees = new IndexTreeEvidence((fid) => {
    const source = stream.sources.get(fid);
    return source?.text ? { text: source.text, hash: python(fid) } : null;
  });
  // What a name holds in one frame: its own binding, else a member of its object (C++ and Java may leave
  // `this.` out), else what the recording marks as global (a module name, a static field).
  const globals: Record<string, Value> = {};
  const holds = (fr: number) => (path: string) => {
    const ctx = { state, fr, reads: [] };
    const frame = frameOf(state, fr);
    const head = path.split(".")[0];
    let v = evalFull(path, ctx);
    if (!v && frame && !(head in frame.locals)) {
      if ("this" in frame.locals) v = evalFull(`this.${path}`, ctx);
      if (!v && head in globals) v = evalFull(path, { state: { ...state, frames: [{ fr, name: "", locals: globals }] }, fr, reads: [] });
    }
    return v?.kind === "num" ? { num: v.v } : v?.kind === "ref" ? { oid: v.oid } : null;
  };
  for (const e of events) {
    const here = at++;
    if (e.k !== "obj.mut") flush();
    switch (e.k) {
      case "frame.enter": {
        const key = `${e.fn.fid ?? 0}:${e.fn.line ?? 0}:${e.fn.qualname ?? e.fn.name}`;
        fnKey.set(e.fr, key);
        let onStack = false;
        for (let i = state.frames.length - 1; i >= 0 && !onStack; i--) onStack = !state.frames[i].suspended && fnKey.get(state.frames[i].fr) === key;
        if (onStack) recursion.push(e.seq);
        derived.set(e.fr, new Set());
        indexTrees.enter(e, running(state)?.fr);
        break;
      }
      case "frame.exit": {
        lastLine.delete(e.fr);
        // a "rest state": the frame that changed a list hands control back
        for (const oid of mutatedBy.get(e.fr) ?? []) check(oid, restChecks);
        break;
      }
      case "var.set": {
        // A captured variable ("cell") is read by inner functions that have no local of that name.
        if (e.scope === "global" || e.scope === "cell") globals[e.name] = e.v;
        if (e.fr === undefined) break;
        const d = derived.get(e.fr) ?? new Set<string>();
        derived.set(e.fr, d);
        const text = lineText(e.loc?.f, e.loc?.l) ?? "";
        const fm = FOR_RE.exec(text);
        let isDerived = false;
        if (fm) {
          const it = fm[2].trim();
          isDerived = !/^(reversed\()?range\(/.test(it) && !/^enumerate\(range\(/.test(it);
          // iterating a str value: string evidence
          const base = /^([A-Za-z_][A-Za-z_0-9]*)$/.exec(it)?.[1];
          const f = frameOf(state, e.fr);
          const bv = base && f ? f.locals[base] : undefined;
          if (bv && bv.t === "str" && (bv.len ?? bv.v.length) >= 2) strIter.push({ seq: e.seq });
        } else if (loopHeader(text)?.item === e.name) {
          isDerived = true; // `for (T x : xs)` hands out elements, as `for x in xs` does
        } else {
          const eq = text.search(/[^=!<>]=[^=]/);
          const rhs = eq >= 0 ? text.slice(eq + 2) : "";
          isDerived = /\[|\bpop\(|\bpopleft\(|heappop\(/.test(rhs);
        }
        if (isDerived) d.add(e.name); else d.delete(e.name);
        break;
      }
      case "obj.mut": {
        // Older JDI recordings located list replacements at the *next* stop.
        // Recover a direct receiver call only when the preceding stop and
        // replayed binding agree. Never rewrite the original event.
        let line = e.loc?.l;
        if (e.fr !== undefined && e.op === "replace" && e.p === "reconstructed" &&
            stream.header?.producer.backend === "jdi" && !e.x?.java) {
          const prior = lastLine.get(e.fr);
          const source = lineText(e.loc?.f, prior?.line);
          const receiver = source && /^\s*([\w$]+)\s*\.\s*[\w$]+\s*\(/.exec(source)?.[1];
          const bound = receiver && frameOf(state, e.fr)?.locals[receiver];
          if (prior && bound && isRef(bound) && bound.oid === e.oid) line = prior.line;
        }
        const key = `${e.fr ?? ""}|${e.loc?.f ?? ""}|${line ?? ""}`;
        if (cur && `${cur.fr ?? ""}|${cur.fid ?? ""}|${cur.line ?? ""}` !== key) flush();
        if (!cur) cur = { seq: e.seq, fr: e.fr, fid: e.loc?.f, line, muts: [] };
        const o = state.objects.get(e.oid);
        // A whole-list snapshot of what the list already holds (a C++ vector published again after a line ran)
        // changed nothing: it is not a write, and must not make an untouched table look mutated.
        // Only a C or C++ recording publishes a vector whole after each line, so only there is an identical or
        // one-slot-different snapshot a statement that ran elsewhere rather than the operation itself.
        const wholeVectors = publishesWholeVectors(stream.sources.get(e.loc?.f ?? -1)?.lang ?? stream.header?.producer?.lang);
        if (wholeVectors && e.op === "replace" && o?.kind === "list" && !o.trunc && e.snap?.kind === "list" && !e.snap.trunc && e.snap.items?.length === o.items.length
            && o.items.every((v, i) => sameCaptured(v, e.snap!.items![i]))) break;
        let k0 = e.path?.[0];
        // Whole-list replace that is really an append (JDI / some adapters).
        if (e.op === "replace" && o?.kind === "list" && !o.trunc && e.snap?.kind === "list" &&
            e.snap.items?.length === o.items.length + 1 && o.items.every((v, i) => valueKey(v) === valueKey(e.snap?.items?.[i]))) {
          k0 = o.items.length;
        }
        // Whole-list replace that is really a front removal (Java ArrayList.remove(0)
        // often arrives as replace(snap=old[1:])). Without key=0 the FIFO role is lost
        // and a short rotate can look like a heap via the invariant heuristic.
        if (k0 === undefined && e.op === "replace" && o?.kind === "list" && !o.trunc && e.snap?.kind === "list" &&
            e.snap.items?.length === o.items.length - 1 &&
            o.items.slice(1).every((v, i) => valueKey(v) === valueKey(e.snap?.items?.[i]))) {
          k0 = 0;
        }
        // A whole-list replace (a C++ vector is published whole) that differs from the list as replayed in exactly one
        // slot, of the same length, is that slot being written: the same operation Python and Java record as a set.
        let wholeSet: { v: Value; old: Value } | undefined;
        if (wholeVectors && k0 === undefined && e.op === "replace" && o?.kind === "list" && !o.trunc && e.snap?.kind === "list" && !e.snap.trunc && e.snap.items?.length === o.items.length) {
          let at = -1, changed = 0;
          for (let i = 0; i < o.items.length && changed < 2; i++) if (!sameCaptured(o.items[i], e.snap.items[i])) { at = i; changed++; }
          if (changed === 1) { k0 = at; wholeSet = { v: e.snap.items[at], old: o.items[at] }; }
        }
        const atFront = o?.kind === "list" && !o.trunc
          ? changedEnd(o.items, e.snap?.kind === "list" ? e.snap.items : undefined, e.op, k0, lineText(e.loc?.f, line) ?? undefined)
          : undefined;
        let mutOp: string = wholeSet ? "set" : e.op;
        let mutValue = wholeSet?.v ?? e.v;
        let mutOld = wholeSet?.old ?? e.old;
        // A whole-dict replace that differs from the dict as replayed by one entry is
        // that entry being added, overwritten or removed (JDI snapshots a HashMap whole).
        if (e.op === "replace" && o?.kind === "dict" && !o.trunc && e.snap?.kind === "dict" && k0 === undefined) {
          const was = new Map(o.entries.map(([k, v]) => [valueKey(k), v] as const));
          const now = e.snap.entries ?? [];
          const changed = now.filter(([k, v]) => !was.has(valueKey(k)) || valueKey(was.get(valueKey(k)) as Value) !== valueKey(v));
          const stays = new Set(now.map(([k]) => valueKey(k)));
          const gone = o.entries.filter(([k]) => !stays.has(valueKey(k)));
          if (changed.length === 1 && gone.length === 0) {
            [k0, mutValue] = changed[0];
            mutOld = was.get(valueKey(k0 as Value));
            mutOp = "set";
          } else if (changed.length === 0 && gone.length === 1 && now.length > 0 && now.length === o.entries.length - 1) {
            [k0, mutOld] = gone[0];
            mutOp = "delete";
          }
        }
        let existed = false;
        if (o && (o.kind === "dict" || o.kind === "object") && k0 !== undefined) {
          existed = entryAt(o, k0 as Value) >= 0;
        }
        const lenAfter = e.op === "replace" && e.snap ? (e.snap.items ?? e.snap.entries ?? []).length : undefined;
        cur.muts.push({ seq: e.seq, p: e.p, oid: e.oid, op: mutOp as typeof e.op, key: k0, key2: e.path?.[1], v: mutValue, old: mutOld, lenBefore: o ? (o.kind === "dict" || o.kind === "object" ? o.entries.length : o.items.length) : 0, lenAfter, existed, atFront });
        if (o && o.kind === "object" && e.op === "attr.set" && isRef(e.v)) {
          const t = state.objects.get(e.v.oid);
          if (t && typeKey(t) === typeKey(o) && k0 && (k0 as Value).t === "str") {
            const tk = typeKey(o);
            let s = selfRefAttrs.get(tk);
            if (!s) selfRefAttrs.set(tk, (s = new Set()));
            s.add(((k0 as Value) as { v: string }).v);
          }
        }
        break;
      }
      case "branch": {
        const text = lineText(e.loc?.f, e.loc?.l);
        const stop = lastLine.get(e.fr);
        const lineSeq = stop && stop.line === e.loc?.l ? stop.seq : undefined;
        if (lineSeq !== undefined) branched.add(lineSeq);
        const jumpIf = (e.x as { py?: { jump_if?: boolean } } | undefined)?.py?.jump_if;
        const cond = text && afford(text) ? conditionOf(text) : null;
        if (cond && typeof jumpIf === "boolean" && !superseded.has(e.seq)) {
          const outcome = e.dir === "taken" ? jumpIf : !jumpIf;
          const run = chains.get(e.seq);
          const each = run ? chainFacts(cond, run, { state, fr: e.fr, reads: [] }, derived.get(e.fr ?? -1), state) : null;
          if (each) {
            for (const f of each) compares.push({ seq: f.seq, lineSeq, fr: e.fr, fid: e.loc?.f, line: e.loc?.l, ...f.fact, targets: keep(f.fact.targets), confirmed: true });
            break;
          }
          const fact = compareFact(cond, outcome, { state, fr: e.fr, reads: [] }, derived.get(e.fr ?? -1), state);
          if (fact) compares.push({ seq: e.seq, lineSeq, fr: e.fr, fid: e.loc?.f, line: e.loc?.l, ...fact, targets: keep(fact.targets), confirmed: true });
        }
        break;
      }
      case "line": {
        lastLine.set(e.fr, { line: e.loc.l, seq: e.seq });
        if (e.fr !== undefined) indexTrees.line(e, state, holds(e.fr));
        let text = lineText(e.loc.f, e.loc.l);
        if (text && afford(text)) {
          // A debugger often reports only the first line of a compound condition.
          // Stop at the closing parenthesis and bound work on incomplete source.
          if (/^\s*(?:if|while)\s*\(/.test(text) && !conditionOf(text)) {
            for (let d = 1; d <= 16 && text.length < 4096; d++) {
              const next = lineText(e.loc.f, e.loc.l + d);
              if (!next || /[;{}]/.test(text)) break;
              text += "\n" + next;
              if (conditionOf(text)) break;
            }
          }
          const cond = conditionOf(text);
          const gate = cond ? liveParts(cond, { state, fr: e.fr, reads: [] }) : undefined;
          const r = scanReads(text, { state, fr: e.fr, reads: [] }, gate?.parts.map((p) => p.text));
          const sel = e.fr !== undefined ? selectionOf(text, { state, fr: e.fr, reads: [] }) : null;
          const narration = sel && storeAgrees(nextStoreAfter, ran, here, e.fr, sel.name, sel.result, sel.previous) ? selectionNarration(sel) : undefined;
          if (r.cut) limits.add(`Some lines hold more than ${MAX_LINE_SUBSCRIPTS} subscripts that cannot be evaluated. The rest of each is not read.`);
          r.targets = keep(r.targets, true);
          if (r.targets.length || r.strRead) reads.push({ seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l, targets: r.targets, conditional: r.conditional, narration });
          else if (narration) compares.push({ seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l, targets: [], text: text.trim(), narration, hit: sel!.previous !== sel!.result });
          if (r.strRead) strRead.push(e.seq);
          for (const t of r.touched) touchedOids.add(t);
          // A one-line comparison (`return a.x == b.y + c.z`) has no `if` statement, so the
          // branch rule never sees it. Evaluate it against the values already captured.
          // This does not run the expression again.
          if (e.fr !== undefined && !COND_RE.test(text)) {
            const cmp = expressionCompare(text, { state, fr: e.fr, reads: [] });
            if (cmp) {
              cmp.targets = keep(cmp.targets);
              compares.push({ seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l, targets: cmp.targets, text: cmp.text, values: cmp.values, hit: cmp.hit });
              const seen = new Set(r.targets.map((t) => `${t.oid}:${t.path?.[0] === undefined ? "" : typeof t.path[0] === "number" ? t.path[0] : valueKey(t.path[0])}`));
              const extra = cmp.targets.filter((t) => {
                const k = `${t.oid}:${t.path?.[0] === undefined ? "" : typeof t.path[0] === "number" ? t.path[0] : valueKey(t.path[0])}`;
                return !seen.has(k);
              });
              for (const t of extra) reads.push({ seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l, targets: [t], conditional: false });
            }
          }
          // C, C++, and Java stop on the line and do not emit a branch event.
          // A single comparison is reconstructed from values already stored on the frame.
          // Python (and siblings) emit real branch events — inventing a compare from the
          // if-line alone fabricates a decision that was never observed.
          const src = stream.sources.get(e.loc.f);
          const emitsBranch = emitsBranches(src?.lang ?? stream.header?.producer?.lang, src?.path);
          if (gate && e.fr !== undefined && !emitsBranch) {
            const loop = /^\s*while\b/.test(text);
            const next = lineText(e.loc.f, e.loc.l + text.split("\n").length);
            // The condition is trimmed; operands on later lines count from where it starts.
            const lead = (/^\s*(?:if|while)\s*\(\s*/.exec(text)?.[0] ?? "").split("\n").length - 1;
            const skips = /\)\s*\{?\s*continue\s*;/.test(text) || (/\)\s*\{?\s*$/.test(text) && /^\s*continue\s*;/.test(next ?? ""));
            const begin = lineFacts.length;
            // Track the deciding predicate separately from the last drawable one.
            // A scalar guard (no visual target) must not donate its action to an earlier cell compare.
            let decidingDrawable = false;
            for (let pi = 0; pi < gate.parts.length; pi++) {
              const part = gate.parts[pi];
              const fact = replayedCompare(part.text, { state, fr: e.fr, reads: [] }, derived.get(e.fr), state);
              const isLast = pi === gate.parts.length - 1;
              // A scalar predicate of an `if` is a decision too, as it is where the runtime
              // reports jumps. A scalar loop test is told by the loop narration instead.
              if (!fact || (!fact.targets.length && (loop || !fact.values))) {
                if (isLast) decidingDrawable = false;
                continue;
              }
              if (lineFacts.length > begin) lineFacts[lineFacts.length - 1].effect = "check next condition";
              lineFacts.push({ seq: e.seq, fr: e.fr, fid: e.loc.f, line: e.loc.l + lead + part.offset, ...fact, targets: keep(fact.targets), confirmed: false });
              if (isLast) decidingDrawable = true;
            }
            if (lineFacts.length > begin && gate.outcome !== null) {
              const last = lineFacts[lineFacts.length - 1];
              if (decidingDrawable) {
                if (loop) last.effect = gate.outcome ? "enter loop" : "exit loop";
                else if (skips) last.effect = gate.outcome ? "continue" : "skip branch";
              } else if (!last.effect) {
                last.effect = "check next condition";
              }
            }
          }
        }
        break;
      }
    }
    if (e.k === "call.native" && (e.fn.startsWith("heapq.heap") || e.fn.startsWith("std.priority_queue."))) {
      const a = e.args?.[0];
      if (a && a.t === "ref") {
        const items = state.objects.get(a.oid)?.items ?? [];
        openHeap = { seq: e.seq, oid: a.oid, fn: e.fn, root: items[0], len: items.length, muts: [], facing: heapFacing(items) };
        heapCalls.push(openHeap);
      }
    } else if (openHeap && e.k === "obj.mut" && e.oid === openHeap.oid) {
      openHeap.muts.push(e.seq);
    } else if (openHeap && (e.k === "line" || e.k === "frame.enter" || e.k === "frame.exit")) {
      openHeap = null;
    }
    apply(state, e);
    if (e.k === "obj.new" && e.snap.kind === "list") for (const v of e.snap.items ?? []) if (isRef(v) && !rowJoin.has(v.oid)) rowJoin.set(v.oid, e.seq);
    if (e.k === "obj.mut" && isRef(e.v) && (e.op === "append" || e.op === "insert" || e.op === "set") && !rowJoin.has(e.v.oid)) rowJoin.set(e.v.oid, e.seq);
    if (e.k === "obj.new" && e.snap.kind === "object") {
      // attributes captured at first sighting (e.g. constructor-built links)
      for (const [name, v] of Object.entries(e.snap.attrs ?? {})) {
        if (!isRef(v)) continue;
        const t = state.objects.get(v.oid);
        const o = state.objects.get(e.oid);
        if (t && o && typeKey(t) === typeKey(o)) {
          let s = selfRefAttrs.get(typeKey(o));
          if (!s) selfRefAttrs.set(typeKey(o), (s = new Set()));
          s.add(name);
        }
      }
    }
  }
  flush();
  for (const f of lineFacts) if (!branched.has(f.seq)) compares.push(f);
  const native = nativeRoles(events);
  const found = classify(state, batches, compares, reads, heapChecks, restChecks, recursion, strIter, strRead, selfRefAttrs, typeKey, touchedOids, rowJoin, native.heap, native.queue, native.lookup, events, heapCalls, native.set, limits);
  // A list already known as something else (a heap, a graph's rows, a table) keeps that reading.
  const taken = new Set(found.structures.filter((s) => s.kind !== "array").flatMap((s) => s.oids));
  const trees = indexTrees.trees().filter((t) => !taken.has(t.oid) && !state.objects.get(t.oid)?.trunc);
  return { ...found, ...(trees.length ? { indexTrees: trees } : {}), ...(limits.size ? { limits: [...limits] } : {}) };
}

interface LookupFact { oid: number; seq: number; fr: number }
/** A heapq or priority-queue call. `root` is the recorded list head before the call runs. */
interface HeapNative { seq: number; oid: number; fn: string; root?: Value; len: number; muts: number[]; facing: "min-heap" | "max-heap" | "heap" }

/** Lists a recorded library call operated on. The C body is not visible, so the
 * call — not the element shape — says which end moved. */
function nativeRoles(events: IrEvent[]): { heap: Set<number>; queue: Set<number>; set: Set<number>; lookup: LookupFact[] } {
  const heap = new Set<number>();
  const queue = new Set<number>();
  const set = new Set<number>();
  const lookup: LookupFact[] = [];
  for (const e of events) {
    if (e.k === "obj.new") {
      // The runtime type is recorded on the object. It is the container's
      // contract, the same evidence as a native call, not the user's names.
      const recorded = e.type.name;
      if (recorded === "java.util.PriorityQueue") heap.add(e.oid);
      else if (recorded === "java.util.HashSet" || recorded === "java.util.TreeSet") set.add(e.oid);
      continue;
    }
    if (e.k !== "call.native") continue;
    const a = e.args?.[0];
    if (!a || a.t !== "ref") continue;
    if (e.fn.startsWith("heapq.heap") || e.fn.startsWith("std.priority_queue.")) heap.add(a.oid);
    else if (e.fn === "collections.deque.popleft" || e.fn === "collections.deque.appendleft") queue.add(a.oid);
    else if (e.fn === "dict.get") lookup.push({ oid: a.oid, seq: e.seq, fr: e.fr });
  }
  return { heap, queue, set, lookup };
}

function heapKey(state: State, v: Value): number | null {
  const n = num(v);
  if (n !== null && v.t !== "bool") return n;
  if (isRef(v)) {
    const o = state.objects.get(v.oid);
    if (o && o.kind === "object") {
      // an object whose only numeric field is its ordering key
      const nums = o.entries.filter(([, x]) => num(x) !== null && x.t !== "bool");
      return nums.length === 1 ? num(nums[0][1]) : null;
    }
    if (o && o.kind === "tuple" && o.items.length) {
      const k = num(o.items[0]);
      return k !== null && o.items[0].t !== "bool" ? k : null;
    }
  }
  return null;
}

/** Evaluate an if/elif/while condition against replayed state. Returns a
 * compare fact only when the deciding comparison involves element data and
 * its replayed result agrees with the OBSERVED branch outcome. */
function compareFact(cond: string, outcome: boolean, ctx: Ctx, der: Set<string> | undefined, state: State): { targets: OpTarget[]; text: string; partial?: boolean; values?: string; hit?: boolean } | null {
  if (/\blambda\b|\bif\b/.test(cond)) return null; // conditional expressions are not plain conditions
  const ors = splitTop(cond, "or");
  if (ors.length > 1) {
    // short-circuit: an `or` that held was decided by its first true disjunct; one that failed, by all of them (the last is reported)
    if (!outcome) return compareFact(ors[ors.length - 1], false, ctx, der, state);
    for (const d of ors) {
      const v = liveParts(d, ctx).outcome;
      if (v === false) continue;
      return v === true ? compareFact(d, true, ctx, der, state) : null;
    }
    return null;
  }
  const parts = splitTop(cond, "and");
  for (let i = 0; i < parts.length - 1; i++) {
    const v = evalCond(parts[i], ctx);
    if (v === false && !outcome) return decideOne(parts[i], false, ctx, der, state); // the first failing conjunct decided
    if (v !== true) return null; // the last conjunct only decides when every earlier one held
  }
  return decideOne(parts[parts.length - 1], outcome, ctx, der, state);
}
/** Split on `&&`, `||`, `and`, or `or` outside brackets and strings. */
function splitOp(s: string, op: string): string[] {
  const word = /^[A-Za-z]/.test(op);
  const out: string[] = [];
  let depth = 0, q = "", start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q && s[i - 1] !== "\\") q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && s.startsWith(op, i)) {
      if (word && (!/\s/.test(s[i - 1] ?? " ") || !/\s/.test(s[i + op.length] ?? " "))) continue;
      if (!word && s[i + op.length] === op[0]) continue;
      out.push(s.slice(start, i));
      start = i + op.length;
      i += op.length - 1;
    }
  }
  out.push(s.slice(start));
  const parts = out.map((x) => x.trim()).filter((x) => x.length > 0);
  return parts.length ? parts : [s.trim()];
}
/** Visit only operands reached through known, side-effect-free guards.
 * Preserve their source lines even when a single stop spans several lines. */
function liveParts(cond: string, ctx: Ctx) {
  const parts: { text: string; offset: number }[] = [];
  const walk = (src: string, start: number, depth: number): boolean | null => {
    if (depth > 16 || parts.length >= 64) return null;
    const text = src.trim();
    start += src.indexOf(text);
    for (const op of ["||", "or", "&&", "and"]) {
      const group = splitOp(text, op);
      if (group.length < 2) continue;
      const stop = op === "||" || op === "or";
      let pos = 0;
      for (const child of group) {
        const at = text.indexOf(child, pos);
        const value = walk(child, start + at, depth + 1);
        if (value === null || value === stop) return value;
        pos = at + child.length;
      }
      return !stop;
    }
    if (text.startsWith("(") && text.endsWith(")") && conditionOf("if " + text) === text.slice(1, -1).trim())
      return walk(text.slice(1, -1), start + 1, depth + 1);
    const leaf = text.replace(/\s+/g, " ");
    parts.push({ text: leaf, offset: cond.slice(0, start).split("\n").length - 1 });
    return evalCond(leaf, ctx);
  };
  return { parts, outcome: walk(cond, 0, 0) };
}
/**
 * One fact per predicate a short-circuit statement evaluated. The k-th jump is the
 * k-th predicate the recorded values say was reached. Any disagreement between
 * those values and a jump returns null, and only the statement's outcome is told.
 */
function chainFacts(cond: string, run: { seq: number; dir: string; x?: unknown }[], ctx: Ctx, der: Set<string> | undefined, state: State) {
  const { parts } = liveParts(cond, { state: ctx.state, fr: ctx.fr, reads: [] });
  if (parts.length !== run.length) return null;
  const out: { seq: number; fact: NonNullable<ReturnType<typeof decideOne>> }[] = [];
  for (let i = 0; i < run.length; i++) {
    const jumpIf = (run[i].x as { py?: { jump_if?: boolean } } | undefined)?.py?.jump_if;
    if (typeof jumpIf !== "boolean") return null;
    const outcome = run[i].dir === "taken" ? jumpIf : !jumpIf;
    // The jump already folds a leading `not`, so the outcome is the operand's.
    const text = parts[i].text.replace(/^not\s+/, "");
    const value = evalCond(text, { state: ctx.state, fr: ctx.fr, reads: [] });
    if (value !== null && value !== outcome) return null;
    const fact = decideOne(text, outcome, { state: ctx.state, fr: ctx.fr, reads: [] }, der, state);
    if (fact) out.push({ seq: run[i].seq, fact });
  }
  return out.length ? out : null;
}

function decideOne(last0: string, outcome0: boolean, ctx: Ctx, der: Set<string> | undefined, state: State): { targets: OpTarget[]; text: string; partial?: boolean; values?: string; hit?: boolean } | null {
  let last = last0, outcome = outcome0;
  const neg = /^not\s+(.*)$/.exec(last);
  if (neg && !/\b(not|and|or)\b/.test(neg[1].replace(/\bis\s+not\b/g, "is_not"))) { last = neg[1]; } // jump polarity already folds the `not`: the observed outcome is that of the tested operand
  if (/\bnot\b/.test(last.replace(/\bis\s+not\b/g, "is_not"))) return null; // other negations are not evaluated
  const r = splitRel(last);
  if (!r) return null;
  const reads: OpTarget[] = [];
  const c2: Ctx = { state: ctx.state, fr: ctx.fr, reads };
  const a = evalFull(r[0], c2), b = evalFull(r[2], c2);
  const nodeOperand = (s: string) => {
    const m = /^([A-Za-z_][A-Za-z_0-9]*)\.([A-Za-z_][A-Za-z_0-9]*)$/.exec(s.trim());
    if (!m) return false;
    const f = frameOf(state, ctx.fr);
    const base = f?.locals[m[1]];
    if (!isRef(base)) return false;
    const o = state.objects.get(base.oid);
    if (!o || o.kind !== "object") return false;
    // a field of an object that links to objects of its own type (a node)
    return o.entries.some(([, v]) => isRef(v) && state.objects.get(v.oid)?.type.name === o.type.name && state.objects.get(v.oid)?.type.module === o.type.module);
  };
  const dataOperand = (s: string) => /\[/.test(s) || /\.(?:charAt|at)\s*\(/.test(s) || nodeOperand(s) || (/^[A-Za-z_][A-Za-z_0-9]*$/.test(s.trim()) && !!der?.has(s.trim()));
  if (!dataOperand(r[0]) && !dataOperand(r[2])) return null;
  if (!a || !b) {
    // one side is outside the traced frame (a global, a call): keep the comparison only when the side we
    // can evaluate is element data that was really read, and say so (lower confidence)
    const known = a ? r[0] : r[2];
    return a || b ? (reads.length && /\[/.test(known) ? { targets: reads, text: last, partial: true } : null) : null;
  }
  const res = relate(a, b, r[1]);
  if (res === null || res !== outcome) return null;
  return { targets: reads, text: last, values: `${showEV(a)} ${r[1]} ${showEV(b)}`, hit: outcome };
}
/** The comparison the recorded values actually make, when no branch event says which way it went. */
function replayedCompare(cond: string, ctx: Ctx, der: Set<string> | undefined, state: State): { targets: OpTarget[]; text: string; partial?: boolean; values?: string; hit?: boolean } | null {
  for (const outcome of [true, false]) {
    const fact = decideOne(cond, outcome, { state: ctx.state, fr: ctx.fr, reads: [] }, der, state);
    if (fact && !fact.partial) return fact;
  }
  return null;
}

function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, q = "", start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q && s[i - 1] !== "\\") q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim()).filter((x) => x.length > 0);
}
function argText(src: string, v: number, ctx: Ctx): string {
  const shown = Number.isInteger(v) ? String(v) : String(v);
  const bits = splitTop(src, "+");
  if (bits.length === 2) {
    const blank: Ctx = { state: ctx.state, fr: ctx.fr, reads: [] };
    const l = evalFull(bits[0], blank), r = evalFull(bits[1], blank);
    if (l?.kind === "num" && r?.kind === "num" && l.v + r.v === v) return `${src} = ${l.v} + ${r.v} = ${shown}`;
  }
  return `${src} is ${shown}`;
}
/** Assignment of min/max whose operands are numbers already on the frame. */
function selectionOf(text: string, ctx: Ctx): { name: string; fn: "max" | "min"; previous: number | null; result: number; detail: string } | null {
  let body = text.replace(/#.*$/, "").replace(/\/\/.*$/, "").trim();
  if (body.endsWith(";")) body = body.slice(0, -1).trim();
  const m = /^(?:(?:const|int|long|double|float|auto|var)\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*((?:Math\.|std::)?(max|min)\s*\([\s\S]*\))$/.exec(body);
  if (!m) return null;
  const name = m[1], call = m[2], fn = m[3] as "max" | "min";
  const open = call.indexOf("(");
  let depth = 0, inner = "";
  for (let i = open; i < call.length; i++) {
    if (call[i] === "(") { depth++; if (depth === 1) continue; }
    else if (call[i] === ")") { depth--; if (depth === 0) { inner = call.slice(open + 1, i); break; } }
  }
  const parts = splitArgs(inner);
  if (parts.length < 2) return null;
  const args: { src: string; v: number }[] = [];
  for (const src of parts) {
    const v = evalFull(src, { state: ctx.state, fr: ctx.fr, reads: [] });
    if (!v || v.kind !== "num" || !Number.isSafeInteger(v.v)) return null;
    args.push({ src, v: v.v });
  }
  const result = fn === "max" ? Math.max(...args.map((a) => a.v)) : Math.min(...args.map((a) => a.v));
  if (!Number.isSafeInteger(result)) return null;
  const frame = frameOf(ctx.state, ctx.fr);
  const previous = num(frame?.locals[name]);
  const detail = args.map((a) => argText(a.src, a.v, ctx)).join(", ");
  return { name, fn, previous: previous !== null && Number.isSafeInteger(previous) ? previous : null, result, detail };
}
/** Index: for each event i, the first store of each `fr:name` when scanning forward from i. */
function buildNextStoreIndex(events: IrEvent[]): Array<Map<string, number> | undefined> {
  const out: Array<Map<string, number> | undefined> = new Array(events.length);
  const frontier = new Map<number, Map<string, number>>();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.k === "line" || e.k === "frame.exit") {
      if (e.fr === undefined) continue;
      // Only line stops are queried. The map is handed over, never mutated again.
      if (e.k === "line") out[i] = frontier.get(e.fr);
      frontier.delete(e.fr);
    } else if (e.k === "var.set" && e.fr !== undefined) {
      const n = num(e.v);
      if (n === null) continue;
      let names = frontier.get(e.fr);
      if (!names) frontier.set(e.fr, (names = new Map()));
      names.set(e.name, n);
    }
  }
  return out;
}

/** Event indexes of the line stops whose statement the recording shows finishing. */
function completedLines(events: IrEvent[]): Set<number> {
  const done = new Set<number>();
  const open = new Map<number, number>();
  events.forEach((e, i) => {
    if (e.fr === undefined || (e.k !== "line" && e.k !== "frame.exit")) return;
    const at = open.get(e.fr);
    if (at !== undefined && (e.k === "line" || e.how === "return")) done.add(at);
    if (e.k === "line") open.set(e.fr, i);
    else open.delete(e.fr);
  });
  return done;
}

/** The next store of this name, before the next line, must equal the reconstructed result.
 * No store means the tracer omitted a write of the value already held, which only a
 * statement that finished can show. */
function storeAgrees(
  nextStoreAfter: Array<Map<string, number> | undefined>,
  ran: Set<number>,
  here: number,
  fr: number | undefined,
  name: string,
  result: number,
  previous: number | null,
): boolean {
  if (fr === undefined) return previous !== null && previous === result;
  const hit = nextStoreAfter[here]?.get(name);
  if (hit !== undefined) return hit === result;
  return ran.has(here) && previous !== null && previous === result;
}
/** A min/max assignment reconstructed from values already on the frame. */
export function explainAssignment(text: string, state: State, fr?: number): { name: string; result: number; sentence: string; kept: boolean } | null {
  const s = selectionOf(text, { state, fr, reads: [] });
  if (!s) return null;
  const kept = s.previous !== null && s.previous === s.result;
  const sentence = kept
    ? `${s.name} stays ${s.result}. ${s.detail}; ${s.fn} keeps ${s.result}.`
    : `${s.name} becomes ${s.result}${s.previous === null ? "" : ` (was ${s.previous})`}. ${s.detail}.`;
  return { name: s.name, result: s.result, sentence, kept };
}
function selectionNarration(s: { name: string; fn: "max" | "min"; previous: number | null; result: number; detail: string }): string {
  const kept = s.previous !== null && s.previous === s.result;
  const sentence = kept
    ? `${s.name} stays ${s.result}. ${s.detail}; ${s.fn} keeps ${s.result}.`
    : `${s.name} becomes ${s.result}${s.previous === null ? "" : ` (was ${s.previous})`}. ${s.detail}.`;
  return `selection ${kept ? "kept" : "updated"} ${sentence}`;
}
/** The middle clause of `for (init; condition; step)`, when the parentheses match. */
function cForCondition(text: string): string | null {
  if (!/^\s*for\s*\(/.test(text)) return null;
  const open = text.indexOf("(");
  let depth = 0, q = "";
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q && text[i - 1] !== "\\") q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) {
        const parts: string[] = [];
        let start = open + 1, d = 0, qq = "";
        const inside = text.slice(open + 1, i);
        for (let j = 0; j < inside.length; j++) {
          const ch = inside[j];
          if (qq) { if (ch === qq && inside[j - 1] !== "\\") qq = ""; continue; }
          if (ch === "'" || ch === '"') { qq = ch; continue; }
          if ("([{".includes(ch)) d++;
          else if (")]}".includes(ch)) d--;
          else if (ch === ";" && d === 0) { parts.push(inside.slice(start, j)); start = j + 1; }
        }
        parts.push(inside.slice(start));
        return parts.length === 3 ? parts[1].trim() : null;
      }
    }
  }
  return null;
}
/**
 * A loop line with no branch event (Java and C++ stop on the line). The sentence is
 * included only when the condition can be evaluated from values already stored.
 * Ordinary ``if``/``elif`` conditions must not be narrated as loops — ``conditionOf``
 * matches those forms too.
 */
export function explainLoopLine(text: string, state: State, fr?: number): string | null {
  if (!/^\s*(while|for)\b/.test(text)) return null;
  const cond = conditionOf(text) ?? cForCondition(text);
  if (!cond) return null;
  const held = evalCond(cond, { state, fr, reads: [] });
  if (held === null) return null;
  const flow = held ? "the loop continues" : "the loop ends";
  return `${cond.trim()} is ${held ? "true" : "false"}${comparedIn(cond, { state, fr, reads: [] })}, so ${flow}`;
}
/**
 * What a recorded branch did. `held` is the condition's result after Python's
 * jump polarity. The expression is included only when replay agrees with that result.
 */
export function explainBranch(text: string, held: boolean, state: State, fr?: number): string | null {
  const cond = conditionOf(text);
  if (!cond) return null;
  const loop = /^\s*(while|for)\b/.test(text);
  const flow = loop ? (held ? "the loop continues" : "the loop ends") : (held ? "this branch runs" : "this branch is skipped");
  const verdict = evalCond(cond, { state, fr, reads: [] });
  if (verdict === null || verdict !== held) return `The condition is ${held ? "true" : "false"}, so ${flow}`;
  return `${cond.trim()} is ${held ? "true" : "false"}${comparedIn(cond, { state, fr, reads: [] })}, so ${flow}`;
}
/** ` (0 < 1)`: what the two sides of a single comparison held, when that says more than the source does. */
function comparedIn(cond: string, ctx: Ctx): string {
  if (splitTop(cond, "and").length + splitTop(cond, "or").length + splitTop(cond, "&&").length + splitTop(cond, "||").length > 4) return "";
  const rel = splitRel(cond.trim());
  const a = rel && evalFull(rel[0], ctx), b = rel && evalFull(rel[2], ctx);
  if (!a || !b || a.kind === "ref" || b.kind === "ref" || a.kind === "none" || b.kind === "none") return "";
  const left = showEV(a), right = showEV(b);
  return left === rel![0].trim() && right === rel![2].trim() ? "" : ` (${left} ${rel![1]} ${right})`;
}
// No optional blanks beside the group: with them, a line of blanks costs its cube.
const ASSIGN_LHS = /^([^=]+?)(\+=|-=|\*=|\/\/=|=)(?!=)/;
/** Subscript loads on an executed line, resolved against replayed state. */
function scanReads(text: string, ctx: Ctx, reached?: string[]): { targets: OpTarget[]; conditional: boolean; strRead: boolean; touched: number[]; cut: boolean } {
  let body = text.replace(/#.*$/, "");
  const m = ASSIGN_LHS.exec(body);
  if (m && !/^\s*(if|elif|while|for|return)\b/.test(body)) body = body.slice(m[0].length);
  const fm = FOR_RE.exec(text);
  if (fm) body = fm[2];
  if (reached) body = reached.join("\n");
  const targets: OpTarget[] = [];
  let strRead = false;
  const re = /([A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)*)\[/g;
  let mm: RegExpExecArray | null;
  let looked = 0, cut = false;
  while ((mm = re.exec(body))) {
    if (++looked > MAX_LINE_SUBSCRIPTS) { cut = true; break; }
    // Resolve the complete subscript chain against this stop's snapshot.
    const start = mm.index;
    let depth = 0, end = -1;
    for (let i = start + mm[1].length; i < body.length; i++) {
      // Every start inside a deep nest reads the whole of the rest of it, so the cost is the depth's square.
      if (body[i] === "[") { if (++depth > 16) break; }
      else if (body[i] === "]") {
        depth--;
        if (depth === 0 && !/^\s*\[/.test(body.slice(i + 1))) { end = i; break; }
      }
    }
    if (end < 0) continue;
    // A plain store names the element without reading it; its index expressions
    // are still found, because the search resumes inside the brackets.
    if (/^\s*=(?!=)/.test(body.slice(end + 1))) continue;
    const expr = body.slice(start, end + 1);
    if (/:/.test(expr)) {
      // slice load: a read of the base container as a whole
      const base = evalFull(mm[1], { state: ctx.state, fr: ctx.fr, reads: [] });
      if (base?.kind === "ref") targets.push({ oid: base.oid });
      continue;
    }
    const c2: Ctx = { state: ctx.state, fr: ctx.fr, reads: [] };
    const base = evalFull(mm[1], c2);
    if (base?.kind === "str" && base.v.length >= 2) {
      strRead = true;
      const whole = evalFull(expr, c2);
      for (const t of c2.reads) if (t.oid === STR_CELL) targets.push(t);
      if (whole && c2.reads.every((t) => t.oid === STR_CELL)) re.lastIndex = end + 1;
      continue;
    }
    const whole = evalFull(expr, c2);
    for (const t of c2.reads) targets.push(t);
    // A chain that evaluated in full has read every subscript inside it: looking again from each
    // inner name would read them all once more, for every name, at every line.
    if (whole) re.lastIndex = end + 1;
  }
  // membership tests touch a container without a subscript
  const memb = /\bin\s+([A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)*)/g;
  const touched: number[] = [];
  if (!fm) while ((mm = memb.exec(body))) {
    const b = evalFull(mm[1], { state: ctx.state, fr: ctx.fr, reads: [] });
    if (b?.kind === "ref") touched.push(b.oid);
  }
  return { targets, conditional: /\b(and|or|if)\b/.test(body), strRead, touched, cut };
}

// --------------------------------------------------------------- classify
function classify(
  state: State, batches: Batch[], compares: CompareFact[], reads: ReadFact[], heapChecks: Map<number, HeapCheck[]>, restChecks: Map<number, HeapCheck[]>,
  recursion: number[], strIter: { seq: number }[], strRead: number[], selfRefAttrs: Map<string, Set<string>>, typeKey: (o?: ObjState) => string,
  touchedOids: Set<number>, rowJoin: Map<number, number>, nativeHeap: Set<number>, nativeQueue: Set<number>, nativeLookup: LookupFact[],
  events: IrEvent[], heapCalls: HeapNative[] = [], nativeSet: Set<number> = new Set(), limits: Set<string> = new Set(),
): Recognition {
  const structures: StructureLabel[] = [];
  const ops: SemanticOpV1[] = [];
  const objs = state.objects;
  // Many containers can hold one long container, so walking each holder's contents multiplies.
  let walked = 0;
  const canWalk = (items: number) => {
    if ((walked += items) <= MAX_RUN_ITEMS) return true;
    limits.add("The containers in this recording are too large to check for graphs and trees. Some may be drawn as plain lists or maps.");
    return false;
  };
  const size = (o: ObjState) => (o.kind === "dict" || o.kind === "object" ? o.entries.length : o.items.length);
  const byType = new Map<string, ObjState[]>();
  for (const o of objs.values()) {
    if (o.kind !== "object") continue;
    const tk = typeKey(o);
    const list = byType.get(tk);
    if (list) list.push(o);
    else byType.set(tk, [o]);
  }
  const mutsBy = new Map<number, Mut[]>();
  let uses: { byChange: Map<number, string>; lines: Map<string, Set<string>> } | undefined;
  /** The lines, "file:line", that ran in the functions that made these changes. */
  const ranWhere = (ms: readonly Mut[]): string[] => {
    if (!uses) {
      const byChange = new Map<number, string>(), lines = new Map<string, Set<string>>(), fnOf = new Map<number, string>();
      for (const e of events) {
        if (e.k === "frame.enter") fnOf.set(e.fr, `${e.fn.fid}:${e.fn.line}:${e.fn.name}`);
        if (e.k === "source" || !("loc" in e) || !e.loc) continue;
        const fn = fnOf.get((e as { fr?: number }).fr ?? -1) ?? "";
        (lines.get(fn) ?? lines.set(fn, new Set()).get(fn)!).add(`${e.loc.f}:${e.loc.l}`);
        if (e.k === "obj.mut") byChange.set(e.seq, fn);
      }
      uses = { byChange, lines };
    }
    return [...new Set(ms.map((m) => uses!.byChange.get(m.seq) ?? ""))].flatMap((fn) => [...(uses!.lines.get(fn) ?? [])]);
  };
  const mutBatch = new Map<number, Batch>();
  for (const b of batches) for (const m of b.muts) { (mutsBy.get(m.oid) ?? mutsBy.set(m.oid, []).get(m.oid)!).push(m); mutBatch.set(m.seq, b); }
  const readOids = new Set<number>();
  for (const r of reads) for (const t of r.targets) readOids.add(t.oid);
  for (const c of compares) for (const t of c.targets) readOids.add(t.oid);
  for (const t of touchedOids) readOids.add(t);
  for (const hit of nativeLookup) readOids.add(hit.oid);
  const label = (kind: StructureKind, oids: number[], confidence: number, evidence: number[], basis: Basis, why: string) =>
    structures.push({ kind, oids, p: "inferred", basis, confidence, evidence: evidence.slice(0, 64), why });

  // ---- swaps (needed for the heap rule)
  const swapPairs = new Map<number, [number, number][]>();
  const swapSeqs = new Set<number>();
  const swapOps: SemanticOpV1[] = [];
  for (const b of batches) {
    const byOid = new Map<number, Mut[]>();
    for (const m of b.muts) (byOid.get(m.oid) ?? byOid.set(m.oid, []).get(m.oid)!).push(m);
    for (const [oid, ms] of byOid) {
      for (const m of ms) {
        if (m.op === "swap" && typeof m.key === "number" && typeof m.key2 === "number") {
          swapSeqs.add(m.seq);
          (swapPairs.get(oid) ?? swapPairs.set(oid, []).get(oid)!).push([m.key, m.key2]);
          swapOps.push(op("swap", b, [m], 0.95, [{ oid, path: [m.key] }, { oid, path: [m.key2] }], "a recorded two-slot exchange"));
        }
      }
      const sets = ms.filter((m) => m.op === "set" && m.old && m.v);
      if (sets.length !== 2) continue;
      const [x, y] = sets;
      if (valueKey(x.v) === valueKey(y.old) && valueKey(y.v) === valueKey(x.old) && keyId(x.key) !== keyId(y.key)) {
        swapSeqs.add(x.seq); swapSeqs.add(y.seq);
        if (typeof x.key === "number" && typeof y.key === "number") (swapPairs.get(oid) ?? swapPairs.set(oid, []).get(oid)!).push([x.key, y.key]);
        swapOps.push(op("swap", b, [x, y], 0.95, [{ oid, path: [x.key as number | Value] }, { oid, path: [y.key as number | Value] }], "two writes on one line exchange the two values"));
      }
    }
    // the same field of two objects exchanged on one line
    const attrs = b.muts.filter((m) => m.op === "attr.set" && m.old && m.v && !swapSeqs.has(m.seq));
    // An exchange written on one line is a handful of stores; thousands on one line are not paired up.
    for (let i = 0; i < attrs.length && attrs.length <= 64; i++) for (let j = i + 1; j < attrs.length; j++) {
      const x = attrs[i], y = attrs[j];
      if (x.oid !== y.oid && keyId(x.key) === keyId(y.key) && valueKey(x.v) === valueKey(y.old) && valueKey(y.v) === valueKey(x.old)) {
        swapSeqs.add(x.seq); swapSeqs.add(y.seq);
        swapOps.push(op("swap", b, [x, y], 0.9, [{ oid: x.oid, path: [x.key as Value] }, { oid: y.oid, path: [y.key as Value] }], "one field of two objects exchanged on one line"));
      }
    }
  }

  // ---- linked node types
  const nodeType = new Map<string, "linked_list" | "tree">();
  const written = new SourceUse(events);
  for (const [tk, names] of selfRefAttrs) {
    const insts = byType.get(tk) ?? [];
    if (insts.length < 2) continue;
    // A second child this input never filled: the field is empty on every node, and the source puts nodes in it.
    if (names.size === 1) {
      const empty = insts[0].entries.flatMap(([k]) => (k.t === "str" && !names.has(k.v) ? [k.v] : []))
        .filter((f) => insts.every((o) => o.entries[entryAt(o, `s:${f}`)]?.[1].t === "none"));
      for (const f of written.nodeFields(insts[0].type.name, empty)) names.add(f);
    }
    const ns = [...names];
    if (ns.length === 1) { nodeType.set(tk, "linked_list"); continue; }
    // two fields that are mutual inverses (a.f = b  <=>  b.g = a) form a doubly linked list.
    // Read over the whole run: a node that was unlinked keeps its old pointers, so the
    // final state alone turns a busy list into a tree. A two-field tree never pairs up.
    let inversePair = false;
    if (ns.length === 2) {
      const held = new Map<string, number>(); // "oid.field" -> target
      const linked = new Set<number>(), paired = new Set<number>();
      const set = (oid: number, field: unknown, v: Value | undefined) => {
        const n = ns.indexOf(field as string);
        if (n < 0) return;
        if (!isRef(v)) { held.delete(`${oid}.${n}`); return; }
        held.set(`${oid}.${n}`, v.oid);
        linked.add(oid);
        if (held.get(`${v.oid}.${1 - n}`) === oid) paired.add(oid).add(v.oid);
      };
      const name = (k: unknown) => (typeof k === "object" && k !== null ? (k as { v?: unknown }).v : k);
      const writes = insts.flatMap((o) => (mutsBy.get(o.oid) ?? []).filter((m) => m.op === "attr.set")).sort((a, b) => a.seq - b.seq);
      for (const m of writes) set(m.oid, name(m.key), m.v);
      for (const o of insts) for (const [k, v] of o.entries) set(o.oid, name(k), v);
      inversePair = linked.size > 0 && [...linked].filter((oid) => paired.has(oid)).length / linked.size >= 0.8;
    }
    nodeType.set(tk, inversePair ? "linked_list" : "tree");
  }
  // nodes that reach their own kind through a container field (a dict or list of children): a tree
  // when every child hangs under exactly one parent; anything shared is left to the generic view
  const treeEdgeContainers = new Set<number>(); // child dicts/lists of tree nodes: tree edges, not a separate map
  {
    const parents = new Map<number, number>();
    const holders = new Map<string, Set<number>>();
    const conts = new Map<string, number[]>();
    for (const o of objs.values()) {
      if (o.kind !== "object") continue;
      const tk = typeKey(o);
      for (const [, v] of o.entries) {
        if (!isRef(v)) continue;
        const c = objs.get(v.oid);
        if (!c || !canWalk(size(c))) continue;
        const els = c.kind === "dict" ? c.entries.map((e) => e[1]) : c.kind === "list" || c.kind === "tuple" || c.kind === "set" ? c.items : [];
        for (const x of els) {
          if (!isRef(x)) continue;
          const t = objs.get(x.oid);
          if (!t || t.kind !== "object" || typeKey(t) !== tk) continue;
          parents.set(x.oid, (parents.get(x.oid) ?? 0) + 1);
          let h = holders.get(tk);
          if (!h) holders.set(tk, (h = new Set()));
          h.add(o.oid);
          const cl = conts.get(tk);
          if (!cl) conts.set(tk, [v.oid]);
          else if (cl.at(-1) !== v.oid) cl.push(v.oid);
        }
      }
    }
    for (const [tk, h] of holders) {
      if (nodeType.has(tk) || h.size < 2) continue;
      const shared = (byType.get(tk) ?? []).some((o) => (parents.get(o.oid) ?? 0) > 1);
      if (!shared) { nodeType.set(tk, "tree"); for (const c of conts.get(tk) ?? []) treeEdgeContainers.add(c); }
    }
  }
  const nodeOf = (oid: number) => { const o = objs.get(oid); return o && o.kind === "object" ? nodeType.get(typeKey(o)) : undefined; };
  const linkAttrs = (o: ObjState) => selfRefAttrs.get(typeKey(o)) ?? new Set<string>();
  for (const kind of ["linked_list", "tree"] as const) {
    const oids = [...objs.values()].filter((o) => nodeOf(o.oid) === kind).map((o) => o.oid);
    if (oids.length >= 2) {
      const ev = oids.flatMap((oid) => (mutsBy.get(oid) ?? []).filter((m) => m.op === "attr.set" && isRef(m.v)).map((m) => m.seq));
      label(kind, oids, 0.85, ev, "reconstructed", kind === "tree" ? "objects of one type link to several objects of their own type (directly, or through a dict/list of children)" : "objects of one type link to one object of their own type (or a mutual next/prev pair)");
      if (kind === "tree" && treeEdgeContainers.size) structures.at(-1)!.parts = [...treeEdgeContainers];
    }
  }

  // ---- matrices (list of row lists with cell access)
  const rowOf = new Map<number, { outer: number; row: number }>();
  const matrixOids: number[] = [];
  const cellReads = new Map<number, number[]>();
  for (const facts of [reads, compares]) for (const fact of facts) for (const t of fact.targets) {
    if (t.path?.length !== 2 || typeof t.path[1] !== "number") continue;
    if (!cellReads.has(t.oid)) cellReads.set(t.oid, [fact.seq]);
  }
  const rowFacts = new Map<number, { scalar: boolean; set: boolean; appended: boolean }>();
  const rowFact = (r: ObjState) => {
    let fact = rowFacts.get(r.oid);
    if (!fact) {
      const muts = mutsBy.get(r.oid) ?? [];
      rowFacts.set(r.oid, (fact = { scalar: r.items.every((x) => isScalar(x)), set: muts.some((m) => m.op === "set"), appended: muts.some((m) => m.op === "append" || m.op === "insert") }));
    }
    return fact;
  };
  for (const o of objs.values()) {
    if (o.kind !== "list" || o.items.length < 2 || !o.items.every(isRef)) continue;
    const rows = o.items.map((v) => objs.get((v as { oid: number }).oid));
    if (!rows.every((r) => r && r.kind === "list" && rowFact(r).scalar)) continue;
    const rowSet = rows.some((r) => rowFact(r!).set);
    const lens = new Set(rows.map((r) => r!.items.length));
    const outerGrows = (mutsBy.get(o.oid) ?? []).some((m) => m.op === "append" || m.op === "insert" || m.op === "extend");
    const rectangular = rows.length >= 3 && lens.size === 1 && [...lens][0] >= 3 && !outerGrows;
    const rowsAppended = rows.some((r) => rowFact(r!).appended);
    if (((rowSet || cellReads.has(o.oid)) && !rowsAppended) || rectangular) {
      matrixOids.push(o.oid);
      rows.forEach((r, i) => rowOf.set(r!.oid, { outer: o.oid, row: i }));
    }
  }
  // ---- graphs and dict trees
  const graphNodes = new Set<string>();
  const graphOids: number[] = [];
  const childLists = new Set<number>();
  let graphForm: "edge list" | "adjacency matrix" | undefined;
  // What the program calls each object, and the source it ran: rows are neighbours only if used so.
  const calledBy = new Map<number, Set<string>>();
  const calls = new Set<string>();
  const at = new Set<string>(); // "file:line" of every line that ran
  const callIt = (name: string, v: Value) => {
    if (!isRef(v)) return;
    (calledBy.get(v.oid) ?? calledBy.set(v.oid, new Set()).get(v.oid)!).add(name);
  };
  for (const e of events) {
    if (e.k === "var.set") callIt(e.name, e.v);
    else if (e.k === "frame.enter") { calls.add(e.fn.name); for (const a of e.args ?? []) callIt(a.name, a.v); }
    else if (e.k === "line") at.add(`${e.loc.f}:${e.loc.l}`);
  }
  for (const o of objs.values()) if (o.kind === "object") for (const [k, v] of o.entries) if (k.t === "str") callIt(k.v, v);
  // The whole program, for the definitions of its functions: a C++ or Java signature is never executed.
  // A recording with no line stops cannot say which lines ran; its source is all there is.
  // Read only if some list could be a graph.
  let read: Program | undefined;
  let ranOnly: Program | undefined; // without the unrun statements inside a loop, for what proves a graph
  const program = (strict = false) => {
    if (strict ? ranOnly : read) return (strict ? ranOnly : read)!;
    const files: { lines: string[]; lang?: string }[] = [];
    const ran = new Set<number>();
    let before = 0;
    for (const e of events) {
      if (e.k !== "source") continue;
      const lines = (e.text ?? "").split(/\r?\n/);
      files.push({ lines, lang: e.lang });
      const own = new Set<number>();
      for (let i = 0; i < lines.length; i++) if (at.has(`${e.fid}:${i + 1}`)) own.add(i);
      for (const i of strict ? own : withLoopBodies(lines, own, e.lang)) ran.add(before + i);
      before += lines.length;
    }
    const made = new Program(files, calls, at.size ? ran : undefined);
    if (strict) ranOnly = made; else read = made;
    return made;
  };
  for (const o of objs.values()) {
    if (o.kind !== "dict" || !o.entries.length) continue;
    const nbrs: string[][] = [];
    let ok = true;
    for (const [, v] of o.entries) {
      if (!isRef(v)) { ok = false; break; }
      const c = objs.get(v.oid);
      if (!c || !canWalk(size(c))) { ok = false; break; }
      if (c.kind === "dict") nbrs.push(c.entries.map((e) => valueKey(e[0])));
      else if (c.kind === "list" || c.kind === "tuple" || c.kind === "set") {
        nbrs.push(c.items.map((x) => {
          if (isScalar(x)) return valueKey(x);
          if (isRef(x)) { const t = objs.get(x.oid); if (t && (t.kind === "tuple" ? t.items.length >= 2 : t.kind === "list" && t.items.length === 2 && t.items.every(isScalar)) && isScalar(t.items[0])) return valueKey(t.items[0]); }
          return "\u0000";
        }));
      } else { ok = false; break; }
    }
    if (!ok) continue;
    const keys = new Set(o.entries.map((e) => valueKey(e[0])));
    const all = nbrs.flat();
    if (all.includes("\u0000")) continue;
    // A map from a key to a list of values is a grouping until the program says the values are keys:
    // departments to amounts, and words to their anagrams, have this shape too. Use decides, whatever
    // the input made of the keys, so that one program is one kind on every input.
    const inKeys = all.some((x) => keys.has(x));
    const names = calledBy.get(o.oid) ?? new Set<string>();
    let graphed = rowsAreNeighbours(names, program());
    // Rows that are only filled, with values no key ever matches, group things.
    if (graphed && all.length && !inKeys && rowsAreOnlyBuilt(names, program())) graphed = false;
    // Source that never picks a row says nothing either way. Then only links that all go both ways do.
    if (!graphed && !rowsArePicked(names, program())) graphed = mutualLinks(o, nbrs);
    if (!graphed) continue;
    for (const [, v] of o.entries) childLists.add((v as { oid: number }).oid);
    graphOids.push(o.oid);
    for (const k of keys) graphNodes.add(k);
    for (const x of all) graphNodes.add(x);
  }
  // An array of adjacency rows: position i holds the edges that leave i.
  // A row is a list of neighbour ids, or of pairs whose endpoint is an index of the same array.
  const adjacencyRows = (builtOnly: boolean): void => {
    if (graphOids.length) return;
    let best: { oid: number; rows: number[]; edges: number } | null = null;
    for (const o of objs.values()) {
      if (o.kind !== "list" || !o.items.length || !o.items.some(isRef)) continue;
      if (builtOnly && !o.items.some((v) => isRef(v) && mutsBy.has(v.oid))) continue;
      const rowOids: number[] = [];
      const lengths: number[] = [];
      let edges = 0;
      let hits = 0;
      let pairs = 0;
      for (const v of o.items) {
        if (!isRef(v)) continue;
        const row = objs.get(v.oid);
        if (!row || (row.kind !== "list" && row.kind !== "tuple") || !canWalk(row.items.length)) continue;
        rowOids.push(row.oid);
        lengths.push(row.items.length);
        for (const it of row.items) {
          const ends = pairEnds(it, objs);
          if (!ends) continue;
          edges++;
          if (ends.length === 2) pairs++;
          if (ends.some((n) => n >= 0 && n < o.items.length)) hits++;
        }
      }
      // What the program does with a row decides. Shape and count only rule rows out, so that a graph
      // is one on a two-vertex input as on a large one, and on a cycle as on a star. Rows all of one
      // length with bare values read as a table too: there every value has to name a row.
      // A run whose input has no edges leaves every row empty: the program still says what they are.
      const table = new Set(lengths).size === 1 && pairs / Math.max(1, edges) < 0.5;
      const bare = lengths.every((n) => n === 0);
      if (rowOids.length === o.items.length && (bare || (o.items.length > 1 && edges >= 1 && (table ? hits === edges : hits / edges >= 0.5))) && rowsAreNeighbours(calledBy.get(o.oid) ?? new Set(), program())) {
        if (!best || edges > best.edges) best = { oid: o.oid, rows: rowOids, edges };
      }
    }
    if (best) {
      graphOids.push(best.oid);
      for (const id of best.rows) childLists.add(id);
      const o = objs.get(best.oid)!;
      for (let i = 0; i < o.items.length; i++) graphNodes.add(`i:${i}`);
    }
  };
  // Neighbour rows the program built itself are its graph; a pair list it was
  // only handed is not drawn over them.
  adjacencyRows(true);
  // A parent table and a lookup table are written alike. The run says which this one was: it was
  // stepped along, or the function that found two roots read it before they were joined.
  const followed = new Followed(events);
  let tables: Map<string, number[]> | undefined; // name -> the lists and maps called that
  const tablesCalled = (name: string) => {
    if (!tables) {
      tables = new Map();
      for (const [oid, names] of calledBy) {
        const kind = objs.get(oid)?.kind;
        if (kind === "list" || kind === "dict") for (const n of names) {
          const at = tables.get(n) ?? tables.set(n, []).get(n)!;
          if (at.length < 16) at.push(oid);
        }
      }
    }
    return tables.get(name) ?? [];
  };
  // The table has to be the one these records went into, not another that happens to share its name:
  // one record's end stored at the other or, for two roots joined, one vertex stored at another.
  const borneOut = (use: EdgeUse, ends: Value[][]) => {
    let vertices: Set<string> | undefined;
    const names = (oid: number) => [...calledBy.get(oid)!].sort();
    const holdsRecord = (oid: number) => {
      const written = followed.writes(oid);
      return ends.some(([a, b]) => written.has(pair(valueKey(a), valueKey(b))) || written.has(pair(valueKey(b), valueKey(a))));
    };
    const joinsVertices = (oid: number) => {
      const known = (vertices ??= new Set(ends.flat().map((v) => valueKey(v))));
      for (const write of followed.writes(oid)) { const [at, value] = write.split("\0"); if (at !== value && known.has(at) && known.has(value)) return true; }
      return false;
    };
    return use.stored.some((table) => tablesCalled(table).some((oid) => holdsRecord(oid) && followed.along(oid, names(oid)))) ||
      use.joined.some(({ table, finds }) => tablesCalled(table).some((oid) => {
        if (!joinsVertices(oid)) return false;
        const readers = followed.readers(oid, names(oid));
        return finds.some((find) => readers.has(find)) || followed.along(oid, names(oid));
      }));
  };
  // edge list: >= 3 unmutated records with two same-typed node fields, and a node-indexed container that is written
  const writtenLists = [...objs.values()].filter((o) => o.kind === "list" && (mutsBy.get(o.oid) ?? []).some((m) => m.op === "set" || m.op === "replace")); // a C++ vector write may arrive as a whole-list replace
  // A table with room for every id the records name. An isolated highest vertex, or ids from 1, leave room over.
  const largest = writtenLists.reduce((n, w) => Math.max(n, w.items.length), 0);
  for (const o of objs.values()) {
    if (graphOids.length || o.kind !== "list" || !o.items.length || !o.items.every(isRef) || mutsBy.has(o.oid)) continue;
    const recs = o.items.map((v) => objs.get((v as { oid: number }).oid));
    if (!recs.every((r) => r && (r.kind === "dict" || r.kind === "tuple" || r.kind === "list") && (r.kind === "dict" ? r.entries.length : r.items.length) >= 2 && (r.kind === "dict" ? r.entries.length : r.items.length) <= 3)) continue;
    const vals = (r: ObjState) => (r.kind === "dict" ? r.entries.map((e) => e[1]) : r.items);
    const ends = recs.map((r) => vals(r!).slice(0, 2));
    if (!ends.every((e) => e.every((x) => x.t === "int"))) continue;
    const ids = ends.flat().map((x) => num(x)!);
    let low = Infinity, n = 0;
    for (const id of ids) { low = Math.min(low, id); n = Math.max(n, id + 1); }
    if (low < 0 || n > largest) continue;
    // Edges all have the same fields, and the program has to use two of them as ends.
    if (new Set(recs.map((r) => vals(r!).length)).size > 1) continue;
    const use = edgeUse(calledBy.get(o.oid) ?? new Set(), program(true));
    if (!use.stated && !borneOut(use, ends)) continue;
    graphOids.push(o.oid);
    graphForm = "edge list";
    for (let i = 0; i < n; i++) graphNodes.add(`i:${i}`);
  }
  // adjacency matrix: square, unmutated, zero diagonal, read; plus a written matrix of the same size
  for (const o of objs.values()) {
    if (graphOids.length || o.kind !== "list" || o.items.length < 3 || !o.items.every(isRef) || mutsBy.has(o.oid)) continue;
    const rows = o.items.map((v) => objs.get((v as { oid: number }).oid));
    const n = rows.length;
    if (!canWalk(n * n)) continue;
    if (!rows.every((r) => r && r.kind === "list" && r.items.length === n && r.items.every((x) => num(x) !== null)) ) continue;
    if (!rows.every((r, i) => num(r!.items[i]) === 0) || rows.some((r) => (mutsBy.get(r!.oid) ?? []).length)) continue;
    if (!matrixOids.some((m) => m !== o.oid && objs.get(m)!.items.length === n)) continue;
    graphOids.push(o.oid);
    graphForm = "adjacency matrix";
    for (let i = 0; i < n; i++) graphNodes.add(`i:${i}`);
  }
  adjacencyRows(false);
  // Rows that never hold a link name no vertex, so the graph is read from how the program uses them:
  // n empty rows, a table of the same size that the program writes, and a work list that has vertex
  // numbers removed from it. That is a traversal of a graph with vertices and no edges.
  if (!graphOids.length) {
    let snapshots: Map<number, Value[]> | undefined;
    /** Every item any snapshot of a list recorded, gathered once however many lists are asked about. */
    const everHeld = (id: number): Value[] => {
      if (!snapshots) {
        snapshots = new Map();
        for (const e of events) {
          if (!((e.k === "obj.new" || e.k === "obj.mut") && e.snap?.items)) continue;
          let all = snapshots.get(e.oid);
          if (!all) snapshots.set(e.oid, (all = []));
          for (const v of e.snap.items) all.push(v);
        }
      }
      return snapshots.get(id) ?? [];
    };
    const plainSizes = new Set(writtenLists.filter((w) => !w.items.some(isRef)).map((w) => w.items.length));
    for (const o of objs.values()) {
      if (o.kind !== "list" || o.items.length < 2 || !o.items.every(isRef) || childLists.has(o.oid) || rowOf.has(o.oid)) continue;
      const n = o.items.length;
      const rows = o.items.map((v) => objs.get((v as { oid: number }).oid));
      if (!rows.every((r) => r && r.kind === "list" && r.items.length === 0 && !(mutsBy.get(r.oid) ?? []).length)) continue;
      if (!plainSizes.has(n)) continue;
      // And the program reads one of these rows at a vertex it took: without that the three are unrelated.
      if (!rowsAreWalked(calledBy.get(o.oid) ?? new Set(), program())) continue;
      const worklist = [...mutsBy].some(([id, ms]) => {
        const f = objs.get(id);
        if (!f || f.kind !== "list" || id === o.oid || f.items.some(isRef)) return false;
        const removed = ms.filter((m) => (m.lenAfter ?? Infinity) < m.lenBefore || m.op === "pop" || m.op === "delete");
        if (!removed.length) return false;
        // What it ever held: a whole-list replacement records the list after it, not the element it moved.
        const held = [...f.items, ...everHeld(id), ...ms.flatMap((m) => [m.v, m.old])].filter((x): x is Value => !!x && typeof x === "object" && "t" in x).map((x) => num(x));
        return held.length > 0 && held.every((x) => x !== null && Number.isInteger(x) && x >= 0 && x < n);
      });
      if (!worklist) continue;
      graphOids.push(o.oid);
      for (const id of o.items) childLists.add((id as { oid: number }).oid);
      for (let i = 0; i < n; i++) graphNodes.add(`i:${i}`);
      break;
    }
  }
  // Neighbour lists of one length (a cycle, a complete graph) have the shape of a table, and are not one.
  if (graphForm === undefined) for (const id of graphOids) {
    const at = matrixOids.indexOf(id);
    if (at < 0) continue;
    matrixOids.splice(at, 1);
    for (const v of objs.get(id)!.items) if (isRef(v)) rowOf.delete(v.oid);
  }
  if (matrixOids.length) label("matrix", matrixOids, 0.85, matrixOids.flatMap((m) => [...(cellReads.get(m) ?? []), ...(mutsBy.get(m) ?? []).map((x) => x.seq)]), "reconstructed", "nested scalar rows with a table shape or indexed cell access");
  const hasGraph = graphOids.length > 0;
  // The wording is read back by the layout: the three forms are drawn differently.
  if (hasGraph) label("graph", graphOids, 0.8, [], "reconstructed",
    graphForm === "edge list" ? "an edge list: each record names two nodes"
    : graphForm === "adjacency matrix" ? "an adjacency matrix: a non-zero cell joins its row and column"
    : "an adjacency structure whose entries name its own nodes");

  // ---- container roles (stack / queue / heap)
  const role = new Map<number, "stack" | "queue" | "heap">();
  const frontStacks = new Set<number>();
  for (const [oid, ms] of mutsBy) {
    const o = objs.get(oid);
    if (!o || o.kind !== "list" || rowOf.has(oid) || childLists.has(oid)) continue;
    // A recorded heapq call wins over a FIFO reading of the same before/after diff.
    if (nativeHeap.has(oid)) { role.set(oid, "heap"); continue; }
    if (nativeQueue.has(oid)) { role.set(oid, "queue"); continue; }
    // The container's own type says so (``std::stack``, ``java.util.Stack``,
    // ``java.util.ArrayDeque``), whatever one line did to it.
    // Do not match ``priority_queue`` here — that stays a heap via native/heuristic paths.
    const declared = o.type?.name?.toLowerCase() ?? "";
    const declaredLeaf = declared.includes(".") ? declared.slice(declared.lastIndexOf(".") + 1) : declared;
    if (declaredLeaf === "stack") { role.set(oid, "stack"); continue; }
    if (declaredLeaf === "queue" || declaredLeaf === "deque" || declaredLeaf === "arraydeque") {
      // The type allows both ends. The calls the program writes say which it uses, on every input.
      const used = written.ends(calledBy.get(oid) ?? [], ranWhere(ms));
      if (used) {
        role.set(oid, used === "queue" ? "queue" : "stack");
        if (used === "front stack") frontStacks.add(oid);
        continue;
      }
      // Otherwise what the program did says which. One
      // and the same end for adding and removing is a stack.
      const added = ms.filter((m) => m.atFront !== undefined && ((m.lenAfter ?? 0) > m.lenBefore || m.op === "append" || m.op === "insert"));
      const removed = ms.filter((m) => m.atFront !== undefined && ((m.lenAfter ?? Infinity) < m.lenBefore || m.op === "pop" || m.op === "delete"));
      const ends = new Set([...added, ...removed].map((m) => m.atFront));
      if (added.length && removed.length && ends.size === 1) {
        role.set(oid, "stack");
        if (ends.has(true)) frontStacks.add(oid);
        continue;
      }
      role.set(oid, "queue");
      continue;
    }
    const adds = ms.filter((m) => m.op === "append" || m.op === "insert" || (m.op === "replace" && (m.lenAfter ?? 0) > m.lenBefore));
    const rems = ms.filter((m) => m.op === "pop" || m.op === "delete" || (m.op === "replace" && (m.lenAfter ?? Infinity) < m.lenBefore));
    const hc0 = heapChecks.get(oid) ?? [];
    const rest = restChecks.get(oid) ?? [];
    const hc = rest.length >= 2 ? rest : hc0;
    const pairs = swapPairs.get(oid) ?? [];
    // parent/child index pairs (0- or 1-based), counted only when not adjacent so
    // that neighbour swaps at small indices cannot look like heap moves
    const rel0 = (p: number, c: number) => c === 2 * p + 1 || c === 2 * p + 2;
    const rel1 = (p: number, c: number) => p > 0 && (c === 2 * p || c === 2 * p + 1);
    const far = pairs.map(([a, b]) => (a < b ? [a, b] : [b, a])).filter(([p, c]) => c - p >= 2);
    const pc = Math.max(far.filter(([p, c]) => rel0(p, c)).length, far.filter(([p, c]) => rel1(p, c)).length);
    // sift chains: the next parent/child swap continues from the previous child (down) or parent (up)
    let chain = 0;
    for (const rel of [rel0, rel1]) {
      let links = 0;
      const pcs = pairs.map(([a, b]) => (a < b ? [a, b] : [b, a])).filter(([p, c]) => rel(p, c));
      for (let i = 1; i < pcs.length; i++) if (pcs[i][0] === pcs[i - 1][1] || pcs[i][1] === pcs[i - 1][0]) links++;
      chain = Math.max(chain, links);
    }
    // heap order after (nearly) every change, in one orientation and one indexing
    const share = (f: (h: HeapCheck) => boolean) => hc.filter(f).length / Math.max(1, hc.length);
    const orient = ([(h: HeapCheck) => h.minOk, (h: HeapCheck) => h.maxOk, (h: HeapCheck) => h.min1, (h: HeapCheck) => h.max1] as const)
      .reduce((best, f) => (share(f) > share(best) ? f : best));
    const invAlways = hc.length >= 2 && share(orient) >= 0.9;
    const unsortedHeap = hc.some((h) => h.len >= 3 && !h.sorted && orient(h));
    // A replace that carries an inferred end/front key is still a plain end op.
    // Unkeyed replace/set mid-list writes are not.
    const plainEnds = adds.every((m) => m.op === "append" || m.key === m.lenBefore) &&
      (rems.every((m) => m.key === m.lenBefore - 1) || rems.every((m) => m.key === 0)) &&
      !ms.some((m) => m.op === "set" || (m.op === "replace" && m.key === undefined));
    const pcOk = pc >= 2 && chain >= 2 && pc / Math.max(1, far.length) >= 0.5 && (hc.length ? unsortedHeap : pc >= 3);
    // Heap needs parent/child swaps (pcOk) or a sift-like invariant that is NOT
    // explainable as plain end traffic. FIFO rotate via front-replace+append must
    // not become a heap just because the values happen to stay heap-ordered.
    // A heap gains and loses one element at a time; a row cleared or replaced whole is something else.
    const single = [...adds, ...rems].every((m) => m.op !== "replace" || Math.abs((m.lenAfter ?? m.lenBefore) - m.lenBefore) === 1);
    if (pcOk || (adds.length >= 1 && rems.length >= 1 && single && invAlways && unsortedHeap && !plainEnds)) { role.set(oid, "heap"); continue; }
    // One decisive front/back removal is enough when paired with opposite-end adds
    // (a short ring rotate may only show two FIFO cycles).
    if (adds.length < 1 || rems.length < 1) continue;
    const atEndAdd = adds.every((m) => m.op === "append" || m.key === m.lenBefore);
    const atEndRem = rems.every((m) => m.key === m.lenBefore - 1);
    const atFrontRem = rems.every((m) => m.key === 0);
    const atFrontAdd = adds.every((m) => m.key === 0);
    const decisive = rems.some((m) => m.lenBefore >= 2);
    if (!decisive) {
      // Never two elements at once: both ends are the same place, and only the calls say which was meant.
      const used = written.ends(calledBy.get(oid) ?? [], ranWhere(ms));
      if (used === "stack" && atEndAdd && atEndRem) role.set(oid, "stack");
      else if (used === "queue" && atEndAdd && atFrontRem) role.set(oid, "queue");
      continue;
    }
    if (atEndAdd && atEndRem && !atFrontRem) role.set(oid, "stack");
    else if (atEndAdd && atFrontRem && !atEndRem) role.set(oid, "queue");
    else if (atFrontAdd && atEndRem && !atFrontRem) role.set(oid, "queue");
    else if (atEndAdd && atEndRem && atFrontRem) {
      // every removal happened at both ends at once (length 1): undecidable
    }
  }
  // Read back by the layout, which has to know which end is the top.
  if (frontStacks.size) label("stack", [...frontStacks], 0.85, [], "reconstructed", "elements are added and removed only at the front, which is the top");
  for (const r of ["stack", "queue", "heap"] as const) {
    const oids = [...role].filter(([k, v]) => v === r && !frontStacks.has(k)).map(([k]) => k);
    if (oids.length) label(r, oids, r === "heap" ? 0.75 : 0.85, oids.flatMap((o) => (mutsBy.get(o) ?? []).map((m) => m.seq)), "reconstructed",
      r === "stack" ? "elements are added and removed only at the same end (LIFO)" : r === "queue" ? "elements are added at one end and removed at the other (FIFO)" : "the list keeps the binary-heap order (parent/child swaps or the invariant after every change)");
  }

  // ---- relax containers and visit flags
  const relaxOid = new Set<number>();
  const flagOid = new Set<number>();
  if (hasGraph) {
    const adjacencies = new Set(graphOids);
    for (const [oid, ms] of mutsBy) {
      const o = objs.get(oid);
      if (!o || role.has(oid) || adjacencies.has(oid) || childLists.has(oid)) continue;
      const keyed = o.kind === "dict" ? o.entries.length > 0 && o.entries.every((e) => graphNodes.has(valueKey(e[0])))
        : o.kind === "list" ? graphNodes.has(`i:${o.items.length - 1}`) && !graphNodes.has(`i:${o.items.length}`) : false;
      if (!keyed) continue;
      const writes = ms.filter((m) => m.op === "set");
      if (!writes.length) continue;
      const numericW = writes.every((m) => num(m.v) !== null && m.v!.t !== "bool");
      const overwrites = writes.filter((m) => m.old !== undefined || (o.kind === "dict" && m.existed));
      const decreasing = overwrites.every((m) => { const a = num(m.old), b = num(m.v); return a !== null && b !== null && b < a; });
      if (numericW && decreasing && writes.some((m) => m.old === undefined || num(m.old) === Infinity || overwrites.length > 0)) relaxOid.add(oid);
      else if (writes.every((m) => m.v?.t === "bool" || (m.v?.t === "int" && (m.old === undefined || (num(m.old) ?? 0) < 0)))) flagOid.add(oid);
    }
  }
  // A grid of flags is read as "visited" only when no row of it is ever cleared: a
  // table that is also reset (constraint tables of a backtracking search) is not
  // evidence of visiting anything, and the writes stay plain cell writes.
  const boolGrid = new Set<number>();
  const clears = new Set<number>();
  for (const [row, { outer }] of rowOf) {
    const ms = mutsBy.get(row) ?? [];
    if (ms.length && ms.every((m) => m.op === "set" && m.v?.t === "bool" && m.v.v === true && m.old?.t === "bool")) boolGrid.add(outer);
    else if (ms.some((m) => m.op === "set" && m.v?.t === "bool" && m.v.v === false)) clears.add(outer);
  }
  for (const outer of clears) boolGrid.delete(outer);

  // A heapq call's list edits are the library moving storage. The value a pop
  // returns is the head recorded when the call began, not the slot that was
  // deleted to make room. Those edits become one operation.
  const internal = new Set<number>();
  const libraryOps: SemanticOpV1[] = [];
  for (const c of heapCalls) {
    for (const s of c.muts) internal.add(s);
    const seq = c.muts.length ? c.muts.reduce((a, b) => Math.max(a, b)) : c.seq;
    const kind = heapCallKind(c.fn);
    const facing = c.facing || "heap";
    if (kind === "pop" && c.root) {
      libraryOps.push({ op: "pop", p: "inferred", basis: "reconstructed", confidence: 0.95, evidence: [c.seq, seq], targets: [{ oid: c.oid }], seq, structure: "heap",
        why: `extracted ${briefValue(c.root)} from a ${facing}; the value is the head of the list when the call began` });
    } else if (kind === "build") {
      libraryOps.push({ op: "write", p: "inferred", basis: "reconstructed", confidence: 0.9, evidence: [c.seq, seq], targets: [{ oid: c.oid }], seq, structure: "heap",
        why: "the list is arranged into a min-heap" });
    } else if (kind === "push") {
      libraryOps.push({ op: "push", p: "inferred", basis: "reconstructed", confidence: 0.9, evidence: [c.seq, seq], targets: [{ oid: c.oid }], seq, structure: "heap",
        why: `an element is inserted into a ${facing}; the internal rearrangement is not observed` });
    }
  }

  // ---- op emission per mutation
  for (const s of swapOps) if (!s.evidence.some((seq) => internal.has(seq))) ops.push(s);
  for (const b of batches) {
    for (const m of b.muts) {
      if (swapSeqs.has(m.seq)) continue;
      const o = objs.get(m.oid);
      if (!o) continue;
      if (internal.has(m.seq)) continue;
      const tgt: OpTarget = { oid: m.oid, path: m.key !== undefined ? [m.key] : undefined };
      const r = role.get(m.oid);
      if (o.kind === "object") {
        if (m.op !== "attr.set") continue;
        const name = m.key && (m.key as Value).t === "str" ? ((m.key as Value) as { v: string }).v : "";
        if (nodeOf(m.oid) && linkAttrs(o).has(name)) {
          if (isRef(m.v) && nodeOf(m.v.oid)) ops.push(op("link", b, [m], 0.9, [tgt, { oid: m.v.oid }], "a node field now points to another node of its type"));
          else if (m.v?.t === "none" && isRef(m.old)) ops.push(op("unlink", b, [m], 0.9, [tgt, { oid: m.old.oid }], "a node field that pointed to a node is cleared"));
        } else if (m.existed && m.v && !isRef(m.v) && m.old !== undefined && !isRef(m.old)) {
          ops.push(op("write", b, [m], 0.85, [tgt], "an existing data field is overwritten"));
        }
        continue;
      }
      if (o.kind === "set" || o.kind === "frozenset") {
        if (m.op === "insert") {
          if (hasGraph && m.v && graphNodes.has(valueKey(m.v))) ops.push(op("visit", b, [m], 0.75, [{ oid: m.oid, path: [m.v] }], "a graph node is added to a set"));
          else ops.push(op("insert", b, [m], 0.9, [{ oid: m.oid, path: m.v ? [m.v] : undefined }], "an element is added to a set"));
        } else if (m.op === "delete" || m.op === "pop") {
          const gone = m.old ?? (typeof m.key === "object" ? m.key : undefined);
          ops.push(op("delete", b, [m], 0.9, [{ oid: m.oid, path: gone ? [gone] : undefined }], "an element leaves a set"));
        }
        continue;
      }
      if (o.kind === "dict") {
        if (m.op === "set") {
          // C++ `m[k] = v` can be seen twice on its line: the key with an empty value, then the value.
          // Both states were real; together they are one insert, told where the value is.
          // (Looked for among the few writes one line makes; a batch of thousands is not searched pair by pair.)
          const empty = (x: Mut) => b.muts.length <= 64 && x.op === "set" && !x.existed && x.v?.t === "none";
          const same = (x: Mut) => x.oid === m.oid && x.op === "set" && x.key !== undefined && m.key !== undefined && keyId(x.key) === keyId(m.key);
          if (empty(m) && b.muts.some((x) => x.seq > m.seq && same(x))) continue;
          const first = b.muts.find((x) => x.seq < m.seq && same(x) && empty(x));
          if (first) ops.push({ ...op("insert", b, [first, m], 0.9, [tgt], "a new key is added"), seq: m.seq });
          else if (relaxOid.has(m.oid)) ops.push(op("relax", b, [m], 0.75, [tgt], "a node's numeric estimate is set lower"));
          else if (flagOid.has(m.oid)) ops.push(op("visit", b, [m], 0.7, [tgt], "a node is marked in a node-keyed flag map"));
          else if (!m.existed) ops.push(op("insert", b, [m], 0.9, [tgt], "a new key is added"));
          else ops.push(op("write", b, [m], 0.9, [tgt], "an existing key is overwritten"));
        } else if (m.op === "delete" || m.op === "pop") ops.push(op("delete", b, [m], 0.9, [tgt], "a key is removed"));
        else if (m.op === "replace" || m.op === "clear") ops.push(op("write", b, [m], 0.6, [{ oid: m.oid }], "the dict contents are replaced"));
        continue;
      }
      if (o.kind !== "list") continue;
      if (nativeSet.has(m.oid) && m.op === "replace" && m.lenAfter !== undefined && m.lenAfter !== m.lenBefore) {
        const grow = m.lenAfter > m.lenBefore;
        ops.push({ ...op(grow ? "insert" : "delete", b, [m], 0.9, [{ oid: m.oid }], grow ? "an element is added to a set" : "an element leaves a set"), structure: "set" });
        continue;
      }
      const adds = m.op === "append" || m.op === "insert" || m.op === "extend";
      const rems = m.op === "pop" || m.op === "delete";
      if (r === "heap" && (adds || rems)) {
        const mined = nativeHeap.has(m.oid);
        const which = mined ? "min-heap" : "heap";
        ops.push({ ...op(adds ? "push" : "pop", b, [m], 0.75, [tgt],
          adds ? `an element is inserted into a ${which}; the internal rearrangement is not observed` : `an element is removed from a ${which}; the internal rearrangement is not observed`), structure: "heap" });
        continue;
      }
      if (adds) {
        if (r === "stack") ops.push(op("push", b, [m], 0.85, [tgt], "added at the end of a LIFO list"));
        else if (r === "queue") ops.push(op("enqueue", b, [m], 0.85, [tgt], `added at ${endOf(m)} of a FIFO list`));
        else ops.push(op("insert", b, [m], 0.9, [tgt], "an element is added to a list"));
        continue;
      }
      if (rems) {
        if (r === "stack") ops.push(op("pop", b, [m], 0.85, [tgt], "removed from the end of a LIFO list"));
        else if (r === "queue") ops.push(op("dequeue", b, [m], 0.85, [tgt], `removed from ${endOf(m)} of a FIFO list`));
        else ops.push(op("delete", b, [m], 0.9, [tgt], "an element is removed from a list"));
        continue;
      }
      if (m.op === "swap") {
        ops.push(op("swap", b, [m], 0.95, [tgt, { oid: m.oid, path: [m.key2 as number | Value] }], "a recorded two-slot exchange"));
        continue;
      }
      if (m.op === "set") {
        const cell0 = rowOf.get(m.oid);
        const cell = cell0 && (rowJoin.get(m.oid) ?? Infinity) < m.seq ? cell0 : undefined;
        if (cell) {
          const t2: OpTarget = { oid: cell.outer, path: [cell.row, m.key as number] };
          if (boolGrid.has(cell.outer)) ops.push(op("visit", b, [m], 0.7, [t2], "a grid cell is marked (boolean flag)"));
          else if (hasGraph && triangle(objs, cell.outer, cell.row, m.key as number, m.v, m.old)) ops.push(op("relax", b, [m], 0.8, [t2], "a cell is lowered to the sum of two cells through an intermediate index"));
          else ops.push(op("cell_update", b, [m], 0.9, [t2], "a matrix cell is written"));
        } else if (relaxOid.has(m.oid)) ops.push(op("relax", b, [m], 0.75, [tgt], "a node's numeric estimate is set lower"));
        else if (flagOid.has(m.oid)) ops.push(op("visit", b, [m], 0.7, [tgt], "a node is marked in a node-indexed flag list"));
        else ops.push(op("write", b, [m], 0.9, [tgt], "an existing slot is overwritten"));
      } else if (m.op === "replace" && m.lenAfter !== undefined && m.lenAfter !== m.lenBefore) {
        const grow = m.lenAfter > m.lenBefore;
        const kind: OpKind = r === "heap" || r === "stack" ? (grow ? "push" : "pop") : r === "queue" ? (grow ? "enqueue" : "dequeue") : grow ? "insert" : "delete";
        const mined = r === "heap" && nativeHeap.has(m.oid);
        const why = mined
          ? (grow ? "an element is inserted into a min-heap; the internal rearrangement is not observed" : "an element is removed from a min-heap; the internal rearrangement is not observed")
          : r === "queue" ? `${grow ? "added at" : "removed from"} ${endOf(m)} of a FIFO list, seen as a whole-list replacement`
          : `inferred from a whole-list replacement whose length changed by ${m.lenAfter - m.lenBefore}`;
        const made = op(kind, b, [m], mined ? 0.75 : 0.6, [kind === "insert" && m.key !== undefined ? tgt : { oid: m.oid }], why);
        ops.push(r === "heap" ? { ...made, structure: "heap" } : made);
      } else if (m.op === "reorder" || m.op === "replace" || m.op === "clear") {
        ops.push(op("write", b, [m], 0.6, [{ oid: m.oid }], "the list contents are rewritten in bulk"));
      }
    }
  }
  for (const x of libraryOps) ops.push(x);

  // ---- compares and reads
  const comparedAt = new Map<number, Set<string>>();
  for (const c of compares) {
    const stop = c.lineSeq ?? c.seq;
    const targets = comparedAt.get(stop) ?? new Set<string>();
    for (const t of c.targets) targets.add(targetId(t));
    comparedAt.set(stop, targets);
    const verdict = !c.partial && c.values && c.hit !== undefined ? ` · ${c.values} · ${c.hit ? "match" : "differ"}` : "";
    const lead = c.confirmed === false ? `operands of ${c.text}` : `branch outcome agrees with ${c.text}`;
    ops.push({ op: "compare", p: "inferred", basis: "reconstructed", confidence: c.partial ? 0.7 : c.confirmed === false ? 0.8 : 0.9, evidence: [c.seq], targets: c.targets, seq: c.seq, fr: c.fr, fid: c.fid, line: c.line,
      decision: c.narration || !(c.values && c.hit !== undefined) ? undefined : { expression: c.text, operands: c.values, outcome: c.hit, confirmed: c.confirmed === true, effect: c.effect },
      why: c.narration ?? (c.partial ? `branch on ${c.text}: one operand is not a local of the traced frame, so only the data side was evaluated` : `${lead} evaluated on replayed state${verdict}`) });
  }
  for (const r of reads) {
    // A comparison on this line already names these operands. A separate read would only flash one side.
    const covered = !r.narration && r.targets.length > 0 && r.targets.every((t) => comparedAt.get(r.seq)?.has(targetId(t)));
    if (covered) continue;
    ops.push({ op: "read", p: "inferred", basis: "reconstructed", confidence: r.conditional ? 0.6 : 0.8, evidence: [r.seq], targets: r.targets, seq: r.seq, fr: r.fr, fid: r.fid, line: r.line,
      why: r.narration ?? (r.conditional ? "a subscript on this executed line (short-circuit or conditional: may not have been evaluated)" : "a subscript loaded on this executed line") });
  }
  for (const hit of nativeLookup) {
    ops.push({ op: "read", p: "inferred", basis: "observed", confidence: 0.9, evidence: [hit.seq], targets: [{ oid: hit.oid }], seq: hit.seq, fr: hit.fr,
      why: "a recorded lookup on this container; the call does not mutate it" });
  }
  ops.sort((a, b) => a.seq - b.seq || Number(a.op !== "read") - Number(b.op !== "read"));

  // ---- remaining structures
  const opOids = new Map<number, Set<string>>();
  for (const o of ops) for (const t of o.targets) (opOids.get(t.oid) ?? opOids.set(t.oid, new Set()).get(t.oid)!).add(o.op);
  const arrays: number[] = [], maps: number[] = [], sets: number[] = [];
  const namedContainers = new Set<number>();
  for (const e of events) {
    if (e.k === "var.set" && isRef(e.v)) namedContainers.add(e.v.oid);
    else if (e.k === "frame.enter") for (const a of e.args ?? []) if (isRef(a.v)) namedContainers.add(a.v.oid);
  }
  const drawnElsewhere = new Set([...graphOids, ...matrixOids]);
  for (const o of objs.values()) {
    if (nativeSet.has(o.oid)) {
      if (mutsBy.has(o.oid) || readOids.has(o.oid)) sets.push(o.oid);
      continue;
    }
    const heapArray = role.get(o.oid) === "heap" && (readOids.has(o.oid) || (mutsBy.get(o.oid) ?? []).some((m) => m.op === "set"));
    if ((role.has(o.oid) && !heapArray) || rowOf.has(o.oid) || childLists.has(o.oid) || drawnElsewhere.has(o.oid) || treeEdgeContainers.has(o.oid)) continue;
    const touched = mutsBy.has(o.oid) || readOids.has(o.oid);
    // A list of objects is a sequence even when its cells are references.
    // Scalar lists still require a read or a write; a named list of refs is
    // shown because its contents are the other structures.
    const refList = o.kind === "list" && namedContainers.has(o.oid) && o.items.some(isRef) && o.items.every((x) => isScalar(x) || isRef(x));
    // Never written or indexed, yet read: a list the program hands whole to something that reads it.
    const handed = !touched && o.kind === "list" && o.items.length > 0 && o.items.every(isScalar) && written.readWhole(calledBy.get(o.oid) ?? []);
    if (!touched && !refList && !handed) continue;
    if (o.kind === "list" && (o.items.every((x) => isScalar(x)) || refList)) arrays.push(o.oid);
    else if (o.kind === "dict") maps.push(o.oid);
    else if (o.kind === "set" && (mutsBy.has(o.oid) || readOids.has(o.oid))) sets.push(o.oid);
  }
  if (arrays.length) label("array", arrays, 0.85, arrays.flatMap((a) => (mutsBy.get(a) ?? []).map((m) => m.seq)), "reconstructed", "a list accessed by position, or a list whose cells hold other values");
  if (maps.length) label("map", maps, 0.85, maps.flatMap((a) => (mutsBy.get(a) ?? []).map((m) => m.seq)), "reconstructed", "a dict read or written by key");
  if (sets.length) label("set", sets, 0.9, sets.flatMap((a) => (mutsBy.get(a) ?? []).map((m) => m.seq)), "reconstructed", "a set that gains or loses members");
  if (strRead.length || strIter.length) label("string", [], 0.8, [...strRead, ...strIter.map((s) => s.seq)], "reconstructed", "a text value is indexed or iterated character by character");
  if (recursion.length) label("call_tree", [], 1, recursion, "observed", "a function was entered while already active on the call stack (recursion)");
  // Panels count and number what they hold, which is unknown for a container cut
  // at the recording limit. The generic view draws those, and says so.
  if (read?.partial || ranOnly?.partial) limits.add("This program is too large to read in full for evidence of graphs. Some may be drawn as plain lists or maps.");
  if (events.some((e) => e.k === "source" && (e.text ?? "").split(/\r\n?|\n/).some((l) => l.length > 2000))) limits.add("Some source lines are longer than 2000 characters. Only the start of each is analysed.");
  return { structures: structures.filter((s) => !s.oids.some((oid) => objs.get(oid)?.trunc)), ops };
}

/**
 * The lines that ran, and the body of each loop among them that was never entered. A loop over an empty
 * row runs its header only, and what the program does with a neighbour does not depend on whether this
 * input had one. In a loop that was entered, a statement that did not run proves nothing.
 */
function withLoopBodies(lines: string[], ran: ReadonlySet<number>, lang: string | undefined): Set<number> {
  const out = new Set(ran);
  const python = readsAsPython(lang);
  let done = -1; // the last line already taken in as part of a body
  for (const i of [...ran].sort((a, b) => a - b)) {
    if (i <= done || !/^\s*(?:\}\s*)?(?:async\s+)?(?:for|while)\b/.test(lines[i])) continue;
    const indent = lines[i].search(/\S/);
    let depth = 0, opened = false;
    const body: number[] = [];
    for (let j = i; j < lines.length; j++) {
      if (python) {
        if (j > i && lines[j].trim() && lines[j].search(/\S/) <= indent) break;
      } else {
        for (const c of lines[j]) if (c === "{") { depth++; opened = true; } else if (c === "}") depth--;
        // Without braces the body is the one statement on the header's line or the next.
        if (opened ? depth <= 0 : j > i && /;\s*$/.test(lines[j])) { body.push(j); break; }
      }
      body.push(j);
    }
    // A closing brace or a blank line can carry a line event of its own; a statement is what counts.
    if (body.some((j) => j > i && ran.has(j) && /[^\s{}();]/.test(lines[j]))) continue;
    for (const j of body) out.add(j);
    done = body.at(-1) ?? done;
  }
  return out;
}

/** Every neighbour is a key that lists this one back, and some link joins two different keys. */
function mutualLinks(o: ObjState, nbrs: string[][]): boolean {
  const rows = new Map(o.entries.map(([k], i) => [valueKey(k), new Set(nbrs[i])]));
  let other = false;
  for (const [from, row] of rows) {
    for (const to of row) {
      if (!rows.get(to)?.has(from)) return false;
      other ||= to !== from;
    }
  }
  return other;
}

/** Neighbour id, or the two numbers of a recorded pair. Not a name lookup. */
function pairEnds(v: Value, objs: Map<number, ObjState>): number[] | null {
  if (v.t === "int") { const n = num(v); return n === null ? null : [n]; }
  if (v.t === "str") {
    const m = /^(-?\d+)\s*,\s*(-?\d+)$/.exec(v.v.trim());
    return m ? [Number(m[1]), Number(m[2])] : null;
  }
  if (v.t !== "ref") return null;
  const o = objs.get(v.oid);
  if (!o || (o.kind !== "list" && o.kind !== "tuple") || o.items.length < 2) return null;
  const nums = o.items.slice(0, 2).map(num);
  return nums.every((n) => n !== null && Number.isInteger(n)) ? (nums as number[]) : null;
}

function triangle(objs: Map<number, ObjState>, outer: number, i: number, j: number, v?: Value, old?: Value): boolean {
  const nv = num(v), ov = num(old);
  if (nv === null || ov === null || !(nv < ov)) return false;
  const M = objs.get(outer);
  if (!M) return false;
  const row = (r: number) => { const ref = M.items[r]; return isRef(ref) ? objs.get(ref.oid) : undefined; };
  const n = M.items.length;
  for (let k = 0; k < n; k++) {
    const a = num(row(i)?.items[k]), b = num(row(k)?.items[j]);
    if (a !== null && b !== null && a + b === nv && k !== i && k !== j) return true;
  }
  return false;
}

/** Which end of a recorded heap the parent occupies. One element has no direction. */
function heapFacing(items: Value[]): "min-heap" | "max-heap" | "heap" {
  const keys: number[] = [];
  for (const v of items) {
    if ((v.t !== "int" && v.t !== "float") || !("v" in v) || typeof v.v !== "number") return "heap";
    keys.push(v.v);
  }
  if (keys.length < 2) return "heap";
  let min = true, max = true;
  for (let p = 0; p < keys.length; p++) {
    for (const c of [2 * p + 1, 2 * p + 2]) {
      if (c >= keys.length) break;
      if (keys[p] > keys[c]) min = false;
      if (keys[p] < keys[c]) max = false;
    }
  }
  if (min && !max) return "min-heap";
  if (max && !min) return "max-heap";
  return "heap";
}

function heapCallKind(fn: string): "pop" | "push" | "build" | null {
  if (!fn.startsWith("heapq.heap") && !fn.startsWith("std.priority_queue.")) return null;
  if (fn.endsWith("pushpop")) return "push";
  if (fn.endsWith("pop") || fn.endsWith("replace")) return "pop";
  if (fn.endsWith("ify")) return "build";
  if (fn.endsWith("push")) return "push";
  return null;
}
function briefValue(v: Value): string {
  if (v.t === "int" || v.t === "float") return "v" in v ? String(v.v) : v.s;
  if (v.t === "bool") return String(v.v);
  if (v.t === "str") return v.v.length <= 12 ? `'${v.v}'` : `'${v.v.slice(0, 11)}…'`;
  return "?";
}
/**
 * Whether one mutation changed the front of a list (false: the back). The contents before and after say
 * it; when they cannot (one item, or equal neighbours), the method named on the
 * line does. Unknown stays unknown.
 */
function changedEnd(before: Value[], after: Value[] | undefined, how: string, key: unknown, source: string | undefined): boolean | undefined {
  if (typeof key === "number" && (how === "pop" || how === "delete" || how === "insert")) {
    if (key === 0 && before.length > (how === "insert" ? 0 : 1)) return true;
    if (key === before.length - (how === "insert" ? 0 : 1) && key > 0) return false;
  }
  if (after && Math.abs(after.length - before.length) === 1) {
    const [short, long] = after.length < before.length ? [after, before] : [before, after];
    const matches = (from: number) => short.every((v, i) => valueKey(v) === valueKey(long[i + from]));
    const first = matches(1), last = matches(0);
    if (first !== last) return first;
  }
  const call = /(pollLast|removeLast|pop_back|addLast|offerLast|push_back|emplace_back|pollFirst|removeFirst|popleft|pop_front|poll\b|addFirst|offerFirst|appendleft|push_front|emplace_front)\s*\(/.exec(source ?? "")?.[1];
  if (!call) return undefined;
  return !/Last|_back/.test(call);
}
const endOf = (m: Mut) => (m.atFront === undefined ? "one end" : m.atFront ? "the front" : "the back");

function op(kind: OpKind, b: Batch, ms: Mut[], confidence: number, targets: OpTarget[], why: string): SemanticOpV1 {
  return { op: kind, p: "inferred", basis: weakest(ms.map((m) => m.p)), confidence, evidence: ms.map((m) => m.seq), targets, seq: ms[0].seq, fr: b.fr, fid: b.fid, line: b.line, why };
}

export type { IrEvent };

// compile-time proof that the engine's kind lists equal the frozen C5 unions
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _opKindsFrozen: Same<OpKind, SemanticOpKind> = true;
const _structureKindsFrozen: Same<StructureKind, SemanticStructureKind> = true;
void _opKindsFrozen; void _structureKindsFrozen;
