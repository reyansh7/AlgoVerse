/**
 * Whether the run moved along a table's entries, which is what makes a list of positions (or a map
 * of names) a set of links. Every value comes from the recording. The source only says which
 * statement made an assignment or a call, so that numbers which happen to line up are not a step,
 * and a statement the run never reached counts for nothing.
 */
import { literal } from "./graph-evidence";
import { analysisLines } from "./stream";
import { apply, emptyState, entryAt, frameOf, running, valueKey, type ObjState, type State } from "./replay";
import type { IrEvent, Loc, Value } from "./types";

/** Limits past which a question finds no evidence, so that hostile input cannot multiply the work. */
const MAX_LINE = 400, MAX_LINES = 5000, MAX_FILES = 8, MAX_NAMES = 16, MAX_PASSES = 8, MAX_TRIES = 2000;
const MAX_TABLES = 16, MAX_COMPARED = 2_000_000;
/** An entry of a table: where it is and what it holds, each as `valueKey` spells it. */
export const pair = (at: string, value: string) => `${at}\0${value}`;

const anyOf = (names: readonly string[]) => `(?:${names.slice(0, MAX_NAMES).map(literal).join("|")})`;
const reading = (names: readonly string[]) => String.raw`(?<![\w$])${anyOf(names)}\s*(?:\[|(?:\.|->)\s*(?:get|at)\s*\()`;
const alone = (name: string) => String.raw`(?<![\w$.])${literal(name)}(?![\w$])`;

/** The entry of a list or map at `key`, as recorded. */
function entry(table: ObjState, key: Value): Value | undefined {
  if (table.kind === "dict") { const i = entryAt(table, key); return i < 0 ? undefined : table.entries[i][1]; }
  const i = key.t === "int" && "v" in key ? Number(key.v) : -1;
  return i >= 0 ? table.items[i] : undefined;
}

/** The statements a recording ran, as "file:line". */
export function executedLines(events: readonly IrEvent[]): Set<string> {
  const at = new Set<string>();
  for (const e of events) if (e.k !== "source" && e.loc) at.add(`${e.loc.f}:${e.loc.l}`);
  return at;
}

export class Followed {
  private read?: { text: Map<string, string>; ran: string[] };
  private named?: Map<number, Set<string>>;
  private readonly steps = new Map<string, string>();
  private readonly passes = new Map<string, boolean>();
  private readonly written = new Map<number, ReadonlySet<string>>();
  private readonly readBy = new Map<string, ReadonlySet<string>>();

  constructor(private readonly events: readonly IrEvent[]) {}

