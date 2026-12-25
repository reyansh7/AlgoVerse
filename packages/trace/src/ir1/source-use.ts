/**
 * What the statements that ran say the program does with a container or a node. The recorded
 * state cannot tell on a run that never held two elements, or never grew a second child, and then
 * one program is drawn one way on one input and another way on the next. The source only narrows
 * what the run left open: a statement the run never reached counts for nothing.
 */
import { executedLines } from "./followed";
import { literal } from "./graph-evidence";
import { blocksByIndent, codeOf, endOfCall, namesEndCalls } from "./language";
import { analysisLines } from "./stream";
import type { IrEvent } from "./types";

export type EndUse = "stack" | "front stack" | "queue";

/**
 * Limits on what is searched: each question reads the source once, so a recording with endless
 * names or lines would otherwise cost their product. Past a limit a question finds no evidence.
 */
const MAX_LINE = 400, MAX_LINES = 5000, MAX_NAMES = 16, MAX_QUESTIONS = 64;


/**
 * ``lines`` with the body of every function none of whose lines ran left out. A branch not taken
 * stays: another input takes it. A function nobody called says nothing about this run.
 */
function entered(lang: string, lines: string[], ran: ReadonlySet<number>): string[] {
  const code = lines.map((l) => codeOf(lang, l));
  const dropped = new Set<number>();
  if (blocksByIndent(lang)) {
    const indent = (l: string) => l.length - l.trimStart().length;
    code.forEach((head, i) => {
      if (!/^\s*(?:async\s+)?def\b/.test(head)) return;
      let end = i + 1;
      while (end < code.length && (!code[end].trim() || indent(code[end]) > indent(head))) end++;
      const body = [...Array(end - i - 1).keys()].map((k) => i + 1 + k);
      if (body.length && !body.some((k) => ran.has(k + 1))) body.forEach((k) => dropped.add(k));
    });
  } else {
    code.forEach((head, i) => {
      const named = /([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*|noexcept\s*|override\s*|throws\s+[\w.,\s]+)?\{/.exec(head);
      if (!named || /^(?:if|for|while|switch|catch)$/.test(named[1])) return;
      let depth = 0, end = i, opened = false;
      for (let at = i; at < code.length; at++) {
        for (const ch of at === i ? code[at].slice(named.index) : code[at]) {
          if (ch === "{") { depth++; opened = true; }
          else if (ch === "}") depth--;
        }
        end = at;
        if (opened && depth <= 0) break;
      }
      const body = [...Array(end - i + 1).keys()].map((k) => i + k);
      if (!body.some((k) => ran.has(k + 1))) body.forEach((k) => dropped.add(k));
    });
  }
  return lines.filter((_, i) => !dropped.has(i));
}

export class SourceUse {
  private read?: { fid: number; lang: string; lines: string[]; ran: string[]; live: string[] }[];
  private readonly known = new Map<string, unknown>();

  constructor(private readonly events: readonly IrEvent[]) {}

  private sources() {
    if (this.read) return this.read;
    const at = executedLines(this.events);
    const comment = /^\s*(?:#|\/\/)/;
    return (this.read = this.events.flatMap((e) => {
      if (e.k !== "source") return [];
      const lines = analysisLines(e.text ?? "").slice(0, MAX_LINES).map((l) => (comment.test(l) ? "" : l.slice(0, MAX_LINE)));
      const numbers = new Set(lines.flatMap((_, i) => (at.has(`${e.fid}:${i + 1}`) ? [i + 1] : [])));
      return [{ fid: e.fid, lang: e.lang, lines, ran: lines.filter((l, i) => l && numbers.has(i + 1)),
        live: entered(e.lang, lines, numbers) }];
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

  /**
   * Which ends the calls against any of `names` add to and take from, on the lines ("file:line")
   * that ran in the functions that changed the container: a container of the same name in
   * another function is another container.
   */
  ends(names: Iterable<string>, ranThere: Iterable<string>): EndUse | null {
    const wanted = [...new Set(names)].sort().slice(0, MAX_NAMES);
    const at = [...new Set(ranThere)].sort().slice(0, MAX_LINES);
    return this.once<EndUse | null>(`ends ${JSON.stringify([wanted, at])}`, null, () => this.readEnds(wanted, at));
  }

  private readEnds(names: string[], at: string[]): EndUse | null {
    if (!names.length) return null;
    const call = new RegExp(String.raw`(?<![\w$])(?:${names.map(literal).join("|")})\s*(?:\.|->)\s*(\w+)\s*\(([^()]{0,40})`, "g");
    const added = new Set<boolean>(), removed = new Set<boolean>();
    const files = new Map(this.sources().map((s) => [s.fid, s]));
    for (const where of at) {
      const [fid, number] = where.split(":").map(Number);
      const file = files.get(fid);
      if (!file || !namesEndCalls(file.lang)) continue;
      const { lang } = file;
      for (const line of [codeOf(lang, file.lines[number - 1] ?? "")]) {
        for (const m of line.matchAll(call)) {
          const [, method, args] = m;
          const end = endOfCall(lang, method, args);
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
    const lines = this.sources().flatMap((s) => s.live);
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
