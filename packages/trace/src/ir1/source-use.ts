/**
 * What the statements that ran say the program does with a container or a node. The recorded
 * state cannot tell on a run that never held two elements, or never grew a second child, and then
 * one program is drawn one way on one input and another way on the next. The source only narrows
 * what the run left open: a statement the run never reached counts for nothing.
 */
import { analysisLines } from "./stream";
import type { IrEvent } from "./types";

export type EndUse = "stack" | "front stack" | "queue";

/** A call's end (the front or the back) and whether it adds. */
type End = [front: boolean, adds: boolean];
const BACK_IN: End = [false, true], BACK_OUT: End = [false, false], FRONT_IN: End = [true, true], FRONT_OUT: End = [true, false];
const scripted: Record<string, End> = { push: BACK_IN, unshift: FRONT_IN, pop: BACK_OUT, shift: FRONT_OUT };
const native: Record<string, End> = { push_back: BACK_IN, emplace_back: BACK_IN, push_front: FRONT_IN, emplace_front: FRONT_IN, pop_back: BACK_OUT, pop_front: FRONT_OUT };
const CALLS: Record<string, Record<string, End>> = {
  python: { append: BACK_IN, appendleft: FRONT_IN, pop: BACK_OUT, popleft: FRONT_OUT },
  java: {
    push: FRONT_IN, addFirst: FRONT_IN, offerFirst: FRONT_IN, add: BACK_IN, addLast: BACK_IN, offer: BACK_IN, offerLast: BACK_IN,
    pop: FRONT_OUT, poll: FRONT_OUT, pollFirst: FRONT_OUT, remove: FRONT_OUT, removeFirst: FRONT_OUT, pollLast: BACK_OUT, removeLast: BACK_OUT,
  },
  cpp: native, c: native, javascript: scripted, typescript: scripted,
};
/**
 * Limits on what is searched: each question reads the source once, so a recording with endless
 * names or lines would otherwise cost their product. Past a limit a question finds no evidence.
 */
const MAX_LINE = 400, MAX_LINES = 5000, MAX_NAMES = 16, MAX_QUESTIONS = 64;