  /** The statements that ran, by "file:line". */
  private lines() {
    if (this.read) return this.read;
    const files = new Map<number, string[]>();
    for (const e of this.events) if (e.k === "source" && files.size < MAX_FILES) files.set(e.fid, analysisLines(e.text ?? "").slice(0, MAX_LINES));
    const text = new Map<string, string>();
    for (const key of executedLines(this.events)) {
      const [f, l] = key.split(":").map(Number);
      const line = files.get(f)?.[l - 1]?.slice(0, MAX_LINE);
      if (line !== undefined && !/^\s*(?:#|\/\/)/.test(line)) text.set(key, line);
    }
    return (this.read = { text, ran: [...new Set(text.values())] });
  }

  private line(at: Loc | undefined): string {
    return (at && this.lines().text.get(`${at.f}:${at.l}`)) || "";
  }

  /** What the program called each object: its variables, parameters and fields. */
  namesOf(oid: number): string[] {
    if (!this.named) {
      const named = (this.named = new Map<number, Set<string>>());
      const call = (name: string, v: Value | undefined) => {
        if (v?.t !== "ref") return;
        (named.get(v.oid) ?? named.set(v.oid, new Set()).get(v.oid)!).add(name);
      };
      const fields = (entries: [Value, Value][]) => { for (const [k, v] of entries) if (k.t === "str") call(k.v, v); };
      const attrs = (snap: { attrs?: Record<string, Value> }) => { for (const [k, v] of Object.entries(snap.attrs ?? {})) call(k, v); };
      for (const e of this.events) {
        if (e.k === "var.set") call(e.name, e.v);
        else if (e.k === "frame.enter") for (const a of e.args ?? []) call(a.name, a.v);
        else if (e.k === "obj.new" && e.snap.kind === "object") { fields(e.snap.entries ?? []); attrs(e.snap); }
        // A field filled after construction, as `self.parent = ...` is.
        else if (e.k === "obj.mut" && e.op === "attr.set") { const k = e.path?.[0]; if (typeof k === "object" && k.t === "str") call(k.v, e.v); }
        else if (e.k === "obj.mut" && e.op === "replace" && e.snap?.kind === "object") attrs(e.snap);
      }
    }
    return [...(this.named.get(oid) ?? [])].sort();
  }

  /**
   * The statement by which the one at `at`, having set `name`, took the value out of one of `tables`
   * at the name's own value: `x = t[x]` itself, or the `y = t[x]` that also ran before `x = y`.
   * Empty when there is none.
   */
  stepsBy(name: string, at: Loc | undefined, tables: readonly string[]): string {
    if (!tables.length || !/^[A-Za-z_$][\w$]*$/.test(name)) return "";
    const line = this.line(at);
    if (!line) return "";
    const key = JSON.stringify([name, line, tables]);
    let known = this.steps.get(key);
    if (known === undefined) {
      if (this.steps.size >= MAX_TRIES) return "";
      this.steps.set(key, (known = this.readStep(name, line, tables)));
    }
    return known;
  }

  private readStep(name: string, line: string, tables: readonly string[]): string {
    const same = alone(name);
    if (new RegExp(`${same}\\s*(?:,[^=;]{0,60})?=(?!=)[^;]{0,80}?${reading(tables)}[^;]{0,80}?${same}`).test(line)) return line;
    const back = new RegExp(`${same}\\s*=(?!=)\\s*([A-Za-z_]\\w*)(?![\\w$\\[(])`).exec(line)?.[1];
    if (!back) return "";
    const via = new RegExp(`${alone(back)}\\s*=(?!=)\\s*[\\w.$]{0,60}?${reading(tables)}\\s*${same}`);
    return this.lines().ran.find((l) => via.test(l)) ?? "";
  }

  /**
   * Whether, in frame `fr`, the table that `line` reads under one of `names` is this object. Two
   * functions may each have a list of the same name; only the one being read counts.
   */
  holds(state: State, fr: number | undefined, names: readonly string[], line: string, oid: number): boolean {
    const top = state.frames.indexOf(frameOf(state, fr) ?? state.frames[state.frames.length - 1]);
    if (top < 0) return false;
    const bound = (name: string) => {
      for (let i = top; i >= 0; i--) { const v = state.frames[i].locals[name]; if (v) return v; }
      return undefined;
    };
    const field = (owner: Value | undefined, name: string) => {
      const o = owner?.t === "ref" ? state.objects.get(owner.oid) : undefined;
      const found = o?.kind === "object" ? o.entries[entryAt(o, `s:${name}`)]?.[1] : undefined;
      return found?.t === "ref" ? found.oid : undefined;
    };
    return names.slice(0, MAX_NAMES).some((name) => {
      const read = new RegExp(String.raw`(?:(?<![\w$])([A-Za-z_]\w*)\s*(?:\.|->)\s*|(?<![\w$.>]))${literal(name)}\s*(?:\[|(?:\.|->)\s*(?:get|at)\s*\()`).exec(line);
      if (!read) return false;
      if (read[1]) return field(bound(read[1]), name) === oid;
      const own = bound(name);
      if (own) return own.t === "ref" && own.oid === oid;
      // A field named bare, as inside a method: of an instance this frame holds.
      return Object.values(state.frames[top].locals).some((v) => field(v, name) === oid);
    });
  }

  /**
   * Every entry the run put in this object after making it, as `pair(at, value)`. A table that only
   * shares its name with the one records are stored in never received them.
   */
  writes(oid: number): ReadonlySet<string> {
    const cached = this.written.get(oid);
    if (cached) return cached;
    const found = new Set<string>();
    if (this.written.size >= MAX_TABLES) return found;
    const state = emptyState();
    let compared = 0;
    for (const e of this.events) {
      if ((e.k !== "obj.new" && e.k !== "obj.mut") || e.oid !== oid) continue;
      const before = state.objects.get(oid);
      // A whole-list or whole-map write, as some adapters report one assignment: what it changed.
      if (e.k === "obj.mut" && e.op === "replace" && before && (compared += before.items.length + before.entries.length) <= MAX_COMPARED) {
        const items = e.snap?.items ?? [], old = before.items;
        for (let i = 0; i < items.length; i++) if (valueKey(items[i]) !== valueKey(old[i])) found.add(pair(`i:${i}`, valueKey(items[i])));
        for (const [k, v] of e.snap?.entries ?? []) if (valueKey(entry(before, k)) !== valueKey(v)) found.add(pair(valueKey(k), valueKey(v)));
      } else if (e.k === "obj.mut" && e.op === "set") {
        const at = e.path?.[0];
        if (at !== undefined) found.add(pair(typeof at === "number" ? `i:${at}` : valueKey(at), valueKey(e.v)));
      }
      apply(state, e);
    }
    this.written.set(oid, found);
    return found;
  }

  /**
   * Whether the run took a step along this object: a name set to the entry at its own value, or a
   * function calling itself with the entry at its own argument. One is enough on any input.
   */
  along(oid: number, names: readonly string[]): boolean {
    const key = JSON.stringify([oid, names]);
    let known = this.passes.get(key);
    if (known === undefined) {
      if (this.passes.size >= MAX_PASSES) return false;
      this.passes.set(key, (known = this.walk(oid, names)));
    }
    return known;
  }

  private walk(oid: number, names: readonly string[]): boolean {
    const state = emptyState();
    const values = new Map<string, Value>();
    const fns = new Map<number, string>();
    const at = new Map<number, Loc>();
    // The value of `from`'s entry is `to`, or its entry's entry is, on a line that says so.
    const moved = (from: Value, to: Value, line: string) => {
      const table = state.objects.get(oid);
      if (!table || valueKey(from) === valueKey(to)) return false;
      const once = entry(table, from);
      if (once === undefined) return false;
      if (valueKey(once) === valueKey(to)) return true;
      const twice = new RegExp(`${reading(names)}\\s*${reading(names)}`).test(line) ? entry(table, once) : undefined;
      return twice !== undefined && valueKey(twice) === valueKey(to);
    };
    for (const e of this.events) {
      if (e.k === "line") at.set(e.fr, e.loc);
      else if (e.k === "var.set" && e.fr !== undefined) {
        const name = `${e.fr}:${e.name}`;
        const before = values.get(name);
        values.set(name, e.v);
        if (before && moved(before, e.v, this.line(e.loc))) {
          const read = this.stepsBy(e.name, e.loc, names);
          if (read && this.holds(state, e.fr, names, read, oid)) return true;
        }
      } else if (e.k === "frame.enter") {
        fns.set(e.fr, e.fn.name);
        // Not every adapter names the caller: it is then the frame running when the call was made.
        const caller = e.parent ?? running(state)?.fr;
        for (const a of e.args ?? []) {
          values.set(`${e.fr}:${a.name}`, a.v);
          if (caller === undefined || fns.get(caller) !== e.fn.name) continue;
          const before = values.get(`${caller}:${a.name}`);
          const line = this.line(at.get(caller));
          if (before && moved(before, a.v, line)) {
            const read = this.callsWith(e.fn.name, a.name, line, names);
            if (read && this.holds(state, caller, names, read, oid)) return true;
          }
        }
      }
      apply(state, e);
    }
    return false;
  }

  private callsWith(fn: string, parameter: string, line: string, tables: readonly string[]): string {
    if (!/^[A-Za-z_$][\w$]*$/.test(fn) || !line) return "";
    const call = String.raw`(?<![\w$])${literal(fn)}\s*\(`;
    const at = `\\s*${alone(parameter)}`;
    if (new RegExp(`${call}[^;]{0,80}?${reading(tables)}${at}`).test(line)) return line;
    const held = new RegExp(`([A-Za-z_]\\w*)\\s*=(?!=)\\s*[\\w.$]{0,60}?${reading(tables)}${at}`);
    return this.lines().ran.find((l) => {
      const next = held.exec(l)?.[1];
      return !!next && new RegExp(`${call}[^;]{0,80}?${alone(next)}`).test(line);
    }) ?? "";
  }

  /** The program's own functions, by the names it gave them, that ran a statement reading this object. */
  readers(oid: number, names: readonly string[]): ReadonlySet<string> {
    const key = JSON.stringify([oid, names]);
    const cached = this.readBy.get(key);
    if (cached) return cached;
    const found = new Set<string>();
    if (!names.length || this.readBy.size >= MAX_PASSES) return found;
    const read = new RegExp(reading(names));
    const state = emptyState();
    const fns = new Map<number, string>();
    for (const e of this.events) {
      apply(state, e);
      if (e.k === "frame.enter") fns.set(e.fr, e.fn.name);
      else if (e.k === "line" && fns.has(e.fr) && !found.has(fns.get(e.fr)!)) {
        const line = this.line(e.loc);
        if (read.test(line) && this.holds(state, e.fr, names, line, oid)) found.add(fns.get(e.fr)!);
      }
    }
    this.readBy.set(key, found);
    return found;
  }
}
