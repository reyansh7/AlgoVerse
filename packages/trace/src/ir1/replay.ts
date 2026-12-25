/**
 * IR v1 replay (contract C4, first implementation): state at any `seq`
 * without re-running the program. State = objects (from `obj.new` snapshots +
 * `obj.mut` deltas, re-anchored by `checkpoint`) + observed frames and their
 * locals + current line. Pure data; `seek(seq)` starts from the nearest
 * in-memory checkpoint (every `every` events) and applies forward.
 */
import { indexesWrap } from "./language";
import type { IrEvent, Snapshot, TypeRef, Value } from "./types";

export interface ObjState {
  oid: number;
  type: TypeRef;
  kind: string;
  items: Value[]; // list/tuple/set items
  entries: [Value, Value][]; // dict entries in iteration order
  trunc?: boolean;
  /** the length the snapshot recorded, which can be more than the items it captured */
  len?: number;
}

export interface FrameState {
  fr: number;
  name: string;
  qualname?: string;
  /** compiler-made scope (producer flag), folded away by the call views */
  implicit?: boolean;
  fid?: number;
  parent?: number;
  line?: number;
  locals: Record<string, Value>;
  /** bindings the producer marked as the instance receiver */
  receivers?: string[];
  suspended?: boolean;
}

export interface State {
  seq: number;
  objects: Map<number, ObjState>;
  frames: FrameState[];
  done: boolean;
  /** A negative index counts from the end: true of Python, of no other release language. */
  wraps?: boolean;
  /** Presentation only: the objects that are not nodes of a drawn structure, each with whether the run
   *  made several of its type. Such an object is named by its type, not by the scalar it holds first. */
  plain?: ReadonlyMap<number, boolean>;
}

/** Where frame `fr` is on the stack, looked for from the innermost call out: that is nearly always the one asked for. */
export function frameIndex(s: State, fr: number | undefined): number {
  for (let i = s.frames.length - 1; i >= 0; i--) if (s.frames[i].fr === fr) return i;
  return -1;
}
export function frameOf(s: State, fr: number | undefined): FrameState | undefined {
  const i = frameIndex(s, fr);
  return i < 0 ? undefined : s.frames[i];
}

/**
 * Where each key of a long dict or set is, so that replaying n writes does not cost n squared.
 * Entries are stamped in the order they were added; a removal keeps the order of the others, so a
 * position is the rank of its stamp. The index hangs off the array, so a cleared, replaced or copied
 * container simply has none until it is asked again.
 */
interface KeyIndex { stamps: number[]; byKey: Map<string, number[]>; next: number }
const INDEXES = new WeakMap<object, KeyIndex>();
const ASKED = new WeakSet<object>();
const SHORT = 16;

