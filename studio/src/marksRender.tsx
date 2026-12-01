/**
 * Two renderers for one mark list (ADR-0006 decision 6): SVG for small scenes
 * (crisp, accessible, inspectable), Canvas 2D for large ones. Both draw the
 * same Frame from interpolate(); neither owns time or layout.
 */
import { useEffect, useRef } from "react";
import type { Frame, FrameMark, Role } from "@ir1/engine/marks";

export const SVG_MAX_MARKS = 2000;

const FILLED: ReadonlySet<Role> = new Set<Role>(["swap", "write", "visit", "current"]);
const STRONG: ReadonlySet<Role> = new Set<Role>(["focus", "compare", "link", "frontier", "frame-top", ...FILLED]);

export function SvgMarks({ frame, label }: { frame: Frame; label: string }) {
  return (
    <svg className="stage-svg engine-stage" viewBox={`0 0 ${frame.width} ${frame.height}`} role="img" aria-label={label} data-renderer="svg" data-marks={frame.marks.length}>
      <defs>
        <marker id="m-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L9 5 L1 9 z" className="m-head" /></marker>
        <marker id="m-arrow-hl" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L9 5 L1 9 z" className="m-head hl" /></marker>
      </defs>
      {frame.panels.map((p) => (
        <g key={`t:${p.id}`} className="m-panel" data-panel={p.id} data-kind={p.kind}>
          <text x={p.x} y={p.y - 12} className="m-title">{p.title}</text>
          {p.note && <text x={p.x + p.w} y={p.y - 12} textAnchor="end" className="m-note">{p.note}</text>}
        </g>
      ))}
      {frame.marks.filter((m) => m.kind === "edge").map((m) => <SvgMark key={m.id} m={m} />)}
      {frame.marks.filter((m) => m.kind !== "edge").map((m) => <SvgMark key={m.id} m={m} />)}
    </svg>
  );
}

function SvgMark({ m }: { m: FrameMark }) {
  const cls = `m m-${m.kind} r-${m.role}`;
  const op = m.opacity < 1 ? m.opacity : undefined;
  if (m.kind === "edge") {
    const hl = m.role === "link" || m.role === "current" || m.role === "visit";
    return <line className={cls} x1={m.x} y1={m.y} x2={m.x2} y2={m.y2} opacity={op} markerEnd={m.arrow ? `url(#m-arrow${hl ? "-hl" : ""})` : undefined} data-id={m.id} data-panel={m.panel} data-kind={m.kind} />;
  }
  if (m.kind === "text") {
    return <text className={cls} x={m.x} y={m.y} dy="0.35em" textAnchor={m.anchor ?? "middle"} fontSize={m.fs} opacity={op} data-id={m.id} data-panel={m.panel} data-kind={m.kind}>{m.label}</text>;
  }
  const fs = m.fs ?? 14;
  if (m.kind === "circle") {
    return (
      <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind}>
        <circle cx={m.x + m.w / 2} cy={m.y + m.h / 2} r={Math.max(0, m.w / 2)} />
        {m.label !== undefined && <text x={m.x + m.w / 2} y={m.y + m.h / 2} dy="0.35em" textAnchor="middle" fontSize={fs}>{m.label}</text>}
      </g>
    );
  }
  if (m.kind === "bar") {
    return (
      <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind}>
        <rect x={m.x} y={m.y} width={Math.max(0, m.w)} height={Math.max(0, m.h)} rx={Math.min(4, m.w / 3)} />
        {m.label !== undefined && <text x={m.x + m.w / 2} y={m.y - 8} textAnchor="middle" fontSize={fs}>{m.label}</text>}
      </g>
    );
  }
  const start = m.anchor === "start";
  return (
    <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind}>
      <rect x={m.x} y={m.y} width={Math.max(0, m.w)} height={Math.max(0, m.h)} rx={Math.min(10, m.w * 0.2, m.h * 0.3)} />
      {m.label !== undefined && <text x={start ? m.x + 12 : m.x + m.w / 2} y={m.y + m.h / 2} dy="0.35em" textAnchor={start ? "start" : "middle"} fontSize={fs}>{m.label}</text>}
      {m.sub && <text className="m-sub" x={m.x + m.w - 10} y={m.y + m.h / 2} dy="0.35em" textAnchor="end" fontSize={Math.max(10, fs - 2)}>{m.sub}</text>}
    </g>
  );
}