const literal = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class SourceUse {
  private read?: { lang: string; lines: string[]; ran: string[] }[];
  private readonly known = new Map<string, unknown>();

  constructor(private readonly events: readonly IrEvent[]) {}

  private sources() {
    if (this.read) return this.read;
    const at = new Set<string>();
    for (const e of this.events) if (e.k !== "source" && e.loc) at.add(`${e.loc.f}:${e.loc.l}`);
    const comment = /^\s*(?:#|\/\/)/;
    return (this.read = this.events.flatMap((e) => {
      if (e.k !== "source") return [];
      const lines = analysisLines(e.text ?? "").slice(0, MAX_LINES).map((l) => (comment.test(l) ? "" : l.slice(0, MAX_LINE)));
      return [{ lang: e.lang, lines, ran: lines.filter((l, i) => l && at.has(`${e.fid}:${i + 1}`)) }];
    }).slice(0, 8));
  }

  /** One answer to each question; a new one past the limit finds nothing. */
  private once<T>(key: string, none: T, ask: () => T): T {
    let found = this.known.get(key) as T | undefined;
    if (found === undefined) {
      if (this.known.size >= MAX_QUESTIONS) return none;
      this.known.set(key, (found = ask()));
    }
    return found;
  }

  /** Which ends the calls that ran against any of `names` add to and take from. */
  ends(names: Iterable<string>): EndUse | null {
    const wanted = [...new Set(names)].sort().slice(0, MAX_NAMES);
    return this.once<EndUse | null>(`ends ${JSON.stringify(wanted)}`, null, () => this.readEnds(wanted));
  }

  private readEnds(names: string[]): EndUse | null {
    if (!names.length) return null;
    const call = new RegExp(String.raw`(?<![\w$])(?:${names.map(literal).join("|")})\s*(?:\.|->)\s*(\w+)\s*\(([^()]{0,40})`, "g");
    const added = new Set<boolean>(), removed = new Set<boolean>();
    for (const { lang, ran } of this.sources()) {
      const calls = CALLS[lang];
      if (!calls) continue;
      for (const line of ran) {
        for (const m of line.matchAll(call)) {
          const [, method, args] = m;
          // Putting in or taking out at a stated position is an end only when the position is the first.
          let end: End | undefined = Object.hasOwn(calls, method) ? calls[method] : undefined;
          if (lang === "python" && method === "pop" && !/^\s*(?:-1\s*)?\)?$/.test(args)) end = /^\s*0\s*$/.test(args) ? FRONT_OUT : undefined;
          if (lang === "python" && method === "insert") end = /^\s*0\s*,/.test(args) ? FRONT_IN : undefined;
          if (lang === "java" && method === "add" && /^\s*[\w.]+\s*,/.test(args)) end = /^\s*0\s*,/.test(args) ? FRONT_IN : undefined;
          if (lang === "java" && method === "remove" && args.trim()) end = undefined;
          if (!end) {
            // It also takes from the middle: these calls do not say it is used at its ends.
            if (method === "insert" || method === "add" || method === "remove" || method === "pop" || method === "erase" || method === "splice") return null;
            continue;
          }
          (end[1] ? added : removed).add(end[0]);
        }
      }
    }
    if (!added.size || !removed.size) return null;
    if (added.size > 1 || removed.size > 1 || [...added][0] !== [...removed][0]) return "queue";
    return added.has(true) ? "front stack" : "stack";
  }

  /** Whether a statement that ran passes a whole list called one of `names` to something that reads all of it. */
  readWhole(names: Iterable<string>): boolean {
    const wanted = [...new Set(names)].sort().slice(0, MAX_NAMES);
    return wanted.length > 0 && this.once(`whole ${JSON.stringify(wanted)}`, false, () => this.readsWhole(wanted));
  }

  private readsWhole(wanted: string[]): boolean {
    const any = `(?:${wanted.map(literal).join("|")})`;
    const whole = new RegExp(String.raw`(?<![\w$])(?:sum|max|min|sorted|reversed|print|println|accumulate|max_element|min_element|Arrays\.stream|Arrays\.toString)\s*\(\s*\*?\s*${any}(?:\.begin\(\))?\s*[),]|(?<![\w$])join\s*\(\s*${any}\s*[),]`);
    return this.sources().some((s) => s.ran.some((l) => whole.test(l)));
  }

  /**
   * Fields of `type`, out of `candidates`, that the run read and that the source gives a new node of
   * the same type: a child slot this input never filled is still a child slot. A field the run never
   * looked at is not one, whatever the source would have put there.
   */
  nodeFields(type: string, candidates: string[]): string[] {
    const leaf = type.split(/\.|::/).at(-1)!;
    if (!candidates.length || !/^[A-Za-z_]\w*$/.test(leaf)) return [];
    const fields = candidates.slice(0, MAX_NAMES);
    return this.once<string[]>(`fields ${JSON.stringify([leaf, fields])}`, [], () => this.readFields(leaf, fields));
  }

  private readFields(leaf: string, candidates: string[]): string[] {
    const made = String.raw`(?:new\s+)?(?:[\w]+\.)?${leaf}\s*[({]`;
    const built = new RegExp(String.raw`(?<![\w$.])([A-Za-z_]\w*)\s*=(?!=)\s*${made}`);
    const lines = this.sources().flatMap((s) => s.lines);
    const nodes = [...new Set(lines.flatMap((l) => built.exec(l)?.[1] ?? []))].slice(0, MAX_NAMES);
    const value = nodes.length ? `(?:${made}|(?:${nodes.map(literal).join("|")})(?![\\w$.(\\[]))` : made;
    const ran = this.sources().flatMap((s) => s.ran);
    return candidates.filter((field) => {
      const given = new RegExp(String.raw`(?:\.|->)\s*${literal(field)}\s*=(?!=)\s*${value}`);
      const read = new RegExp(String.raw`(?:\.|->)\s*${literal(field)}(?![\w$])(?!\s*=(?!=))`);
      return ran.some((l) => read.test(l)) && lines.some((l) => given.test(l));
    });
  }
}
