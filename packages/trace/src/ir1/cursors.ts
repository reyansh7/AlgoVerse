/**
 * Cursor discovery (M9): which int variables act as indices into a drawn sequence.
 *
 * Evidence only. A variable is a cursor when (a) it holds an int in the recording (frame
 * arguments and `var.set`), (b) every value it ever held lies inside the longest sequence the
 * run builds, and (c) its identifier appears inside a subscript (`x[... v ...]`) of the source
 * text that was executed. Names are only used as captions; no name list is consulted.
 */
import type { IrEvent } from "./types";

export interface CursorSource { text?: string }

/** The longest stretch of one line the searches here read. */
const MAX_LINE = 400;
/**
 * What the searches here read: one blank for a run of them, no blank lines, no line longer than code is.
 * Their patterns retry from each character and have optional blanks side by side, so a long run costs its square.
 */
const readable = (text: string): string =>
  text.split("\n").flatMap((line) => line.replace(/[^\S\n]+/g, " ").slice(0, MAX_LINE).trimEnd() || []).join("\n");

/** `int `, `final var `, `const auto& `: what may precede a name a statement declares and assigns. */
const DECLARED = "(?:(?:final|const|static|unsigned)[ \\t]+)*(?:[A-Za-z_][\\w:]*(?:<[^=;\\n]*>)?(?:\\[\\])*(?:[ \\t]*[&*])?[ \\t]+)?";
/** The right-hand side of an assignment, cut at a second declarator (`int v = e[0], nd = d + 1`) but never inside
 *  brackets, so a keyword argument (`sorted(xs, key=lo)`) keeps what follows it. */
function rhsOf(text: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0 && /^,[ \t]*[A-Za-z_]\w*[ \t]*=(?!=)/.test(text.slice(i))) return text.slice(0, i);
  }
  return text;
}
/**
 * Names that are themselves a position in a subscript: `i`, `i + 1`, `lo` and `hi` in `lo:hi`.
 * A name that is only a term of a larger index (`total - coin`, `node * 2`) points at no slot.
 */
function positions(subscript: string): string[] {
  return subscript.split(":").flatMap((raw) => {
    // One space where there were many: the patterns below have optional spaces side by side.
    const part = raw.replace(/\s+/g, " ");
    const m = /^\s*(?:\+\+|--)?\s*([A-Za-z_]\w*)\s*(?:\+\+|--|[+-]\s*\d+)?\s*$/.exec(part) ?? /^\s*\d+\s*\+\s*([A-Za-z_]\w*)\s*$/.exec(part);
    return m ? [m[1]] : [];
  });
}
/** The comma-separated arguments of a call, not split inside brackets. */
function argsOf(text: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { out.push(text.slice(from, i)); from = i + 1; }
  }
  out.push(text.slice(from));
  return out;
}
/**
 * The names an assigned value takes its position from: `j + 1`, `min(lo, hi)`, the midpoint of two
 * ends. `total - coin` is a position worked out from two names, so neither of them is one.
 */
function positionSources(value: string, depth = 0): string[] {
  const text = value.replace(/;.*$/, "").trim();
  const bound = /^(?:Math\.)?(?:min|max)\s*\((.*)\)$/.exec(text);
  if (bound) return depth < 8 ? argsOf(bound[1]).flatMap((arg) => positionSources(arg, depth + 1)) : [];
  const flat = text.replace(/\s+/g, "").replace(/^(?:Math\.floor|int)\((.*)\)$/, "$1");
  const mid = /^\(([A-Za-z_]\w*)\+([A-Za-z_]\w*)(?:\+1)?\)(?:\/\/?2|>>>?1)$/.exec(flat)
    ?? /^([A-Za-z_]\w*)\+\(?\(([A-Za-z_]\w*)-\1(?:\+1)?\)(?:\/\/?2|>>>?1)\)?$/.exec(flat);
  if (mid) return [mid[1], mid[2]];
  return text.includes(":") ? [] : positions(text);
}
const assignment = () => new RegExp(`^[ \\t]*${DECLARED}([A-Za-z_]\\w*)[ \\t]*([-+*\\/%]|\\/\\/)?=(?!=)[ \\t]*([^\\n#]+)`, "gm");