// ------------------------------------------------------------------ canvas
interface Pal { [k: string]: string }
function palette(el: Element): Pal {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    text: v("--text"), muted: v("--muted"), faint: v("--faint"), idle: v("--idle"), active: v("--active"), hl: v("--hl"), nodeIdle: v("--node-idle"),
    visited: v("--node-visited"), visitedStroke: v("--node-visited-stroke") || v("--settled"), frontier: v("--node-frontier"), onFrontier: v("--on-frontier") || "#fff",
    path: v("--node-path"), edge: v("--edge"), line: v("--line-2"), panel2: v("--panel-2"), onActive: v("--on-active") || "#0a0e13",
    mono: v("--mono") || "monospace", font: v("--font") || "sans-serif",
  };
}
function colours(p: Pal, role: Role): { fill: string; stroke: string; text: string; lw: number } {
  if (FILLED.has(role)) return { fill: p.active, stroke: p.active, text: p.onActive, lw: 2.4 };
  if (role === "visited") return { fill: p.visited, stroke: p.visitedStroke || p.visited, text: p.text, lw: 2 };
  if (role === "frontier") return { fill: p.frontier, stroke: p.frontier, text: p.onFrontier || "#fff", lw: 2.2 };
  if (role === "link") return { fill: p.nodeIdle, stroke: p.path, text: p.text, lw: 2.6 };
  if (role === "focus") return { fill: p.hl, stroke: p.path, text: p.text, lw: 2.4 };
  if (role === "frame") return { fill: p.panel2, stroke: p.line, text: p.text, lw: 1.2 };
  if (STRONG.has(role)) return { fill: p.hl, stroke: p.active, text: p.text, lw: 2.4 };
  return { fill: p.nodeIdle, stroke: p.idle, text: p.text, lw: 1.4 };
}

export function CanvasMarks({ frame, label }: { frame: Frame; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pal = useRef<{ theme: string; p: Pal } | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const theme = document.documentElement.dataset.theme ?? "";
    if (!pal.current || pal.current.theme !== theme) pal.current = { theme, p: palette(c) };
    const p = pal.current.p;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = c.getBoundingClientRect();
    const scale = Math.min(rect.width / frame.width, rect.height / frame.height) || 1;
    const W = Math.max(1, Math.round(rect.width * dpr)), H = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    const ox = (rect.width - frame.width * scale) / 2, oy = (rect.height - frame.height * scale) / 2;
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    g.textBaseline = "middle";
    for (const pb of frame.panels) {
      g.fillStyle = p.muted; g.font = `600 12px ${p.font}`; g.textAlign = "left";
      g.fillText(pb.title.toUpperCase(), pb.x, pb.y - 12);
    }
    const many = frame.marks.length > 4000;
    for (const m of frame.marks) {
      if (m.kind !== "edge") continue;
      g.globalAlpha = m.opacity;
      const hl = m.role === "link" || m.role === "current" || m.role === "visit";
      g.strokeStyle = hl ? p.path : p.edge; g.lineWidth = hl ? 3 : 2;
      g.beginPath(); g.moveTo(m.x, m.y); g.lineTo(m.x2 ?? m.x, m.y2 ?? m.y); g.stroke();
      if (m.arrow && !many) {
        const a = Math.atan2((m.y2 ?? m.y) - m.y, (m.x2 ?? m.x) - m.x);
        g.fillStyle = hl ? p.path : p.edge;
        g.beginPath(); g.moveTo(m.x2!, m.y2!); g.lineTo(m.x2! - 9 * Math.cos(a - 0.45), m.y2! - 9 * Math.sin(a - 0.45)); g.lineTo(m.x2! - 9 * Math.cos(a + 0.45), m.y2! - 9 * Math.sin(a + 0.45)); g.fill();
      }
    }
    for (const m of frame.marks) {
      if (m.kind === "edge") continue;
      g.globalAlpha = m.opacity;
      if (m.kind === "text") {
        g.fillStyle = m.role === "current" ? p.active : m.role === "muted" || m.role === "index" ? p.faint : p.text;
        g.font = `500 ${m.fs ?? 12}px ${p.mono}`; g.textAlign = (m.anchor === "start" ? "left" : m.anchor === "end" ? "right" : "center");
        if (m.label) g.fillText(m.label, m.x, m.y);
        continue;
      }
      const c0 = colours(p, m.role);
      g.fillStyle = c0.fill; g.strokeStyle = c0.stroke; g.lineWidth = c0.lw;
      g.beginPath();
      if (m.kind === "circle") g.arc(m.x + m.w / 2, m.y + m.h / 2, Math.max(0, m.w / 2), 0, Math.PI * 2);
      else if (many) g.rect(m.x, m.y, m.w, m.h);
      else g.roundRect(m.x, m.y, Math.max(0, m.w), Math.max(0, m.h), m.kind === "bar" ? Math.min(4, m.w / 3) : Math.min(10, m.w * 0.2, m.h * 0.3));
      g.fill();
      if (!many || m.role !== "idle") g.stroke();
      if (m.label !== undefined && (!many || m.w > 14)) {
        g.fillStyle = c0.text; g.font = `600 ${m.fs ?? 14}px ${p.mono}`;
        const start = m.anchor === "start";
        g.textAlign = start ? "left" : "center";
        g.fillText(m.label, start ? m.x + 12 : m.x + m.w / 2, m.kind === "bar" ? m.y - 8 : m.y + m.h / 2);
        if (m.sub) { g.textAlign = "right"; g.fillStyle = p.muted; g.font = `500 ${Math.max(10, (m.fs ?? 14) - 2)}px ${p.mono}`; g.fillText(m.sub, m.x + m.w - 10, m.y + m.h / 2); }
      }
    }
    g.globalAlpha = 1;
  }, [frame]);
  return <canvas ref={ref} className="stage-canvas engine-stage" role="img" aria-label={label} data-renderer="canvas" data-marks={frame.marks.length} />;
}
