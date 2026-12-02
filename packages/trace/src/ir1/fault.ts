/**
 * Failure evidence (M2): what exactly went wrong at the failing sub-expression.
 *
 * Inputs are only (a) the `exc.raise` event, whose `loc.c/ec` are the columns
 * CPython reports for the failing instruction (observed), (b) the source text
 * (observed) and (c) the replayed state at that seq (reconstructed). The
 * failing sub-expression is parsed with a tiny grammar (names, ints, strings,
 * + - * // % /, subscripts, parentheses) and re-evaluated against the
 * replayed locals. The resulting claim ("index 5 is outside 0..4") is a
 * hypothesis beyond the events, so a Fault is always `p: "inferred"` and is
 * dropped whenever any part cannot be evaluated exactly. Routes on the
 * exception TYPE and syntax only; never on function or variable names.
 */
import { valueKey, type State } from "./replay";
import type { Value } from "./types";

export interface Fault {
  kind: "index" | "key" | "zero";
  /** failing sub-expression, exactly the observed column range */
  expr: string;
  /** container that was indexed (index/key faults, or a subscripted divisor) */
  target?: string;
  oid?: number;
  items?: Value[];
  /** evaluated index/key and the container length */
  index?: number;
  key?: string;
  length?: number;
  indexExpr?: string;
  divisor?: string;
  p: "inferred";
  sentence: string;
}

type Tok = { k: "num" | "name" | "str" | "op"; v: string; s: number; e: number };
type Node =
  | { t: "num"; v: number; s: number; e: number }
  | { t: "str"; v: string; s: number; e: number }
  | { t: "name"; v: string; s: number; e: number }
  | { t: "neg"; a: Node; s: number; e: number }
  | { t: "bin"; op: string; a: Node; b: Node; s: number; e: number }
  | { t: "sub"; a: Node; b: Node; s: number; e: number };

function lex(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t") { i++; continue; }
    let m: RegExpExecArray | null;
    const rest = src.slice(i);
    if ((m = /^\d+/.exec(rest))) { out.push({ k: "num", v: m[0], s: i, e: i + m[0].length }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_]\w*/.exec(rest))) { out.push({ k: "name", v: m[0], s: i, e: i + m[0].length }); i += m[0].length; continue; }
    if ((m = /^("([^"\\]*)"|'([^'\\]*)')/.exec(rest))) { out.push({ k: "str", v: m[2] ?? m[3] ?? "", s: i, e: i + m[0].length }); i += m[0].length; continue; }
    if (rest.startsWith("//")) { out.push({ k: "op", v: "//", s: i, e: i + 2 }); i += 2; continue; }
    if ("+-*/%[]()".includes(c)) { out.push({ k: "op", v: c, s: i, e: i + 1 }); i++; continue; }
    return null;
  }
  return out;
}

function parse(src: string): Node | null {
  const t = lex(src);
  if (!t || !t.length) return null;
  let p = 0;
  const peek = (v?: string) => (p < t.length && (v === undefined || (t[p].k === "op" && t[p].v === v)) ? t[p] : null);
  const expr = (): Node | null => {
    let a = mul();
    while (a && (peek("+") || peek("-"))) {
      const op = t[p++].v;
      const b = mul();
      if (!b) return null;
      a = { t: "bin", op, a, b, s: a.s, e: b.e };
    }
    return a;
  };
  const mul = (): Node | null => {
    let a = unary();
    while (a && (peek("*") || peek("/") || peek("//") || peek("%"))) {
      const op = t[p++].v;
      const b = unary();
      if (!b) return null;
      a = { t: "bin", op, a, b, s: a.s, e: b.e };
    }
    return a;
  };
  const unary = (): Node | null => {
    if (peek("-")) {
      const s = t[p++].s;
      const a = unary();
      return a ? { t: "neg", a, s, e: a.e } : null;
    }
    return postfix();
  };
  const postfix = (): Node | null => {
    let a = primary();
    while (a && peek("[")) {
      p++;
      const b = expr();
      const close = peek("]");
      if (!b || !close) return null;
      p++;
      a = { t: "sub", a, b, s: a.s, e: close.e };
    }
    return a;
  };
  const primary = (): Node | null => {
    const k = t[p];
    if (!k) return null;
    if (k.k === "num") { p++; return { t: "num", v: Number(k.v), s: k.s, e: k.e }; }
    if (k.k === "str") { p++; return { t: "str", v: k.v, s: k.s, e: k.e }; }
    if (k.k === "name") { p++; return { t: "name", v: k.v, s: k.s, e: k.e }; }
    if (peek("(")) {
      p++;
      const a = expr();
      if (!a || !peek(")")) return null;
      p++;
      return a;
    }
    return null;
  };
  const n = expr();
  return n && p === t.length ? n : null;
}

type V = { t: "int"; v: number } | { t: "str"; v: string } | { t: "ref"; oid: number } | { t: "float"; v: number };

