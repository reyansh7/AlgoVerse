/**
 * DOM-free Canvas 2D painter for a Frame (ADR-0006 decision 6). Studio's
 * CanvasMarks and the 50k-mark paint bench share this function so the
 * measured FPS is the real paint path, not interpolate alone.
 */
// A relative path: the paint benchmark imports this file without the Vite alias.
import { CHIP_H, fitHeader, type Frame, type FrameMark, type Role, type Scene } from "../../packages/trace/src/ir1/engine/marks";

/** Structural 2D context so this module typechecks without the DOM lib. */
export interface Canvas2D {
  canvas: { width: number; height: number };
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect?(x: number, y: number, w: number, h: number, r: number): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  getImageData?(x: number, y: number, w: number, h: number): unknown;
  globalAlpha: number;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: "left" | "right" | "center" | "start" | "end";
  textBaseline: "middle" | "top" | "bottom" | "alphabetic" | string;
}

export interface PaintPalette {
  text: string; muted: string; faint: string; idle: string; active: string; hl: string;
  nodeIdle: string; visited: string; visitedStroke: string; frontier: string; onFrontier: string;
  path: string; edge: string; line: string; panel2: string; onActive: string; mono: string; font: string;
  err: string;
}

/** Dark-theme defaults copied from studio/src/styles.css so a bench can paint with no CSS. */
export const DEFAULT_PALETTE: PaintPalette = {
  text: "#e8edf4", muted: "#7f8b9b", faint: "#7f8b9b", idle: "#7c88f2", active: "#3ee0c5",
  hl: "rgba(62, 224, 197, 0.1)", nodeIdle: "#1a2230", visited: "#3d5470", visitedStroke: "#8fb0d4",
  frontier: "#7c88f2", onFrontier: "#0a0e13", path: "#f5b85a", edge: "#263041", line: "#273140",
  panel2: "#121821", onActive: "#0a0e13", mono: "monospace", font: "sans-serif",
  err: "#ff6b6b",
};

const FILLED: ReadonlySet<Role> = new Set<Role>(["swap", "write", "visit", "current"]);
const STRONG: ReadonlySet<Role> = new Set<Role>(["focus", "compare", "match", "differ", "link", "frontier", "frame-top", ...FILLED]);

export function colours(p: PaintPalette, role: Role): { fill: string; stroke: string; text: string; lw: number } {
  if (FILLED.has(role)) return { fill: p.active, stroke: p.active, text: p.onActive, lw: 2.4 };
  if (role === "visited") return { fill: p.visited, stroke: p.visitedStroke || p.visited, text: p.text, lw: 2 };
  if (role === "frontier") return { fill: p.frontier, stroke: p.frontier, text: p.onFrontier || "#fff", lw: 2.2 };
  if (role === "link") return { fill: p.nodeIdle, stroke: p.path, text: p.text, lw: 2.6 };
  if (role === "match") return { fill: p.hl, stroke: p.active, text: p.text, lw: 2.6 };
  if (role === "differ") return { fill: "rgba(255,107,107,0.16)", stroke: p.err, text: p.err, lw: 2.6 };
  if (role === "range") return { fill: p.hl, stroke: "transparent", text: p.text, lw: 0 };
  if (role === "focus") return { fill: p.hl, stroke: p.path, text: p.text, lw: 2.4 };
  if (role === "frame") return { fill: p.panel2, stroke: p.line, text: p.text, lw: 1.2 };
  if (STRONG.has(role)) return { fill: p.hl, stroke: p.active, text: p.text, lw: 2.4 };
  return { fill: p.nodeIdle, stroke: p.idle, text: p.text, lw: 1.4 };
}

export interface PaintView {
  /** CSS pixels of the canvas element. Defaults to the frame's layout size. */
  cssWidth?: number;
  cssHeight?: number;
  dpr?: number;
}

type Paintable = Pick<Frame, "width" | "height" | "panels" | "marks">;

/**
 * Paint one frame into `g`. The caller owns canvas backing-store size. If
 * `view` is given, the context is reset and letterboxed; otherwise the current
 * transform is kept (the Studio component sets it first).
 */
