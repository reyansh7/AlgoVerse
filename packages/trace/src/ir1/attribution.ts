/**
 * Where a store was observed is not always the statement that wrote it.
 * Debuggers often stop on the next line, after the assignment has already
 * happened. The cause is the statement that assigns the name, when the
 * recording and the source identify exactly one. Otherwise the observed
 * line stands, and nothing is guessed.
 */
import type { IrEvent } from "./types";

const NAME = /^[A-Za-z_]\w*$/;

/** True when this source line writes `name` (assignment or increment). */
export function assignsName(line: string, name: string): boolean {
  if (!NAME.test(name)) return false;
  const body = line.replace(/\/\/.*$/, "").replace(/#.*$/, "");
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const id = `(^|[^\\w.])${n}\\b`;
  if (new RegExp(`${id}\\s*(\\+\\+|--)`).test(body)) return true;
  if (new RegExp(`(^|[^\\w.])(\\+\\+|--)\\s*${n}\\b`).test(body)) return true;
  // `=` / `+=` / …, but not `==`, `!=`, `<=`, `>=`.
  if (new RegExp(`${id}\\s*(?:[+\\-*/%]=|=(?!=))`).test(body)) return true;
  return false;
}

/** A statement that runs further up than this is not traced to where it starts. */
const MAX_STATEMENT = 1_000;
/** Found once per line of a recording, however many writes stop there. */
const STARTS = new WeakMap<IrEvent[], Map<string, number>>();
function startOf(events: IrEvent[], loc: { f: number; l: number }, lineAt: (at: { f: number; l: number }) => string): number {
  let known = STARTS.get(events);
  if (!known) STARTS.set(events, (known = new Map()));
  const key = `${loc.f}:${loc.l}`;
  let start = known.get(key);
  if (start === undefined) known.set(key, (start = statementStart(loc, lineAt)));
  return start;
}

/** The first line of the statement `loc` continues, when the text shows it continues one. */
function statementStart(loc: { f: number; l: number }, lineAt: (at: { f: number; l: number }) => string): number {
  const code = (l: number) => lineAt({ f: loc.f, l }).replace(/\/\*.*?\*\/|\/\/.*$|(^|\s)#.*$/g, "$1").trim();
  let l = loc.l;
  while (l > 1) {
    const above = code(l - 1);
    // A finished statement or an opened block is never continued.
    if (!above || /[;{}]$/.test(above)) break;
    // The line opens with a spaced operator (`*p = 5` does not), or the one above cannot end a statement.
    const opens = /^(?:&&|\|\||\)|\.\w|[-+*/%&|^?:,]\s)/.test(code(l));
    if (!opens && !/(?:[=*/%&|^?(,.]|(?<!\+)\+|(?<!-)-)$/.test(above)) break;
    l--;
    // Where it starts is not known: the line the debugger stopped on is what was observed.
    if (loc.l - l >= MAX_STATEMENT) return loc.l;
  }
  return l;
}

/**
 * Line to highlight for a `var.set`. The observed line wins when it assigns
 * the name and the store is not a delayed debugger snapshot of a later write.
 * Otherwise the newest earlier stop in the same frame whose source assigns it,
 * limited to the current execution interval (frame enter/exit and intervening
 * stops that bind the name). If no stop does, and exactly one source line
 * between the previous stop and this one assigns it, that line is the cause.
 */
export function causalLoc(
  events: IrEvent[],
  e: IrEvent,
  lineAt: (loc: { f: number; l: number } | undefined) => string,
  atIndex?: number,
  /** The producer declares `loc:statement`: the location is the statement that ran. */
  exact = false,
): { f: number; l: number } | undefined {
  if (e.k !== "var.set" || e.loc?.f === undefined || e.loc.l === undefined) return undefined;
  const observed = { f: e.loc.f, l: e.loc.l };
  // A debugger stops on whichever line of a split statement its last instruction is on.
  if (exact) return { f: observed.f, l: startOf(events, observed, lineAt) };
  const observedLine = lineAt(observed);
  // Delayed debugger stores (JDI): the stop lands on a writing line before that
  // line runs, so the recorded value is still the previous one. Prefer the
  // preceding executed writer when the observed line would narrate a regression.
  const delayed =
    assignsName(observedLine, e.name) &&
    e.v !== undefined &&
    priorValueContradicts(events, e, atIndex);
  if (assignsName(observedLine, e.name) && !delayed) return observed;
  let prevStop: { f: number; l: number } | undefined;
  const start = resolveEventIndex(events, e, atIndex);
  for (let i = start - 1; i >= 0; i--) {
    const n = events[i];
    if (n.seq >= e.seq) continue;
    if (n.fr !== undefined && e.fr !== undefined && n.fr !== e.fr) continue;
    if (n.k === "frame.enter" || n.k === "frame.exit") break;
    if ((n.k !== "line" && n.k !== "branch") || n.loc?.f === undefined || n.loc.l === undefined) continue;
    const loc = { f: n.loc.f, l: n.loc.l };
    prevStop ??= loc;
    if (assignsName(lineAt(loc), e.name)) return loc;
    // Nearest preceding stop that does not write this name ends the interval.
    // Do not reuse an older assignment beyond it (e.g. `x = 0` before `for x in …`).
    break;
  }
  if (!prevStop || prevStop.f !== observed.f || prevStop.l >= observed.l) return observed;
  const hits: { f: number; l: number }[] = [];
  for (let l = prevStop.l + 1; l < observed.l; l++) {
    const loc = { f: observed.f, l };
    if (assignsName(lineAt(loc), e.name)) hits.push(loc);
  }
  return hits.length === 1 ? hits[0] : observed;
}

function resolveEventIndex(events: IrEvent[], e: IrEvent, atIndex?: number): number {
  if (atIndex !== undefined && events[atIndex] === e) return atIndex;
  if (atIndex !== undefined && events[atIndex]?.seq === e.seq) return atIndex;
  for (let i = events.length - 1; i >= 0; i--) if (events[i] === e || events[i]?.seq === e.seq) return i;
  return events.length;
}

/** True when an earlier store of the same name already holds `e.v` (delayed stop). */
function priorValueContradicts(events: IrEvent[], e: IrEvent, atIndex?: number): boolean {
  if (e.k !== "var.set" || e.v === undefined) return false;
  const start = resolveEventIndex(events, e, atIndex);
  const key = valueKey(e.v);
  for (let i = start - 1; i >= 0; i--) {
    const n = events[i];
    if (n.fr !== undefined && e.fr !== undefined && n.fr !== e.fr) continue;
    if (n.k === "frame.enter" || n.k === "frame.exit") break;
    if (n.k !== "var.set" || n.name !== e.name || n.v === undefined) continue;
    return valueKey(n.v) === key;
  }
  return false;
}

function valueKey(v: { t: string; v?: unknown; oid?: number }): string {
  if (v.t === "ref") return `ref:${v.oid ?? ""}`;
  return `${v.t}:${JSON.stringify(v.v)}`;
}
