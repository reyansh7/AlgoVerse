/**
 * Which item of a sequence a `for` loop is on, from line events.
 *
 * An iteration is counted when a frame moves from a loop header into its body,
 * so two equal items stay two iterations even though the variable's value does
 * not change. The position is only reported while the sequence the loop was
 * entered on holds, at that position, the value the loop variable holds. A loop
 * that can be left early can also be re-entered unseen, so there the value must
 * be unique in the sequence. Anything else is silence.
 */
import { valueKey, type State } from "../replay";

export interface LoopHeader { item: string; source: string }

/** `for x in xs:`, `for (int x : xs)`, `for (const auto& x : xs)`. Plain names only. */
export function loopHeader(text: string): LoopHeader | null {
  const py = /^\s*for\s+([A-Za-z_]\w*)\s+in\s+([A-Za-z_]\w*)\s*:/.exec(text);
  if (py) return { item: py[1], source: py[2] };
  const c = /^\s*for\s*\(\s*[^;()]*?[\s&*>\]]([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\s*\)/.exec(text);
  return c ? { item: c[1], source: c[2] } : null;
}

/** Last source line (1-based) of the block the header on `head` opens. */
export function bodyEnd(lines: string[], head: number): number {
  const first = lines[head - 1] ?? "";
  if (/:\s*(#.*)?$/.test(first)) {
    const indent = first.search(/\S/);
    let end = head;
    for (let l = head + 1; l <= lines.length; l++) {
      const text = lines[l - 1];
      if (!text.trim()) continue;
      if (text.search(/\S/) <= indent) break;
      end = l;
    }
    return end;
  }
  const bare = (s: string) => s.replace(/\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "");
  let depth = 0, opened = false;
  for (let l = head; l <= lines.length; l++) {
    for (const ch of bare(lines[l - 1])) {
      if (ch === "{") { depth++; opened = true; }
      else if (ch === "}") depth--;
    }
    if (opened && depth <= 0) return l;
    // no brace: the body is the single statement that ends here
    if (!opened && l > head && /;\s*$/.test(bare(lines[l - 1]))) return l;
  }
  return head;
}

export interface Iteration {
  fr: number;
  head: number;
  end: number;
  item: string;
  source: string;
  oid: number;
  k: number;
  total: number;
}

export class LoopTracker {
  private last = new Map<number, number>();
  /** per frame, per header line: how far a loop has got and what it was entered on */
  private runs = new Map<number, Map<number, { n: number; end: number; oid?: number }>>();
  private active = new Map<number, Iteration[]>();

  private headers = new Map<string, { header: LoopHeader; end: number; leaves: boolean } | null>();

  constructor(private line: (fid: number, l: number) => string | undefined, private lines: (fid: number) => string[]) {}

  /** A source line is parsed once, however often it runs. */
  private loopAt(fid: number, l: number): { header: LoopHeader; end: number; leaves: boolean } | null {
    const key = `${fid}:${l}`;
    let hit = this.headers.get(key);
    if (hit === undefined) {
      const header = loopHeader(this.line(fid, l) ?? "");
      const end = header ? bodyEnd(this.lines(fid), l) : l;
      const leaves = header !== null && this.lines(fid).slice(l, end).some((t) => /\bbreak\b|\bgoto\b|\bcontinue\s+[A-Za-z_]/.test(t));
      this.headers.set(key, hit = header ? { header, end, leaves } : null);
    }
    return hit;
  }

  /** Feed one executed line. Returns the iteration that starts here, if any. */
  step(fr: number, fid: number, l: number, state: State): Iteration | null {
    const prev = this.last.get(fr);
    this.last.set(fr, l);
    let running = this.active.get(fr);
    if (running?.some((it) => l < it.head || l > it.end)) this.active.set(fr, running = running.filter((it) => l >= it.head && l <= it.end));
    const runs = this.runs.get(fr) ?? new Map<number, { n: number; end: number; oid?: number }>();
    this.runs.set(fr, runs);
    // Outside its block a loop is over, however it was left.
    for (const [head, run] of runs) if (l < head || l > run.end) runs.delete(head);
    // Reaching a header from above enters the loop afresh; from its body it goes round.
    if (this.loopAt(fid, l) && (prev === undefined || prev < l)) runs.delete(l);
    if (prev === undefined || prev === l) return null;
    const outer = this.loopAt(fid, prev);
    if (!outer || l <= prev || l > outer.end) return null;
    const { header, end, leaves } = outer;
    const run = runs.get(prev) ?? { n: 0, end };
    runs.set(prev, run);
    const k = run.n++;
    const found = this.resolve(fr, header, k, state, run.oid, leaves);
    if (k === 0) run.oid = found?.oid;
    if (!found) return null;
    const it: Iteration = { fr, head: prev, end, item: header.item, source: header.source, k, ...found };
    this.active.set(fr, [...(running ?? []).filter((x) => x.head !== prev), it]);
    return it;
  }

  /** The loops the innermost frame is inside right now, outermost first. */
  current(state: State): Iteration[] {
    const top = state.frames[state.frames.length - 1];
    return top ? this.active.get(top.fr) ?? [] : [];
  }

  private resolve(fr: number, header: LoopHeader, k: number, state: State, entered: number | undefined, unique: boolean): { oid: number; total: number } | null {
    const at = state.frames.findIndex((f) => f.fr === fr);
    if (at < 0) return null;
    const value = state.frames[at].locals[header.item];
    // Only this frame and the module's globals: a caller's local of the same name is another variable.
    const outermost = state.frames[0];
    // Runtime-made scopes are bracketed (`<module>`), as elsewhere in the engine.
    const label = outermost?.name;
    const module = label?.startsWith("<") ? outermost.locals[header.source] : undefined;
    const source = state.frames[at].locals[header.source] ?? module;
    // The loop keeps iterating what it was entered on, even if the name is bound to something else.
    const oid = k > 0 ? entered : source?.t === "ref" ? source.oid : undefined;
    if (!value || oid === undefined) return null;
    const o = state.objects.get(oid);
    if (!o || o.trunc || (o.kind !== "list" && o.kind !== "tuple") || k >= o.items.length) return null;
    const want = valueKey(value);
    if (valueKey(o.items[k]) !== want) return null;
    if (unique && o.items.filter((item) => valueKey(item) === want).length > 1) return null;
    return { oid, total: o.items.length };
  }
}