export function paintFrame(
  g: Canvas2D,
  frame: Paintable,
  pal: PaintPalette = DEFAULT_PALETTE,
  view?: PaintView,
): void {
  // visible region in scene coordinates (marks fully outside it are not painted)
  let vx0 = -Infinity, vy0 = -Infinity, vx1 = Infinity, vy1 = Infinity;
  if (view) {
    const dpr = view.dpr ?? 1;
    const cssW = view.cssWidth ?? frame.width;
    const cssH = view.cssHeight ?? frame.height;
    const scale = Math.min(cssW / frame.width, cssH / frame.height) || 1;
    const W = Math.max(1, Math.round(cssW * dpr));
    const H = Math.max(1, Math.round(cssH * dpr));
    const canvas = g.canvas;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    const ox = (cssW - frame.width * scale) / 2, oy = (cssH - frame.height * scale) / 2;
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    vx0 = -ox / scale - 4; vy0 = -oy / scale - 4; vx1 = (cssW - ox) / scale + 4; vy1 = (cssH - oy) / scale + 4;
  }
  g.textBaseline = "middle";
  for (const pb of frame.panels) {
    g.globalAlpha = 0.55;
    g.fillStyle = pal.panel2;
    g.beginPath();
    g.rect(pb.x, pb.y, Math.max(0, pb.w), Math.max(0, pb.h));
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = pal.line;
    g.lineWidth = 1;
    g.stroke();
    if (pb.h <= CHIP_H) continue; // a chip names itself
    const head = fitHeader(pb.title, pb.note, pb.w);
    g.fillStyle = pal.muted; g.font = `600 12px ${pal.font}`; g.textAlign = "left";
    g.fillText(head.title.toUpperCase(), pb.x, pb.y - 12);
    if (head.note) {
      g.font = `400 12px ${pal.font}`; g.textAlign = "right";
      g.fillText(head.note, pb.x + pb.w, pb.y - 12);
    }
  }
  const marks = frame.marks as FrameMark[];
  const many = marks.length > 4000;
  for (const m of marks) {
    if (m.kind !== "edge") continue;
    if (Math.max(m.x, m.x2 ?? m.x) < vx0 || Math.min(m.x, m.x2 ?? m.x) > vx1 || Math.max(m.y, m.y2 ?? m.y) < vy0 || Math.min(m.y, m.y2 ?? m.y) > vy1) continue;
    g.globalAlpha = m.opacity ?? 1;
    const hl = m.role === "link" || m.role === "current" || m.role === "visit";
    const compared = m.role === "match" || m.role === "compare" || m.role === "differ";
    g.strokeStyle = m.role === "differ" ? pal.err : compared || hl ? (m.role === "link" || m.role === "visit" ? pal.path : pal.active) : pal.edge;
    g.lineWidth = compared || hl ? 2.6 : 2;
    g.beginPath(); g.moveTo(m.x, m.y); g.lineTo(m.x2 ?? m.x, m.y2 ?? m.y); g.stroke();
    if (m.arrow && !many) {
      const a = Math.atan2((m.y2 ?? m.y) - m.y, (m.x2 ?? m.x) - m.x);
      g.fillStyle = hl ? pal.path : pal.edge;
      g.beginPath(); g.moveTo(m.x2!, m.y2!); g.lineTo(m.x2! - 9 * Math.cos(a - 0.45), m.y2! - 9 * Math.sin(a - 0.45)); g.lineTo(m.x2! - 9 * Math.cos(a + 0.45), m.y2! - 9 * Math.sin(a + 0.45)); g.fill();
    }
  }
  const shapes: FrameMark[] = [];
  for (const m of marks) {
    if (m.kind === "edge") continue;
    if (m.x > vx1 || m.y > vy1 || m.x + m.w < vx0 || m.y + m.h < vy0) continue;
    if (m.kind === "text") {
      g.globalAlpha = m.opacity ?? 1;
      g.fillStyle = m.role === "differ" ? pal.err : m.role === "current" || m.role === "match" ? pal.active : m.role === "muted" || m.role === "index" ? pal.faint : pal.text;
      g.font = `500 ${m.fs ?? 12}px ${pal.mono}`; g.textAlign = (m.anchor === "start" ? "left" : m.anchor === "end" ? "right" : "center");
      if (m.label) g.fillText(m.label, m.x, m.y);
      continue;
    }
    shapes.push(m);
  }
  if (many) {
    // batching: one path per (role, opacity) instead of one fill/stroke per mark; strong roles last so they stay on top
    const groups = new Map<string, FrameMark[]>();
    for (const m of shapes) {
      const k = `${m.role}|${Math.round((m.opacity ?? 1) * 10)}`;
      const gl = groups.get(k);
      if (gl) gl.push(m); else groups.set(k, [m]);
    }
    const ordered = [...groups.entries()].sort((a, b) => Number(STRONG.has(a[1][0].role)) - Number(STRONG.has(b[1][0].role)));
    for (const [, list] of ordered) {
      const c0 = colours(pal, list[0].role);
      g.globalAlpha = list[0].opacity ?? 1;
      g.fillStyle = c0.fill; g.strokeStyle = c0.stroke; g.lineWidth = c0.lw;
      g.beginPath();
      for (const m of list) {
        if (m.kind === "circle") { const r = Math.max(0, m.w / 2); g.moveTo(m.x + m.w / 2 + r, m.y + m.h / 2); g.arc(m.x + m.w / 2, m.y + m.h / 2, r, 0, Math.PI * 2); }
        else g.rect(m.x, m.y, m.w, m.h);
      }
      g.fill();
      if (list[0].role !== "idle") g.stroke();
    }
    for (const m of shapes) {
      if (m.label === undefined || !(m.w > 14)) continue;
      const c0 = colours(pal, m.role);
      g.globalAlpha = m.opacity ?? 1;
      g.fillStyle = c0.text; g.font = `600 ${m.fs ?? 14}px ${pal.mono}`;
      const start = m.anchor === "start";
      g.textAlign = start ? "left" : "center";
      g.fillText(m.label, start ? m.x + 12 : m.x + m.w / 2, m.kind === "bar" ? m.labelY ?? m.y - 8 : m.y + m.h / 2);
    }
    g.globalAlpha = 1;
    return;
  }
  for (const m of shapes) {
    g.globalAlpha = m.opacity ?? 1;
    const c0 = colours(pal, m.role);
    g.fillStyle = c0.fill; g.strokeStyle = c0.stroke; g.lineWidth = c0.lw;
    g.beginPath();
    if (m.kind === "circle") g.arc(m.x + m.w / 2, m.y + m.h / 2, Math.max(0, m.w / 2), 0, Math.PI * 2);
    else if (many) g.rect(m.x, m.y, m.w, m.h);
    else {
      const rr = m.kind === "bar" ? Math.min(4, m.w / 3) : Math.min(10, m.w * 0.2, m.h * 0.3);
      if (typeof g.roundRect === "function") g.roundRect(m.x, m.y, Math.max(0, m.w), Math.max(0, m.h), rr);
      else g.rect(m.x, m.y, Math.max(0, m.w), Math.max(0, m.h));
    }
    g.fill();
    if (!many || m.role !== "idle") g.stroke();
    if (m.label !== undefined && (!many || m.w > 14)) {
      g.fillStyle = c0.text; g.font = `600 ${m.fs ?? 14}px ${pal.mono}`;
      const start = m.anchor === "start";
      g.textAlign = start ? "left" : "center";
      g.fillText(m.label, start ? m.x + 12 : m.x + m.w / 2, m.kind === "bar" ? m.labelY ?? m.y - 8 : m.y + m.h / 2);
      if (m.sub) { g.textAlign = "right"; g.fillStyle = pal.muted; g.font = `500 ${Math.max(10, (m.fs ?? 14) - 2)}px ${pal.mono}`; g.fillText(m.sub, m.x + m.w - 10, m.y + m.h / 2); }
    }
  }
  g.globalAlpha = 1;
}

/** @deprecated Scene is accepted because opacity defaults to 1. */
export type PaintableScene = Scene | Frame;
