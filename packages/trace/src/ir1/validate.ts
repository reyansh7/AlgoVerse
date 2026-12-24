/**
 * The shape check between reading a recording and analysing it. The reader
 * (stream.ts) checks the envelope; the analysers then dereference the fields of
 * each known kind, so a record that lacks one must be refused here rather than
 * crash them. As with a line that cannot be read, the recording is used up to the
 * bad record and no further. Unknown kinds and unknown fields are ignored
 * (spec section 11).
 */
import type { IrStream } from "./stream";

type Fields = Record<string, unknown>;

const isObject = (x: unknown): x is Fields => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isId = (x: unknown) => Number.isInteger(x);
const optional = (x: unknown, check: (x: unknown) => boolean) => x === undefined || check(x);
const listOf = (x: unknown, check: (x: unknown) => boolean) => Array.isArray(x) && x.every(check);

function isValue(x: unknown): boolean {
  if (!isObject(x) || !isText(x.t)) return false;
  if (x.t === "str") return isText(x.v);
  if (x.t === "ref") return isId(x.oid);
  return true;
}
const isNamed = (x: unknown) => isObject(x) && isText(x.name) && isValue(x.v);
const isPair = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(isValue);
const isSnapshot = (x: unknown) =>
  isObject(x) && isText(x.kind) &&
  optional(x.items, (v) => listOf(v, isValue)) &&
  optional(x.entries, (v) => listOf(v, isPair)) &&
  optional(x.attrs, (v) => isObject(v) && Object.values(v).every(isValue));
const isLoc = (x: unknown) => isObject(x) && isId(x.f) && isId(x.l);

/** The first field of a known kind that is missing or of the wrong type. */
function fault(e: Fields): string | null {
  const need = (checks: [string, (x: unknown) => boolean][]) => checks.find(([name, ok]) => !ok(e[name]))?.[0] ?? null;
  if (e.loc !== undefined && !isLoc(e.loc)) return "loc";
  switch (e.k) {
    case "source":
      return need([["fid", isId], ["text", (x) => optional(x, isText)], ["lang", (x) => optional(x, isText)], ["path", (x) => optional(x, isText)]]);
    case "frame.enter":
      return need([["fr", isId], ["fn", (x) => isObject(x) && isText(x.name)], ["args", (x) => optional(x, (a) => listOf(a, isNamed))]]);
    case "frame.exit":
      return need([["fr", isId], ["v", (x) => optional(x, isValue)]]);
    case "frame.resume":
      return need([["fr", isId]]);
    case "line":
    case "branch":
      return need([["loc", isLoc]]);
    case "var.set":
      return need([["name", isText], ["v", isValue]]);
    case "var.del":
      return need([["name", isText]]);
    case "obj.new":
      return need([["oid", isId], ["type", (x) => isObject(x) && isText(x.name)], ["snap", isSnapshot]]);
    case "obj.mut": {
      const stores = e.op === "set" || e.op === "attr.set" || e.op === "append" || e.op === "insert";
      return need([
        ["oid", isId],
        ["op", isText],
        ["path", (x) => optional(x, (p) => listOf(p, (step) => typeof step === "number" || isValue(step)))],
        ["v", (x) => (stores ? isValue(x) : optional(x, isValue))],
        ["old", (x) => optional(x, isValue)],
        ["perm", (x) => optional(x, (p) => listOf(p, isId))],
        ["snap", (x) => optional(x, isSnapshot)],
      ]);
    }
    case "obj.free":
      return need([["oid", isId]]);
    case "call.native":
      return need([["fn", isText], ["args", (x) => listOf(x, isValue)], ["self", (x) => optional(x, isValue)], ["v", (x) => optional(x, isValue)]]);
    case "compare":
      return need([["op", isText], ["l", isValue], ["r", isValue]]);
    case "exc.raise":
    case "exc.handled":
    case "exc.reraise":
      return need([["exc", (x) => isObject(x) && isText(x.type) && optional(x.args, (a) => listOf(a, isValue))]]);
    case "gap":
      return need([["reason", isText], ["scope", isText]]);
    case "diag":
      return need([["message", isText], ["data", (x) => optional(x, isObject)]]);
    default:
      return null;
  }
}

/** Events already checked, for a stream that grows while it is read. */
const CHECKED = new WeakMap<IrStream, { events: IrStream["events"]; count: number }>();

/** Cuts the stream before its first malformed record and reports it in `problems`. */
export function checkEvents(stream: IrStream): void {
  const events = stream.events;
  const seen = CHECKED.get(stream);
  for (let i = seen?.events === events ? Math.min(seen.count, events.length) : 0; i < events.length; i++) {
    const e = events[i] as unknown as Fields;
    const field = fault(e);
    if (field === null) continue;
    if (e.k === "source") stream.sources.delete(e.fid as number);
    events.length = i;
    stream.end = null;
    stream.corrupt = true;
    stream.problems.push(`seq ${String(e.seq)}: a ${String(e.k)} record has a missing or unreadable "${field}"; the recording is read only up to this record`);
  }
  CHECKED.set(stream, { events, count: events.length });
}