function indexFor<T>(list: T[], keyOf: (x: T) => Value): KeyIndex {
  let index = INDEXES.get(list);
  if (index && index.stamps.length === list.length) return index;
  index = { stamps: [], byKey: new Map(), next: 0 };
  for (const x of list) stamp(index, valueKey(keyOf(x)));
  INDEXES.set(list, index);
  return index;
}
function stamp(index: KeyIndex, key: string) {
  const held = index.byKey.get(key);
  if (held) held.push(index.next);
  else index.byKey.set(key, [index.next]);
  index.stamps.push(index.next++);
}
/** The first position whose key is `key`, -1 when there is none. */
function positionOf<T>(list: T[], keyOf: (x: T) => Value, key: string): number {
  if (list.length < SHORT) return list.findIndex((x) => valueKey(keyOf(x)) === key);
  // A state is copied at every seek. A copy asked about only once is not worth indexing.
  if (!ASKED.has(list)) {
    ASKED.add(list);
    return list.findIndex((x) => valueKey(keyOf(x)) === key);
  }
  const index = indexFor(list, keyOf);
  const at = index.byKey.get(key)?.[0];
  if (at === undefined) return -1;
  let lo = 0, hi = index.stamps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index.stamps[mid] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function appendKeyed<T>(list: T[], x: T, key: string) {
  list.push(x);
  const index = INDEXES.get(list);
  if (index && index.stamps.length === list.length - 1) stamp(index, key);
}
function removeKeyed<T>(list: T[], at: number, key: string) {
  list.splice(at, 1);
  const index = INDEXES.get(list);
  if (!index || index.stamps.length !== list.length + 1) return;
  const held = index.byKey.get(key);
  if (held?.[0] !== index.stamps[at]) return void INDEXES.delete(list);
  held.shift();
  if (!held.length) index.byKey.delete(key);
  index.stamps.splice(at, 1);
}
const entryKey = (e: [Value, Value]) => e[0];
const itemKey = (v: Value) => v;

/** The position of `key` (a value, or its `valueKey`) in a dict or an object's attributes; -1 when absent. */
export function entryAt(o: ObjState, key: Value | string | undefined): number {
  return positionOf(o.entries, entryKey, typeof key === "string" ? key : valueKey(key));
}

/** The frame running now. A generator that has yielded is kept, but it is not this one. */
export function running(s: State): FrameState | undefined {
  for (let i = s.frames.length - 1; i >= 0; i--) if (!s.frames[i].suspended) return s.frames[i];
  return undefined;
}

export function emptyState(): State {
  return { seq: 0, objects: new Map(), frames: [], done: false };
}

export function cloneState(s: State): State {
  const objects = new Map<number, ObjState>();
  for (const [k, o] of s.objects) objects.set(k, { ...o, items: o.items.slice(), entries: o.entries.slice() });
  return {
    seq: s.seq,
    objects,
    frames: s.frames.map((f) => ({ ...f, locals: Object.assign(newLocals(), f.locals) })),
    done: s.done,
    wraps: s.wraps,
  };
}

/** Key used to compare/lookup scalar Values (dict keys, set items). */
export function valueKey(v: Value | undefined): string {
  if (!v) return "?";
  switch (v.t) {
    case "none":
      return "none";
    case "bool":
      return `b:${v.v}`;
    case "int":
      return `i:${"v" in v ? v.v : v.s}`;
    case "float":
      return `f:${"v" in v ? v.v : v.s}`;
    case "str":
      return `s:${v.v}`;
    case "ref":
      return `r:${v.oid}`;
    case "opaque":
      return `o:${v.type}:${v.oid ?? ""}`;
    default:
      return v.t;
  }
}

export function numeric(v: Value | undefined): number | null {
  if (!v) return null;
  if ((v.t === "int" || v.t === "float") && "v" in v) return v.v;
  if (v.t === "bool") return v.v ? 1 : 0;
  return null;
}

/** Names of one frame that are looked through at each step. A program's own function has far fewer. */
export const MAX_BOUND_NAMES = 256;
export function boundNames(f: FrameState): [string, Value][] {
  const names = Object.keys(f.locals);
  if (names.length > MAX_BOUND_NAMES) names.length = MAX_BOUND_NAMES;
  return names.map((n) => [n, f.locals[n]]);
}

/** Frame locals are keyed by program identifiers. No prototype, so `toString` or `constructor` is not already a "local". */
export function newLocals(): Record<string, Value> {
  return Object.create(null) as Record<string, Value>;
}

/** The status the program left with, when a frame was abandoned by an exit call rather than a throw. */
export function exitStatus(e: IrEvent): number | undefined {
  for (const lang of Object.values(e.x ?? {})) {
    const status = (lang as { exit?: unknown } | null)?.exit;
    if (typeof status === "number") return status;
  }
  return undefined;
}

export function display(v: Value | undefined): string {
  if (!v) return "?";
  switch (v.t) {
    case "none":
      return "None";
    case "bool":
      return v.v ? "True" : "False";
    case "int":
      return "v" in v ? String(v.v) : v.s;
    case "float":
      return "v" in v ? String(v.v) : v.s;
    case "str":
      return JSON.stringify(v.v) + (v.trunc ? "…" : "");
    case "ref":
      return `#${v.oid}`;
    case "opaque":
      return `<${v.type}>`;
    case "bytes":
      return "b'…'";
    default:
      return v.t;
  }
}

/** What to write after the first `cap` of `count` recorded items. A container cut
 * at the recording limit has an unknown size, so no number is given for it. */
export function hiddenLabel(o: ObjState, count: number, cap: number): string {
  if (o.trunc) return "+ more";
  return count > cap ? `+${count - cap}` : "";
}

function objFromSnap(oid: number, type: TypeRef, snap: Snapshot): ObjState {
  return {
    oid,
    type,
    kind: snap.kind,
    items: (snap.items ?? []).slice(),
    entries: snap.kind === "object"
      ? Object.entries(snap.attrs ?? {}).map(([k, v]) => [{ t: "str", v: k, len: k.length } as Value, v] as [Value, Value])
      : (snap.entries ?? []).map((e) => [e[0], e[1]] as [Value, Value]),
    trunc: snap.trunc,
    len: snap.len,
  };
}

/** Apply one event in place. Unknown kinds are ignored (spec section 11). */
export function apply(s: State, e: IrEvent): void {
  if (e.k === "source" && indexesWrap(e.lang)) s.wraps = true;
  s.seq = e.seq;
  switch (e.k) {
    case "obj.new":
      s.objects.set(e.oid, objFromSnap(e.oid, e.type, e.snap));
      break;
    case "obj.mut": {
      const o = s.objects.get(e.oid);
      if (!o) break;
      const key = e.path?.[0];
      if (o.kind === "object") {
        // attributes are kept as [name, value] entries in definition order
        const kk = valueKey(key as Value);
        const idx = positionOf(o.entries, entryKey, kk);
        if (e.op === "attr.set") {
          if (idx >= 0) o.entries[idx] = [o.entries[idx][0], e.v as Value];
          else appendKeyed(o.entries, [key as Value, e.v as Value], kk);
        } else if (e.op === "attr.del" && idx >= 0) removeKeyed(o.entries, idx, kk);
        else if (e.op === "replace" && e.snap)
          o.entries = Object.entries(e.snap.attrs ?? {}).map(([k, v]) => [{ t: "str", v: k, len: k.length } as Value, v] as [Value, Value]);
      } else if (o.kind === "dict") {
        const kk = valueKey(key as Value);
        const idx = positionOf(o.entries, entryKey, kk);
        if (e.op === "set") {
          if (idx >= 0) o.entries[idx] = [o.entries[idx][0], e.v as Value];
          else appendKeyed(o.entries, [key as Value, e.v as Value], kk);
        } else if (e.op === "delete" && idx >= 0) removeKeyed(o.entries, idx, kk);
        else if (e.op === "clear") o.entries = [];
        else if (e.op === "replace" && e.snap) o.entries = (e.snap.entries ?? []).slice();
      } else if (o.kind === "set" || o.kind === "frozenset") {
        if (e.op === "insert" && e.v) appendKeyed(o.items, e.v, valueKey(e.v));
        else if (e.op === "delete") {
          const kk = valueKey(e.old);
          const idx = positionOf(o.items, itemKey, kk);
          if (idx >= 0) removeKeyed(o.items, idx, kk);
        } else if (e.op === "clear") o.items = [];
        else if (e.op === "replace" && e.snap) o.items = (e.snap.items ?? []).slice();
      } else {
        const i = typeof key === "number" ? key : -1;
        switch (e.op) {
          case "set":
            // An index far beyond the list is a malformed recording, not a list of billions of holes.
            if (Number.isInteger(i) && i >= 0 && i <= Math.max(o.items.length, Math.min(o.len ?? 0, 2_000_000), 1_000_000)) o.items[i] = e.v as Value;
            break;
          case "insert":
          case "append":
            o.items.splice(i >= 0 ? i : o.items.length, 0, e.v as Value);
            break;
          case "delete":
          case "pop":
            if (i >= 0) o.items.splice(i, 1);
            break;
          case "reorder":
            if (e.perm) {
              const old = o.items;
              o.items = e.perm.map((j) => old[j]);
            }
            break;
          case "swap": {
            const i = typeof e.path?.[0] === "number" ? e.path[0] : -1;
            const j = typeof e.path?.[1] === "number" ? e.path[1] : -1;
            if (i >= 0 && j >= 0 && i < o.items.length && j < o.items.length) {
              const tmp = o.items[i];
              o.items[i] = o.items[j];
              o.items[j] = tmp;
            }
            break;
          }
          case "clear":
            o.items = [];
            break;
          case "replace":
            if (e.snap) o.items = (e.snap.items ?? []).slice();
            break;
        }
      }
      break;
    }
    case "frame.enter": {
      const locals = newLocals();
      const receivers: string[] = [];
      for (const a of e.args ?? []) {
        locals[a.name] = a.v;
        if (a.receiver) receivers.push(a.name);
      }
      s.frames.push({ fr: e.fr, name: e.fn.name, qualname: e.fn.qualname, implicit: e.fn.implicit, fid: e.fn.fid, parent: e.parent, locals, receivers: receivers.length ? receivers : undefined });
      break;
    }
    case "frame.exit": {
      const i = frameIndex(s, e.fr);
      if (i >= 0) {
        if (e.how === "yield") s.frames[i].suspended = true;
        else s.frames.splice(i, 1);
      }
      break;
    }
    case "frame.resume": {
      // Resumed by whoever asked for the next value: it now runs on top of them.
      const i = frameIndex(s, e.fr);
      if (i >= 0) {
        const [f] = s.frames.splice(i, 1);
        f.suspended = false;
        s.frames.push(f);
      }
      break;
    }
    case "line": {
      const f = frameOf(s, e.fr);
      if (f) f.line = e.loc.l;
      break;
    }
    case "var.set": {
      const f = e.fr ? frameOf(s, e.fr) : undefined;
      if (f) f.locals[e.name] = e.v;
      break;
    }
    case "var.del": {
      const f = e.fr ? frameOf(s, e.fr) : undefined;
      if (f) delete f.locals[e.name];
      break;
    }
    case "checkpoint": {
      for (const o of e.objects) s.objects.set(o.oid, objFromSnap(o.oid, o.type, o.snap));
      if (e.lanes.length) {
        const known = new Map(s.frames.map((f) => [f.fr, f]));
        const frames: FrameState[] = [];
        for (const lane of e.lanes)
          for (const f of lane.frames) {
            const prev = known.get(f.fr);
            const locals = newLocals();
            const marked: string[] = [];
            for (const nv of f.locals) {
              locals[nv.name] = nv.v;
              if (nv.receiver) marked.push(nv.name);
            }
            frames.push({ ...(prev ?? {}), fr: f.fr, name: f.fn.name, qualname: f.fn.qualname, fid: f.fn.fid, locals, receivers: marked.length ? marked : prev?.receivers });
          }
        s.frames = frames;
      }
      break;
    }
    case "session.end":
      s.done = true;
      break;
    default:
      break;
  }
}

export class Replay {
  private checkpoints: State[] = [];
  private head: State = emptyState();
  constructor(private events: IrEvent[], private every = 2048) {}

  /** Make sure checkpoints cover events appended since the last call (live streams). */
  private extend(upTo: number) {
    while (this.head.seq < upTo) {
      const next = this.events[this.head.seq]; // events[i] has seq i+1
      if (!next) break;
      apply(this.head, next);
      if (next.seq % this.every === 0) this.checkpoints.push(cloneState(this.head));
    }
  }

  /** State after applying every event with seq <= target. */
  seek(target: number): State {
    const max = this.events.length;
    const t = Math.max(0, Math.min(target, max));
    this.extend(t);
    let base: State = emptyState();
    for (let i = this.checkpoints.length - 1; i >= 0; i--) {
      if (this.checkpoints[i].seq <= t) {
        base = cloneState(this.checkpoints[i]);
        break;
      }
    }
    for (let seq = base.seq + 1; seq <= t; seq++) apply(base, this.events[seq - 1]);
    return base;
  }
}