export function discoverCursors(events: IrEvent[], sources: Iterable<CursorSource>, extraSeqMax = 0): string[] {
  const stats = new Map<string, { n: number; min: number; max: number }>();
  let seqMax = extraSeqMax;
  const see = (name: string, v: { t: string; v?: unknown } | undefined) => {
    if (!v) return;
    if (v.t === "int") {
      const n = Number(v.v);
      if (!Number.isFinite(n)) return;
      const c = stats.get(name);
      if (c) { c.n++; if (n < c.min) c.min = n; if (n > c.max) c.max = n; } else stats.set(name, { n: 1, min: n, max: n });
    } else if (v.t === "str" && typeof v.v === "string") seqMax = Math.max(seqMax, v.v.length);
  };
  let grow = 0;
  for (const e of events) {
    if (e.k === "var.set") see(e.name, e.v as never);
    else if (e.k === "frame.enter") for (const a of e.args ?? []) see(a.name, a.v as never);
    else if (e.k === "obj.new") seqMax = Math.max(seqMax, e.snap.items?.length ?? 0);
    else if (e.k === "obj.mut" && (e.op === "append" || e.op === "insert" || e.op === "extend")) grow++;
  }
  seqMax += grow;
  const srcs = [...sources].map((src) => ({ text: src.text && readable(src.text) }));
  const subscripted = new Set<string>();
  const ids = (s: string) => s.replace(/(?<!\w)[A-Za-z_]\w*\s*\(/g, " ").matchAll(/[A-Za-z_]\w*/g);
  for (const src of srcs) {
    if (!src.text) continue;
    for (const m of src.text.matchAll(/\[([^\[\]\n]+)\]/g)) for (const id of positions(m[1])) subscripted.add(id);
    for (const m of src.text.matchAll(/\.charAt\s*\(\s*([^)\n]+)\)/g)) for (const id of positions(m[1])) subscripted.add(id);
    for (const [bound, iter] of loopBounds(src.text)) if (subscripted.has(iter)) subscripted.add(bound);
  }
  // One-hop derivation: `mid = (lo + hi) // 2` makes lo and hi indices when mid indexes (two hops).
  const assigns: [string, string[]][] = [], taken: [string, string[]][] = [];
  for (const src of srcs) {
    if (!src.text) continue;
    for (const m of src.text.matchAll(assignment())) {
      assigns.push([m[1], [...ids(rhsOf(m[3]))].map((x) => x[0])]);
      if (!m[2]) taken.push([m[1], positionSources(rhsOf(m[3]))]); // `i += step` moves by step, not to it
    }
  }
  for (let hop = 0; hop < 2; hop++) for (const [lhs, rhs] of taken) if (subscripted.has(lhs)) for (const r of rhs) subscripted.add(r);
  // A bound that did not move on this run is still a cursor when the source can
  // move it from another index (`right = mid - 1` never taken).
  const movable = (name: string) => assigns.some(([lhs, rhs]) => lhs === name && rhs.some((r) => r !== name && subscripted.has(r)));
  return [...stats.entries()]
    .filter(([name, st]) => subscripted.has(name) && st.min >= -1 && st.max <= seqMax && (st.n >= 2 || st.max !== st.min || movable(name)))
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 4)
    .map(([name]) => name);
}

/** Cursor values at one replayed state: top frame only, ints inside [0, len). */
export function cursorsAt(frames: { locals: Record<string, { t: string; v?: unknown }> }[], names: string[], len: number): Record<string, number> {
  const out: Record<string, number> = {};
  const top = frames[frames.length - 1];
  if (!top) return out;
  for (const n of names) {
    const v = top.locals[n];
    if (v && v.t === "int") {
      const k = Number(v.v);
      if (Number.isInteger(k) && k >= 0 && k < len) out[n] = k;
    }
  }
  return out;
}


/**
 * Which sequence variables each cursor addresses, from the executed source text: `x[... c ...]` puts
 * c in x's set, and `m = f(a, b)` hands m's sequences to a and b (two hops, as in discoverCursors).
 * A cursor is only drawn on a panel whose variable is in its set (or when the panel's name is unknown).
 */
