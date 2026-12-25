/**
 * C6 scene graph (ADR-0006, M5): a scene is a flat list of marks with stable
 * ids derived from IR object ids and paths. A transition between two scenes
 * is a pure interpolation f(a, b, t); reverse playback is the same function
 * with t running 1 -> 0. No wall clock, no randomness, no animation library.
 */

/** The fixed primitive set of ADR-0006 (decision 1). */
export const PRIMITIVES = [
  "create", "remove", "move", "swap", "highlight", "compare", "read", "write", "link", "unlink", "visit",
  "push", "pop", "enqueue", "dequeue", "insert", "delete", "expand", "collapse", "allocate", "release",
  "frame-enter", "frame-exit", "cell-update", "pointer",
] as const;
export type Primitive = (typeof PRIMITIVES)[number] | "none";

export type Role = "idle" | "focus" | "swap" | "write" | "compare" | "match" | "differ" | "error" | "link" | "visit" | "visited" | "frontier" | "current" | "frame" | "frame-top" | "muted" | "title" | "index" | "ghost" | "range" | "settled" | "path";

export interface Mark {
  id: string;
  kind: "rect" | "circle" | "edge" | "text" | "bar";
  panel: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** edges: end point */
  x2?: number;
  y2?: number;
  label?: string;
  /** A graph edge: the id of the logical edge this piece belongs to (a self-loop is three pieces). */
  logical?: string;
  /** The exact value when the label is a shortened form of it; shown as a tooltip. */
  tip?: string;
  sub?: string;
  role: Role;
  arrow?: boolean;
  /** font size for text/labels */
  fs?: number;
  anchor?: "start" | "middle" | "end";
  /** A bar's label baseline, when it is not above the bar. */
  labelY?: number;
}

/** Roles of marks something is happening to: a view that follows the action centres on the first of these. */
const ACTIVE: readonly Role[] = ["focus", "swap", "write", "compare", "match", "differ", "error", "link", "visit", "current", "frontier"];
export const isActiveRole = (role: Role): boolean => ACTIVE.includes(role);

export interface PanelBox { id: string; kind: string; title: string; x: number; y: number; w: number; h: number; note?: string; hidden?: boolean }

/** Widths of one character of a panel's title (12px capitals, letter spaced) and of its note (12px). */
export const TITLE_PX = 9, NOTE_PX = 6.4;

const cut = (text: string, room: number, px: number) => {
  const n = Math.floor(room / px);
  return text.length <= n ? text : `${text.slice(0, Math.max(1, n - 1))}…`;
};

/** A panel's title in `room`: the kind of structure gives way before the variable's name does. */
const cutTitle = (title: string, room: number) => {
  const at = title.indexOf(" · ");
  if (title.length * TITLE_PX <= room || at < 0) return cut(title, room, TITLE_PX);
  const name = title.slice(at), left = room - name.length * TITLE_PX;
  return left >= 4 * TITLE_PX ? cut(title.slice(0, at), left, TITLE_PX) + name : cut(title.slice(at + 3), room, TITLE_PX);
};

/** The same count, said shortly: what is out of view stays stated in a narrow panel. */
const brief = (note: string) => {
  const items = /^(\d+) items, (\d+) in view/.exec(note);
  if (items) return `${items[2]}/${items[1]} shown`;
  const some = /^(\d+) of (\d+) /.exec(note);
  return some ? `${some[1]}/${some[2]} shown` : note;
};

/** A panel no taller than this is a chip: its one mark says what it is. */
export const CHIP_H = 40;

/**
 * A panel's title and note share the line above it. Both are kept as written
 * when they fit; otherwise the note is shortened, then the title, so that
 * neither runs into the other or past the panel.
 */
export function fitHeader(title: string, note: string | undefined, width: number): { title: string; note?: string } {
  if (!note) return { title: cutTitle(title, width) };
  if (title.length * TITLE_PX + 12 + note.length * NOTE_PX <= width) return { title, note };
  const short = brief(note);
  // The title keeps at least 45% of the line; a note takes what the title leaves, and no less than the rest.
  const forNote = width - 12 - Math.min(title.length * TITLE_PX, width * 0.45);
  const shown = note.length * NOTE_PX <= forNote ? note : short.length * NOTE_PX <= forNote ? short : forNote >= 5 * NOTE_PX ? cut(short, forNote, NOTE_PX) : undefined;
  return shown ? { title: cutTitle(title, width - 12 - shown.length * NOTE_PX), note: shown } : { title: cutTitle(title, width) };
}

export interface Scene {
  step: number;
  primitive: Primitive;
  width: number;
  height: number;
  panels: PanelBox[];
  marks: Mark[];
  available?: string[];
  /** Animate a copied value without moving the original object. */
  transfer?: { from: string; to: string };
}