function evaluate(n: Node, st: State, locals: Record<string, Value>): V | null {
  switch (n.t) {
    case "num": return { t: "int", v: n.v };
    case "str": return { t: "str", v: n.v };
    case "name": return fromValue(locals[n.v]);
    case "neg": {
      const a = evaluate(n.a, st, locals);
      return a && a.t === "int" ? { t: "int", v: -a.v } : null;
    }
    case "bin": {
      const a = evaluate(n.a, st, locals), b = evaluate(n.b, st, locals);
      if (!a || !b || a.t !== "int" || b.t !== "int") return null;
      if (n.op === "+") return { t: "int", v: a.v + b.v };
      if (n.op === "-") return { t: "int", v: a.v - b.v };
      if (n.op === "*") return { t: "int", v: a.v * b.v };
      if (b.v === 0) return null;
      if (n.op === "//") return { t: "int", v: Math.floor(a.v / b.v) };
      if (n.op === "%") return { t: "int", v: ((a.v % b.v) + b.v) % b.v };
      return null;
    }
    case "sub": {
      const c = evaluate(n.a, st, locals), k = evaluate(n.b, st, locals);
      if (!c || !k || c.t !== "ref") return null;
      const o = st.objects.get(c.oid);
      if (!o || o.trunc) return null;
      if ((o.kind === "list" || o.kind === "tuple") && k.t === "int") {
        const i = k.v < 0 ? o.items.length + k.v : k.v;
        return i >= 0 && i < o.items.length ? fromValue(o.items[i]) : null;
      }
      if (o.kind === "dict" && (k.t === "int" || k.t === "str")) {
        const key = valueKey(k.t === "int" ? { t: "int", v: k.v } : { t: "str", v: k.v });
        const hit = o.entries.find(([kk]) => valueKey(kk) === key);
        return hit ? fromValue(hit[1]) : null;
      }
      return null;
    }
  }
}

function fromValue(v: Value | undefined): V | null {
  if (!v) return null;
  if (v.t === "int" && "v" in v) return { t: "int", v: v.v };
  if (v.t === "str") return { t: "str", v: v.v };
  if (v.t === "ref") return { t: "ref", oid: v.oid };
  if (v.t === "float" && "v" in v) return { t: "float", v: v.v };
  return null;
}

/** Slice `line` by CPython byte columns (UTF-8). */
function byteSlice(line: string, c: number, ec: number): string {
  const b = new TextEncoder().encode(line);
  return new TextDecoder().decode(b.slice(c, ec));
}

export function findFault(
  type: string,
  line: string | undefined,
  c: number | undefined,
  ec: number | undefined,
  st: State,
  fr: number | undefined,
): Fault | null {
  if (line === undefined || c === undefined || ec === undefined || ec <= c) return null;
  const frame = st.frames.find((f) => f.fr === fr) ?? st.frames[st.frames.length - 1];
  if (!frame) return null;
  const expr = byteSlice(line, c, ec);
  const n = parse(expr);
  if (!n) return null;
  const text = (x: Node) => expr.slice(x.s, x.e);
  const locals = frame.locals;
  if ((type === "IndexError" || type === "KeyError") && n.t === "sub") {
    const cv = evaluate(n.a, st, locals), kv = evaluate(n.b, st, locals);
    if (!cv || cv.t !== "ref" || !kv) return null;
    const o = st.objects.get(cv.oid);
    if (!o || o.trunc) return null;
    if (type === "IndexError" && (o.kind === "list" || o.kind === "tuple") && kv.t === "int") {
      const len = o.items.length;
      if (kv.v >= -len && kv.v < len) return null; // evidence disagrees: claim nothing
      const ie = text(n.b);
      return {
        kind: "index", expr, target: text(n.a), oid: cv.oid, items: o.items.slice(), index: kv.v, length: len,
        indexExpr: ie, p: "inferred",
        sentence: `${text(n.a)}[${ie}] asks for index ${kv.v}, but ${text(n.a)} has ${len} item${len === 1 ? "" : "s"} (0–${len - 1})`,
      };
    }
    if (type === "KeyError" && o.kind === "dict" && (kv.t === "int" || kv.t === "str")) {
      const key = valueKey(kv.t === "int" ? { t: "int", v: kv.v } : { t: "str", v: kv.v });
      if (o.entries.some(([kk]) => valueKey(kk) === key)) return null;
      const shown = kv.t === "str" ? JSON.stringify(kv.v) : String(kv.v);
      return { kind: "key", expr, target: text(n.a), oid: cv.oid, key: shown, length: o.entries.length, p: "inferred",
        sentence: `${text(n.a)} has no key ${shown}` };
    }
    return null;
  }
  if (type === "ZeroDivisionError" && n.t === "bin" && (n.op === "/" || n.op === "//" || n.op === "%")) {
    const d = evaluate(n.b, st, locals);
    if (!d || (d.t !== "int" && d.t !== "float") || d.v !== 0) return null;
    const f: Fault = { kind: "zero", expr, divisor: text(n.b), p: "inferred", sentence: `the divisor ${text(n.b)} is 0` };
    if (n.b.t === "sub") {
      const cv = evaluate(n.b.a, st, locals), kv = evaluate(n.b.b, st, locals);
      const o = cv?.t === "ref" ? st.objects.get(cv.oid) : undefined;
      if (o && (o.kind === "list" || o.kind === "tuple") && kv?.t === "int" && cv?.t === "ref") {
        Object.assign(f, { target: text(n.b.a), oid: cv.oid, items: o.items.slice(), index: kv.v, length: o.items.length });
      }
    }
    return f;
  }
  return null;
}

