/**
 * A tree kept in a list, parent and children named by position (a segment tree, a tournament tree, …).
 * Nothing here knows an algorithm, a name or an index formula. The links are the ones the run made: a
 * statement that stores into slot k something worked out from two other slots of the same list.
 */
import { analysisLines } from "./stream";
import type { IrEvent } from "./types";
import { numeric, type State } from "./replay";

export interface IndexTree {
  oid: number;
  /** parent slot → its two child slots, lower position first */
  children: Map<number, [number, number]>;
  /** parent slot → the first event at which the run had computed it from its children */
  since: Map<number, number>;
  /** slot → the span it stands for, only where the recursion's own arguments state one */
  ranges: Map<number, [number, number]>;
  /** true when a range stops before its second number: [a, b) */
  halfOpen: boolean;
}

interface Statement { start: number; end: number; text: string }

/** Source lines joined into statements: open brackets, a trailing or a leading operator carry one on. */
function statements(source: string, hash: boolean): Map<number, Statement> {
  const lines = analysisLines(source);
  const code = (line: string) => {
    let quote = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
      if (c === "'" || c === '"') quote = c;
      else if (hash ? c === "#" : c === "/" && line[i + 1] === "/") return line.slice(0, i);
    }
    return line;
  };
  const out = new Map<number, Statement>();
  for (let i = 0; i < lines.length;) {
    let text = code(lines[i]).trim(), j = i, depth = 0;
    // A bracket inside a quoted string ('(') opens nothing.
    const count = (s: string) => {
      let quote = "";
      for (let k = 0; k < s.length; k++) {
        const c = s[k];
        if (quote) { if (c === "\\") k++; else if (c === quote) quote = ""; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === "(" || c === "[") depth++;
        else if (c === ")" || c === "]") depth--;
      }
    };
    count(text);
    while (j + 1 < lines.length && j - i < 16 && (depth > 0 || /(?:\\|[-+*/%&|^=,?:(])$/.test(text) && !/:$/.test(text) || !hash && /^\s*(?:[-+*/%&|^?]|=(?!=))(?![-+])/.test(lines[j + 1]))) {
      const next = code(lines[++j]).trim();
      count(next);
      text = `${text.replace(/\\$/, "")} ${next}`;
    }
    const made = { start: i + 1, end: j + 1, text: text.replace(/;\s*$/, "").trim() };
    for (let k = i; k <= j; k++) out.set(k + 1, made);
    i = j + 1;
  }
  return out;
}

/** The text between a `[` at `open` and its partner, or null. */
function bracket(s: string, open: number): { inner: string; after: number } | null {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "[") depth++;
    else if (s[i] === "]" && !--depth) return { inner: s.slice(open + 1, i), after: i + 1 };
  }
  return null;
}