export interface FrameMark extends Mark { opacity: number }
export interface Frame extends Scene { t: number; marks: FrameMark[] }

const lerp = (a: number, b: number, t: number) => (t <= 0 ? a : t >= 1 ? b : a + (b - a) * t);

/** Grow a mark about its center. Used only while 0 < t < 1. */
function pulse(m: FrameMark, wave: number, amp: number) {
  const s = 1 + amp * wave;
  const cx = m.x + m.w / 2, cy = m.y + m.h / 2;
  m.w *= s; m.h *= s;
  m.x = cx - m.w / 2; m.y = cy - m.h / 2;
}

export function ease(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Where a mark that only exists in `b` comes from, per primitive (pure). */
function enterOffset(p: Primitive, m: Mark): [number, number] {
  if (m.id.startsWith("branch:")) return [m.role === "match" ? -18 : 18, 0];
  if (m.id.startsWith("cur:") || m.id.startsWith("ptr:")) return [0, 12];
  switch (p) {
    case "push": return [0, -28];
    case "enqueue": return [28, 0];
    case "insert": case "allocate": case "create": return [0, -16];
    case "collapse": case "frame-enter": return [36, 0];
    default: return [0, 0];
  }
}
/** Where a mark that only exists in `a` goes, per primitive (pure). */
function exitOffset(p: Primitive): [number, number] {
  switch (p) {
    case "pop": return [0, -28];
    case "dequeue": return [-28, 0];
    case "delete": case "release": case "remove": return [0, 16];
    case "expand": case "frame-exit": return [36, 0];
    default: return [0, 0];
  }
}

/**
 * Pure transition. t = 0 returns exactly `a` (opacity 1, marks only in `b`
 * absent); t = 1 returns exactly `b`. Marks in both lerp geometry; marks
 * that exchange places under a swap travel on an arc; new edges grow from
 * their source (link), removed edges shrink into it (unlink).
 */
export function interpolate(a: Scene, b: Scene, tRaw: number): Frame {
  const t = Math.max(0, Math.min(1, tRaw));
  if (t === 0 || t === 1) {
    const end = t === 0 ? a : b;
    return { ...end, t, marks: end.marks.map(frameOf) };
  }
  const p = b.primitive;
  const byA = indexOf(a);
  const source = b.transfer && byA.get(b.transfer.from);
  let flying: FrameMark | undefined;
  const out: FrameMark[] = [];
  const am = a.marks, bm = b.marks;
  for (let i = 0; i < bm.length; i++) {
    const mb = bm[i];
    // scenes of one structure keep their mark order, so the same index is almost always the same mark
    const ma = am[i] !== undefined && am[i].id === mb.id ? am[i] : byA.get(mb.id);
    if (ma) {
      if (ma !== mb && ma.x === mb.x && ma.y === mb.y && ma.w === mb.w && ma.h === mb.h && ma.x2 === mb.x2 && ma.y2 === mb.y2 && ma.role === mb.role && ma.label === mb.label && ma.sub === mb.sub && ma.fs === mb.fs && ma.anchor === mb.anchor && ma.arrow === mb.arrow) {
        // unchanged mark: reuse its (immutable) frame form instead of allocating one per frame
        out.push(frameOf(mb));
        continue;
      }
      const src = t < 0.5 ? ma : mb;
      // explicit copy (no object spread): this runs once per mark per frame
      const m: FrameMark = {
        id: src.id, kind: src.kind, panel: src.panel, role: src.role,
        x: lerp(ma.x, mb.x, t), y: lerp(ma.y, mb.y, t), w: lerp(ma.w, mb.w, t), h: lerp(ma.h, mb.h, t),
        opacity: 1,
      };
      if (src.label !== undefined) m.label = src.label;
      // A label placed under its bar stays the same distance under it while the bar moves.
      if (src.labelY !== undefined) m.labelY = m.y + m.h + (src.labelY - src.y - src.h);
      if (src.sub !== undefined) m.sub = src.sub;
      if (src.arrow !== undefined) m.arrow = src.arrow;
      if (src.fs !== undefined) m.fs = src.fs;
      if (src.anchor !== undefined) m.anchor = src.anchor;
      if (ma.x2 !== undefined && mb.x2 !== undefined) m.x2 = lerp(ma.x2, mb.x2, t);
      if (ma.y2 !== undefined && mb.y2 !== undefined) m.y2 = lerp(ma.y2, mb.y2, t);
      const dx = mb.x - ma.x;
      if (p === "swap" && mb.role === "swap" && Math.abs(dx) > 1 && mb.kind !== "edge") {
        // exchange on an arc: the element visibly travels, it does not teleport
        // rightward over the top, leftward underneath: the two never collide mid-swap
        m.y -= Math.sign(dx) * Math.sin(Math.PI * t) * Math.min(64, 18 + Math.abs(dx) * 0.35);
      }
      // Motion between the two recorded scenes only. t = 0 and t = 1 stay exact.
      if (source && mb.id === b.transfer?.to) {
        flying = { ...mb, id: `transfer:${mb.id}`, x: lerp(source.x, mb.x, t),
          y: lerp(source.y, mb.y, t) - Math.sin(Math.PI * t) * Math.min(32, mb.h * 0.6),
          opacity: Math.min(1, t * 5, (1 - t) * 5) };
        m.opacity = 1 - 0.85 * Math.sin(Math.PI * t);
      } else if (mb.kind === "text") {
        if (mb.id.startsWith("cur:") || mb.id.startsWith("ptr:")) m.y += Math.sin(Math.PI * t) * 10;
      } else {
        const wave = Math.sin(Math.PI * t);
        const changed = ma.role !== mb.role || ma.label !== mb.label;
        if ((p === "compare" || p === "read") && mb.kind !== "edge" && (mb.role === "focus" || mb.role === "compare" || mb.role === "match" || mb.role === "differ")) pulse(m, wave, 0.12);
        else if ((p === "write" || p === "cell-update" || p === "insert" || p === "push" || p === "enqueue") && mb.role === "write" && changed) {
          pulse(m, wave, 0.1);
          if (ma.label !== mb.label) {
            m.y += (t < 0.5 ? -1 : 1) * wave * Math.min(12, mb.h / 4);
            m.opacity = 1 - 0.5 * wave;
          }
        }
        else if (p === "visit" && mb.role === "current" && mb.kind === "circle") m.y -= wave * 8;
        else if (p === "pointer" && mb.role === "current") m.y -= wave * 10;
        if (mb.kind === "edge" && mb.x2 !== undefined && mb.y2 !== undefined && ma.role !== mb.role && (mb.role === "current" || mb.role === "link" || mb.role === "visit") && (p === "visit" || p === "link" || p === "write" || p === "unlink")) {
          m.x2 = mb.x + (mb.x2 - mb.x) * t;
          m.y2 = mb.y + (mb.y2 - mb.y) * t;
        }
      }
      out.push(m);
    } else if (t > 0) {
      const [ox, oy] = enterOffset(p, mb);
      const m: FrameMark = { ...mb, x: mb.x + ox * (1 - t), y: mb.y + oy * (1 - t), opacity: t };
      if (mb.kind === "edge" && mb.x2 !== undefined && mb.y2 !== undefined) {
        m.x = mb.x; m.y = mb.y; m.x2 = lerp(mb.x, mb.x2, t); m.y2 = lerp(mb.y, mb.y2, t); m.opacity = 1;
      }
      out.push(m);
    }
  }
  if (t < 1) {
    const inBIndex = indexOf(b);
    for (const ma of a.marks) {
      if (inBIndex.has(ma.id)) continue;
      const [ox, oy] = exitOffset(p);
      const m: FrameMark = { ...ma, x: ma.x + ox * t, y: ma.y + oy * t, opacity: 1 - t };
      if (ma.kind === "edge" && ma.x2 !== undefined && ma.y2 !== undefined) {
        m.x = ma.x; m.y = ma.y; m.x2 = lerp(ma.x2, ma.x, t); m.y2 = lerp(ma.y2, ma.y, t); m.opacity = 1;
      }
      out.push(m);
    }
  }
  if (flying) out.push(flying);
  const oldPanels = new Map(a.panels.map((panel) => [panel.id, panel]));
  const panels = b.panels.map((next) => {
    const prev = oldPanels.get(next.id);
    if (!prev || prev.hidden || next.hidden) return next;
    return { ...next, x: lerp(prev.x, next.x, t), y: lerp(prev.y, next.y, t),
      w: lerp(prev.w, next.w, t), h: lerp(prev.h, next.h, t) };
  });
  return { ...b, t, panels, marks: out };
}

const INDEX = new WeakMap<Scene, Map<string, Mark>>();
function indexOf(s: Scene): Map<string, Mark> {
  let m = INDEX.get(s);
  if (!m) { m = new Map(s.marks.map((x) => [x.id, x])); INDEX.set(s, m); }
  return m;
}
const FRAME_OF = new WeakMap<Mark, FrameMark>();
function frameOf(m: Mark): FrameMark {
  let f = FRAME_OF.get(m);
  if (!f) { f = { ...m, opacity: 1 }; FRAME_OF.set(m, f); }
  return f;
}

/** A completed step as a frame (t = 1). */
export const still = (s: Scene): Frame => ({ ...s, t: 1, marks: s.marks.map((m) => ({ ...m, opacity: 1 })) });
