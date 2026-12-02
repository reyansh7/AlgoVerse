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

export type Role = "idle" | "focus" | "swap" | "write" | "compare" | "link" | "visit" | "visited" | "frontier" | "current" | "frame" | "frame-top" | "muted" | "title" | "index" | "ghost";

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
  sub?: string;
  role: Role;
  arrow?: boolean;
  /** font size for text/labels */
  fs?: number;
  anchor?: "start" | "middle" | "end";
}

export interface PanelBox { id: string; kind: string; title: string; x: number; y: number; w: number; h: number; note?: string }

export interface Scene {
  step: number;
  primitive: Primitive;
  width: number;
  height: number;
  panels: PanelBox[];
  marks: Mark[];
}

export interface FrameMark extends Mark { opacity: number }
export interface Frame { step: number; t: number; primitive: Primitive; width: number; height: number; panels: PanelBox[]; marks: FrameMark[] }

const lerp = (a: number, b: number, t: number) => (t <= 0 ? a : t >= 1 ? b : a + (b - a) * t);

export function ease(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Where a mark that only exists in `b` comes from, per primitive (pure). */
function enterOffset(p: Primitive, m: Mark): [number, number] {
  switch (p) {
    case "push": return [0, -28];
    case "enqueue": return [28, 0];
    case "insert": case "allocate": case "create": return [0, -16];
    case "frame-enter": return [36, 0];
    default: return [0, 0];
  }
  void m;
}
/** Where a mark that only exists in `a` goes, per primitive (pure). */
function exitOffset(p: Primitive): [number, number] {
  switch (p) {
    case "pop": return [0, -28];
    case "dequeue": return [-28, 0];
    case "delete": case "release": case "remove": return [0, 16];
    case "frame-exit": return [36, 0];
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
  const p = b.primitive;
  const byA = indexOf(a);
  const out: FrameMark[] = [];
  const am = a.marks, bm = b.marks;
  for (let i = 0; i < bm.length; i++) {
    const mb = bm[i];
    // scenes of one structure keep their mark order, so the same index is almost always the same mark
    const ma = am[i] !== undefined && am[i].id === mb.id ? am[i] : byA.get(mb.id);
    if (ma) {
      if (t > 0 && t < 1 && ma !== mb && ma.x === mb.x && ma.y === mb.y && ma.w === mb.w && ma.h === mb.h && ma.x2 === mb.x2 && ma.y2 === mb.y2 && ma.role === mb.role && ma.label === mb.label && ma.sub === mb.sub && ma.fs === mb.fs && ma.anchor === mb.anchor && ma.arrow === mb.arrow) {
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
      if (src.sub !== undefined) m.sub = src.sub;
      if (src.arrow !== undefined) m.arrow = src.arrow;
      if (src.fs !== undefined) m.fs = src.fs;
      if (src.anchor !== undefined) m.anchor = src.anchor;
      if (ma.x2 !== undefined && mb.x2 !== undefined) m.x2 = lerp(ma.x2, mb.x2, t);
      if (ma.y2 !== undefined && mb.y2 !== undefined) m.y2 = lerp(ma.y2, mb.y2, t);
      const dx = mb.x - ma.x;
      if ((p === "swap" || p === "move") && t > 0 && t < 1 && Math.abs(dx) > 1 && mb.kind !== "edge") {
        // exchange on an arc: the element visibly travels, it does not teleport
        // rightward over the top, leftward underneath: the two never collide mid-swap
        m.y -= Math.sign(dx) * Math.sin(Math.PI * t) * Math.min(64, 18 + Math.abs(dx) * 0.35);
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
  return { step: b.step, t, primitive: p, width: b.width, height: b.height, panels: t < 0.5 ? a.panels : b.panels, marks: out };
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