export function cursorTargets(sources: Iterable<CursorSource>, whole = false): Map<string, Set<string>> {
  // `whole`: a list in a field is named by its path (`self.cells`), not by the field alone.
  const subscripted = whole
    ? /(?<![\w$.]|->)([A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*){0,6})((?:[ \t]*\[[^\[\]\n]+\])+)/g
    : /(?<!\w)([A-Za-z_]\w*)((?:[ \t]*\[[^\[\]\n]+\])+)/g;
  const out = new Map<string, Set<string>>();
  const add = (c: string, base: string) => { (out.get(c) ?? out.set(c, new Set()).get(c)!).add(base); };
  const assigns: [string, string[]][] = [];
  for (const source of sources) {
    if (!source.text) continue;
    const src = { text: readable(source.text) };
    for (const m of src.text.matchAll(subscripted)) {
      for (const sub of m[2].matchAll(/\[([^\[\]\n]+)\]/g)) for (const id of positions(sub[1])) add(id, m[1]);
    }
    for (const m of src.text.matchAll(/(?<!\w)([A-Za-z_]\w*)\.charAt\s*\(\s*([^)\n]+)\)/g)) for (const id of positions(m[2])) add(id, m[1]);
    for (const [bound, iter] of loopBounds(src.text)) { const t = out.get(iter); if (t) for (const b of t) add(bound, b); }
    for (const m of src.text.matchAll(assignment())) if (!m[2]) assigns.push([m[1], positionSources(rhsOf(m[3]))]);
  }
  for (let hop = 0; hop < 2; hop++) for (const [lhs, rhs] of assigns) { const t = out.get(lhs); if (t) for (const r of rhs) for (const b of t) add(r, b); }
  return out;
}

/**
 * Evidence-backed index windows: pairs that co-occur in a slice, substring,
 * two-pointer while, or a for-loop whose bounds are both identifiers
 * (`for (i = l; i <= r; i++)` → window l..r). Names are captions only — the
 * pair must appear in the executed source. Lifetime is decided at draw time
 * (both ints in bounds).
 */