/** `L[k] = … L[a] … L[b] …`: the list, the stored index, and every index of the same list read on the right. */
function combine(text: string): { list: string; at: string; from: string[] } | null {
  const head = /^((?:(?:this|self)(?:\.|->))?[A-Za-z_]\w*)\[/.exec(text);
  if (!head) return null;
  const store = bracket(text, head[0].length - 1);
  if (!store) return null;
  const eq = /^\s*=(?!=)/.exec(text.slice(store.after));
  if (!eq) return null;
  const rest = text.slice(store.after + eq[0].length);
  const from: string[] = [];
  const escaped = head[1].replace(/[.>-]/g, "\\$&");
  const reads = new RegExp(`(?<![\\w.>])${escaped}\\[`, "g");
  for (let m = reads.exec(rest); m; m = reads.exec(rest)) {
    const b = bracket(rest, m.index + m[0].length - 1);
    if (!b) return null;
    from.push(b.inner);
  }
  return from.length >= 2 && from.length <= MAX_SAME ? { list: head[1].replace("->", "."), at: store.inner, from } : null;
}

/** Integer index arithmetic: names are looked up in the recorded frame, anything else gives up. */
function indexValue(src: string, name: (id: string) => number | null): number | null {
  const tokens = src.replace(/->/g, ".").match(/\/\/|<<|>>|[-+*/%&|^()]|\d+|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|\S/g) ?? [];
  let i = 0;
  const LEVELS = [["|"], ["^"], ["&"], ["<<", ">>"], ["+", "-"], ["*", "/", "//", "%"]];
  const apply: Record<string, (a: number, b: number) => number> = {
    "|": (a, b) => a | b, "^": (a, b) => a ^ b, "&": (a, b) => a & b, "<<": (a, b) => a << b, ">>": (a, b) => a >> b,
    "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => Math.trunc(a / b), "//": (a, b) => Math.floor(a / b), "%": (a, b) => a % b,
  };
  const level = (n: number): number | null => {
    if (n === LEVELS.length) {
      const t = tokens[i++];
      if (t === undefined) return null;
      if (t === "(") { const v = level(0); return tokens[i++] === ")" ? v : null; }
      if (/^\d+$/.test(t)) return Number(t);
      return /^[A-Za-z_]/.test(t) && tokens[i] !== "(" && tokens[i] !== "[" ? name(t) : null;
    }
    let a = level(n + 1);
    while (a !== null && i < tokens.length && LEVELS[n].includes(tokens[i])) {
      const op = tokens[i++], b = level(n + 1);
      a = b === null ? null : apply[op](a, b);
      if (a !== null && !Number.isSafeInteger(a)) a = null;
    }
    return a;
  };
  const v = level(0);
  return i === tokens.length ? v : null;
}

/** A node calls its own function once per child; many more such calls is not that shape. */
const MAX_SAME = 8, MAX_STATEMENT = 400;
interface Call { fn: string; parent?: number; args: Map<string, number> }
interface Seen { pair: [number, number]; since: number }

/** Fed the recording in order; asked at the end which lists showed a tree. */
export class IndexTreeEvidence {
  private readonly source = new Map<number, Map<number, Statement>>();
  private readonly calls = new Map<number, Call>();
  /** `caller frame:function` → the calls that caller made to it, kept only up to one past the limit */
  private readonly kids = new Map<string, number[]>();
  private readonly combines = new Map<Statement, ReturnType<typeof combine>>();
  private readonly seen = new Map<number, Map<number, Seen>>();
  private readonly spans = new Map<number, Map<number, [number, number] | null>>();
  private readonly halves = new Map<number, Set<boolean>>();
  private readonly broken = new Set<number>();

  constructor(private readonly text: (fid: number) => { text: string; hash: boolean } | null) {}

  /** `caller` is the frame running when this one was entered, for recordings that do not name it. */
  enter(e: IrEvent & { k: "frame.enter" }, caller: number | undefined): void {
    const args = new Map<string, number>();
    for (const a of e.args ?? []) {
      const n = a.v.t === "int" ? numeric(a.v) : null;
      if (n !== null) args.set(a.name, n);
    }
    const fn = `${e.fn.fid ?? 0}:${e.fn.line ?? 0}:${e.fn.qualname ?? e.fn.name}`;
    const parent = e.parent ?? caller;
    this.calls.set(e.fr!, { fn, parent, args });
    if (parent === undefined) return;
    const key = `${parent}:${fn}`;
    const made = this.kids.get(key) ?? this.kids.set(key, []).get(key)!;
    if (made.length <= MAX_SAME) made.push(e.fr!);
  }

  /** `lookup` gives what a name or dotted path holds in the running frame: a number, or an object. */
  line(e: IrEvent & { k: "line" }, state: State, lookup: (path: string) => { num: number } | { oid: number } | null): void {
    const fid = e.loc.f;
    if (fid === undefined || e.fr === undefined) return;
    let lines = this.source.get(fid);
    if (!lines) {
      const src = this.text(fid);
      if (!src) return;
      this.source.set(fid, (lines = statements(src.text, src.hash)));
    }
    const statement = lines.get(e.loc.l);
    if (!statement || statement.text.length > MAX_STATEMENT) return;
    let made = this.combines.get(statement);
    if (made === undefined) this.combines.set(statement, (made = combine(statement.text)));
    if (!made) return;
    const list = lookup(made.list);
    if (!list || !("oid" in list)) return;
    const length = state.objects.get(list.oid)?.items.length ?? 0;
    const name = (id: string) => {
      const v = lookup(id);
      return v && "num" in v && Number.isInteger(v.num) ? v.num : null;
    };
    const slot = (src: string) => {
      const v = indexValue(src, name);
      return v !== null && v >= 0 && v < length ? v : null;
    };
    const at = slot(made.at);
    const from = new Set(made.from.map(slot));
    if (at === null || from.has(null) || from.size !== 2 || from.has(at)) return;
    const pair = [...(from as Set<number>)].sort((a, b) => a - b) as [number, number];
    const parents = this.seen.get(list.oid) ?? this.seen.set(list.oid, new Map()).get(list.oid)!;
    const before = parents.get(at);
    if (!before) parents.set(at, { pair, since: e.seq });
    else if (before.pair[0] !== pair[0] || before.pair[1] !== pair[1]) this.broken.add(list.oid);
    this.span(list.oid, e.fr, at, pair);
  }

  /**
   * The spans of a slot and its children, when the call that combined them says so itself: it was
   * handed the slot and a span (a, b), and made one call per child handing over (a, m) and then
   * (m+1, b) or (m, b).
   */
  private span(oid: number, fr: number, at: number, pair: [number, number]): void {
    const call = this.calls.get(fr);
    if (!call) return;
    const node = [...call.args].find(([, v]) => v === at)?.[0];
    if (node === undefined) return;
    const same = this.kids.get(`${fr}:${call.fn}`) ?? [];
    if (same.length > MAX_SAME) return;
    const made = same.map((k) => this.calls.get(k)!);
    const found: { a: number; b: number; m: number; first: number; second: number; half: boolean }[] = [];
    for (const one of made) for (const two of made) {
      const x = one.args.get(node), y = two.args.get(node);
      if (one === two || x === undefined || y === undefined || !pair.includes(x) || !pair.includes(y) || x === y) continue;
      for (const [p, a] of call.args) for (const [q, b] of call.args) {
        if (p === q || p === node || q === node) continue;
        const m = one.args.get(q), next = two.args.get(p);
        if (one.args.get(p) !== a || two.args.get(q) !== b || m === undefined || next === undefined) continue;
        if (!(a <= m && m < b && (next === m + 1 || next === m && a < m))) continue;
        found.push({ a, b, m, first: x, second: y, half: next === m });
      }
    }
    if (!found.length) return;
    const one = found[0];
    if (found.some((f) => f.a !== one.a || f.b !== one.b || f.m !== one.m || f.first !== one.first)) return;
    const spans = this.spans.get(oid) ?? this.spans.set(oid, new Map()).get(oid)!;
    const say = (slot: number, a: number, b: number) => {
      const old = spans.get(slot);
      if (old === undefined) spans.set(slot, [a, b]);
      else if (old && (old[0] !== a || old[1] !== b)) spans.set(slot, null);
    };
    say(at, one.a, one.b);
    say(one.first, one.a, one.m);
    say(one.second, one.half ? one.m : one.m + 1, one.b);
    (this.halves.get(oid) ?? this.halves.set(oid, new Set()).get(oid)!).add(one.half);
  }

  /** The lists whose combines, over the whole run, form trees. */
  trees(): IndexTree[] {
    const out: IndexTree[] = [];
    for (const [oid, parents] of this.seen) {
      if (this.broken.has(oid) || parents.size < 3) continue;
      const up = new Map<number, number>();
      let ok = true, deep = false;
      for (const [k, { pair, since }] of parents) for (const c of pair) {
        if (up.has(c)) ok = false;
        up.set(c, k);
        const below = parents.get(c);
        // A child that is itself a parent was worked out first: otherwise the parent used something else.
        if (below) { deep = true; if (below.since >= since) ok = false; }
      }
      // With one parent each and every child computed before its parent, there can be no cycle.
      if (!ok || !deep) continue;
      const spans = this.spans.get(oid) ?? new Map<number, [number, number] | null>();
      const halves = this.halves.get(oid);
      out.push({
        oid,
        children: new Map([...parents].map(([k, v]) => [k, v.pair])),
        since: new Map([...parents].map(([k, v]) => [k, v.since])),
        ranges: new Map(halves && halves.size === 1 ? [...spans].filter((s): s is [number, [number, number]] => !!s[1]) : []),
        halfOpen: !!halves?.has(true),
      });
    }
    return out;
  }
}
