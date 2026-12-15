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
  if (new RegExp(`${id}\\s*([+\\-*/%]?=)`).test(body)) return true;
  return false;
}

/**
 * Line to highlight for a `var.set`. The observed line wins when it assigns
 * the name. Otherwise the newest earlier stop in the same frame whose source
 * assigns it. If no stop does, and exactly one source line between the
 * previous stop and this one assigns it, that line is the cause.
 */
export function causalLoc(
  events: IrEvent[],
  e: IrEvent,
  lineAt: (loc: { f: number; l: number } | undefined) => string,
): { f: number; l: number } | undefined {
  if (e.k !== "var.set" || e.loc?.f === undefined || e.loc.l === undefined) return undefined;
  const observed = { f: e.loc.f, l: e.loc.l };
  if (assignsName(lineAt(observed), e.name)) return observed;
  let prevStop: { f: number; l: number } | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const n = events[i];
    if (n.seq >= e.seq) continue;
    if (n.fr !== undefined && e.fr !== undefined && n.fr !== e.fr) continue;
    if (n.k === "frame.enter" || n.k === "frame.exit") break;
    if ((n.k !== "line" && n.k !== "branch") || n.loc?.f === undefined || n.loc.l === undefined) continue;
    const loc = { f: n.loc.f, l: n.loc.l };
    prevStop ??= loc;
    if (assignsName(lineAt(loc), e.name)) return loc;
  }
  if (!prevStop || prevStop.f !== observed.f || prevStop.l >= observed.l) return observed;
  const hits: { f: number; l: number }[] = [];
  for (let l = prevStop.l + 1; l < observed.l; l++) {
    const loc = { f: observed.f, l };
    if (assignsName(lineAt(loc), e.name)) hits.push(loc);
  }
  return hits.length === 1 ? hits[0] : observed;
}