export function discoverWindows(sources: Iterable<CursorSource>): [string, string][] {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  const add = (a: string, b: string) => {
    if (!a || !b || a === b) return;
    const key = a < b ? `${a}\0${b}` : `${b}\0${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push([a, b]);
  };
  const onlyId = (s: string) => {
    const t = s.trim();
    return /^[A-Za-z_]\w*$/.test(t) ? t : null;
  };
  for (const source of sources) {
    if (!source.text) continue;
    const src = { text: readable(source.text) };
    for (const m of src.text.matchAll(/\[[ \t]*([A-Za-z_]\w*)[ \t]*:[ \t]*([A-Za-z_]\w*)[ \t]*\]/g)) add(m[1], m[2]);
    for (const m of src.text.matchAll(/\.(?:substring|slice|substr)\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)/g)) add(m[1], m[2]);
    // Two-pointer scans: inclusive (<=) or exclusive (<) bounds.
    for (const m of src.text.matchAll(/while\s*\(?\s*([A-Za-z_]\w*)\s*<=\s*([A-Za-z_]\w*)/g)) add(m[1], m[2]);
    for (const m of src.text.matchAll(/while\s*\(?\s*([A-Za-z_]\w*)\s*<\s*([A-Za-z_]\w*)/g)) add(m[1], m[2]);
    // C/Java for-loop window: both ends must be bare identifiers (not `n - 1`).
    for (const m of src.text.matchAll(/for\s*\([^;]{0,200}?([A-Za-z_]\w*)\s*=\s*([^;]{1,200});\s*\1\s*(?:<=|<)\s*([^;]{1,200});/g)) {
      const lo = onlyId(m[2]);
      const hi = onlyId(m[3]);
      if (lo && hi) add(lo, hi);
    }
    // Python: for i in range(lo, hi) — same window when both are identifiers.
    for (const m of src.text.matchAll(/for\s+[A-Za-z_]\w*\s+in\s+range\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)/g)) {
      add(m[1], m[2]);
    }
  }
  return out;
}

/**
 * Pairs a `while a <= b` loop tests: both ends belong to the range, so `a > b`
 * is an empty range and everything outside it is out of play.
 */
export function inclusiveWindows(sources: Iterable<CursorSource>): Set<string> {
  const out = new Set<string>();
  for (const src of sources) {
    for (const m of readable(src.text ?? "").matchAll(/while\s*\(?\s*([A-Za-z_]\w*)\s*<=\s*([A-Za-z_]\w*)\s*[):&|]/g)) out.add(`${m[1]}\0${m[2]}`);
  }
  return out;
}

/**
 * Whether the text shows `array` being compared at exactly the positions the
 * bounds name: `a[mid]` with `mid` worked out from `lo` or `hi`. An offset
 * (`a[mid - 1]`) means the bounds count differently from the slots.
 */
const indexed = new Map<string, boolean>();
/** The answer depends on the text alone, and every frame of a scrub asks again. */
export function boundsIndex(text: string, array: string, lo: string, hi: string): boolean {
  const key = `${array}\0${lo}\0${hi}\0${text}`;
  let hit = indexed.get(key);
  if (hit === undefined) {
    if (indexed.size >= 256) indexed.clear();
    indexed.set(key, hit = comparesAtBounds(readable(text), array, lo, hi));
  }
  return hit;
}

function comparesAtBounds(text: string, array: string, lo: string, hi: string): boolean {
  if (![array, lo, hi].every((n) => /^[A-Za-z_]\w*$/.test(n))) return false;
  const near = new Set([lo, hi]);
  for (const m of text.matchAll(new RegExp(`\\b([A-Za-z_]\\w*)\\s*=(?!=)[^;\\n]*\\b(?:${lo}|${hi})\\b`, "g"))) near.add(m[1]);
  // Word by word: a pattern per name per subscript is their product.
  const mentions = (s: string) => s.match(/\w+/g)?.some((word) => near.has(word)) ?? false;
  let direct = false;
  for (const line of text.split("\n")) {
    const compared = /^\s*(?:\}\s*)?(?:else\s+)?(?:if|elif|while)\b/.test(line);
    for (const m of line.matchAll(new RegExp(`(?<![\\w.])${array}\\[([^\\[\\]]+)\\]`, "g"))) {
      const index = m[1].trim();
      if (!mentions(index)) continue;
      if (!near.has(index)) return false;
      if (compared) direct = true;
    }
  }
  return direct;
}

/**
 * Bounds of a loop whose variable is later used as an index.
 * `for i in range(lo, hi)` and `for (i = lo; i <= hi; i++)`.
 * The names are whatever the source writes, not a fixed vocabulary.
 */
function loopBounds(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const m of text.matchAll(/for\s+([A-Za-z_]\w*)\s+in\s+range\s*\(((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*)\)/g)) {
    for (const id of argsOf(m[2]).flatMap((part) => positionSources(part))) if (id !== m[1]) out.push([id, m[1]]);
  }
  for (const m of text.matchAll(/for\s*\([^;]{0,200}?([A-Za-z_]\w*)\s*=\s*([^;]{1,200});\s*\1\s*(?:<=|<|>=|>)\s*([^;]{1,200});/g)) {
    for (const id of [m[2], m[3]].flatMap((part) => positionSources(part))) if (id !== m[1]) out.push([id, m[1]]);
  }
  return out;
}

/**
 * Fields a cursor is advanced along by these lines: `x = x.next`, `x = x->next`.
 * Reading a field once (`n = x.next`) is not walking: rewiring does that both ways.
 */
export function walkedFields(lines: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const line of new Set(lines)) {
    if (line.length > 400) continue; // the search below is quadratic in a line, and no walk needs a long one
    for (const m of line.matchAll(/\b([A-Za-z_]\w*(?:(?:\.|->)\w+)*)\s*=\s*\1((?:\s*(?:\.|->)\s*[A-Za-z_]\w*)+)(?![\w(\[])/g)) {
      for (const field of m[2].split(/\.|->/)) if (field.trim()) out.add(field.trim());
    }
  }
  return out;
}
