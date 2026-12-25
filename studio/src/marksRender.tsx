/**
 * Two renderers for one mark list (ADR-0006 decision 6): SVG for small scenes
 * (crisp, accessible, inspectable), Canvas 2D for large ones. Both draw the
 * same Frame from interpolate(); neither owns time or layout.
 */
import { useEffect, useRef } from "react";
import { CHIP_H, fitHeader, type Frame, type FrameMark } from "@ir1/engine/marks";
import { paintFrame, type PaintPalette } from "./paintFrame";

export const SVG_MAX_MARKS = 2000;
/** A panel this short is a chip. */

/** Frame the drawn marks, so a short string is not a speck inside an empty card. */
function contentViewBox(frame: Frame, panels: Frame["panels"], marks: Frame["marks"], tight = false): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number, w: number, h: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + Math.max(0, w));
    y1 = Math.max(y1, y + Math.max(0, h));
  };
  // The whole card, so it is not cut off and its content stays centred.
  if (!tight) for (const p of panels) grow(p.x, p.y - 22, p.w, p.h + 22);
  for (const m of marks) {
    if (m.kind === "edge") {
      const x2 = m.x2 ?? m.x, y2 = m.y2 ?? m.y;
      grow(Math.min(m.x, x2), Math.min(m.y, y2), Math.abs(x2 - m.x), Math.abs(y2 - m.y));
    } else if (m.kind === "text" || (m.w === 0 && m.h === 0)) {
      const fs = m.fs ?? 12;
      const half = Math.max(14, (m.label?.length ?? 1) * fs * 0.34);
      const left = m.anchor === "end" ? half * 2 : m.anchor === "middle" ? half : 0;
      grow(m.x - left, m.y - fs, half * 2, fs + 6);
    } else grow(m.x, m.y, m.w, m.h);
  }
  if (!Number.isFinite(x0)) return `0 0 ${frame.width} ${frame.height}`;
  // A title or an empty card is not a structure. Stretching it to the stage turns the word into a banner.
  // Structure marks (cells, bars, nodes) must be present; title/empty text alone must not zoom.
  const hasStructure = marks.some((m) => m.kind !== "text" && m.kind !== "edge" && (m.w > 0 || m.h > 0));
  const contentW = x1 - x0, contentH = y1 - y0;
  // In a narrow stack each panel is its own picture, so it is framed by what it holds.
  if (!hasStructure || (!tight && (contentW < frame.width * 0.45 || contentH < frame.height * 0.45))) {
    return `0 0 ${frame.width} ${frame.height}`;
  }
  const pad = 16;
  if (tight) y0 -= 22; // room for the panel's title, which sits above the content here
  return `${x0 - pad} ${y0 - pad} ${Math.max(48, x1 - x0 + pad * 2)} ${Math.max(48, y1 - y0 + pad * 2)}`;
}

export function SvgMarks({ frame, label, viewBox, panelId, marker = "m", tight = false }: { frame: Frame; label: string; viewBox?: string; panelId?: string; marker?: string; tight?: boolean }) {
  const panels = panelId ? frame.panels.filter((p) => p.id === panelId) : frame.panels;
  const marks = panelId ? frame.marks.filter((m) => m.panel === panelId) : frame.marks;
  const box = viewBox ?? contentViewBox(frame, panels, marks, tight);
  // Stacked on a narrow stage, a small structure is not stretched across the width: one would fill the view.
  return (
    <svg className="stage-svg engine-stage" style={tight ? { maxWidth: Math.ceil(Number(box.split(" ")[2])), alignSelf: "center" } : undefined} viewBox={box} role="img" aria-label={label} data-renderer="svg" data-marks={marks.length} data-panel={panelId ?? ""}>
      <defs>
        <marker id={`${marker}-arrow`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L9 5 L1 9 z" className="m-head" /></marker>
        <marker id={`${marker}-arrow-hl`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L9 5 L1 9 z" className="m-head hl" /></marker>
      </defs>
      {tight ? panels.map((p) => <text key={`t:${p.id}`} x={Number(box.split(" ")[0]) + 16} y={Number(box.split(" ")[1]) + 24} className="m-title">{p.title}</text>) : panels.map((p) => {
        // A chip names itself; a header above it would run into its neighbours'.
        const head = p.h > CHIP_H ? fitHeader(p.title, p.note, p.w) : undefined;
        return (
          <g key={`t:${p.id}`} className="m-panel" data-panel={p.id} data-kind={p.kind}>
            <rect className="m-card" x={p.x} y={p.y} width={Math.max(0, p.w)} height={Math.max(0, p.h)} rx={14} />
            {head && <title>{p.note ? `${p.title} — ${p.note}` : p.title}</title>}
            {head && <text x={p.x} y={p.y - 12} className="m-title">{head.title}</text>}
            {head?.note && <text x={p.x + p.w} y={p.y - 12} textAnchor="end" className="m-note">{head.note}</text>}
          </g>
        );
      })}
      {marks.filter((m) => m.kind === "edge").map((m) => <SvgMark key={m.id} m={m} marker={marker} />)}
      {marks.filter((m) => m.kind !== "edge").map((m) => <SvgMark key={m.id} m={m} marker={marker} />)}
    </svg>
  );
}

function SvgMark({ m, marker }: { m: FrameMark; marker: string }) {
  const cls = `m m-${m.kind} r-${m.role}`;
  const op = m.opacity < 1 ? m.opacity : undefined;
  if (m.kind === "edge") {
    const hl = m.role === "link" || m.role === "current" || m.role === "visit";
    return <line className={cls} x1={m.x} y1={m.y} x2={m.x2} y2={m.y2} opacity={op} markerEnd={m.arrow ? `url(#${marker}-arrow${hl ? "-hl" : ""})` : undefined} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind} />;
  }
  if (m.kind === "text") {
    const cursor = m.id.startsWith("cur:") ? m.id.slice(4) : undefined;
    return <text className={cls} x={m.x} y={m.y} dy="0.35em" textAnchor={m.anchor ?? "middle"} fontSize={m.fs} opacity={op} data-id={m.id} data-panel={m.panel} data-kind={m.kind} data-cursor={cursor}>{m.label}</text>;
  }
  const fs = m.fs ?? 14;
  if (m.kind === "circle") {
    return (
      <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind}>
        {m.tip && <title>{m.tip}</title>}
        <circle cx={m.x + m.w / 2} cy={m.y + m.h / 2} r={Math.max(0, m.w / 2)} />
        {m.label !== undefined && <text x={m.x + m.w / 2} y={m.y + m.h / 2} dy="0.35em" textAnchor="middle" fontSize={fitFs(m.label, m.w - 6, fs)}>{fitText(m.label, m.w - 6)}</text>}
      </g>
    );
  }
  if (m.kind === "bar") {
    return (
      <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind}>
        {m.tip && <title>{m.tip}</title>}
        <rect x={m.x} y={m.y} width={Math.max(0, m.w)} height={Math.max(0, m.h)} rx={Math.max(0, Math.min(4, m.w / 3))} />
        {m.label !== undefined && <text x={m.x + m.w / 2} y={m.labelY ?? m.y - 8} textAnchor="middle" fontSize={fs}>{m.label}</text>}
      </g>
    );
  }
  const start = m.anchor === "start";
  const isWindow = m.id.startsWith("win:");
  return (
    <g className={cls} opacity={op} data-id={m.id} data-role={m.role} data-panel={m.panel} data-kind={m.kind} data-testid={isWindow ? "index-span" : undefined}>
      {m.tip && <title>{m.tip}</title>}
      <rect x={m.x} y={m.y} width={Math.max(0, m.w)} height={Math.max(0, m.h)} rx={isWindow ? 3 : Math.max(0, Math.min(10, m.w * 0.2, m.h * 0.3))} />
      {m.label !== undefined && <text x={start ? m.x + 12 : m.x + m.w / 2} y={m.y + m.h / 2} dy="0.35em" textAnchor={start ? "start" : "middle"} fontSize={start ? fs : fitFs(m.label, m.w - 12, fs)}>{start ? m.label : fitText(m.label, m.w - 12)}</text>}
      {m.sub && <text className="m-sub" x={m.x + m.w - 10} y={m.y + m.h / 2} dy="0.35em" textAnchor="end" fontSize={Math.max(10, fs - 2)}>{m.sub}</text>}
    </g>
  );
}

// ------------------------------------------------------------------ canvas
function palette(el: Element): PaintPalette {
  const cs = getComputedStyle(el);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    text: v("--text"), muted: v("--muted"), faint: v("--faint"), idle: v("--idle"), active: v("--active"), hl: v("--hl"), nodeIdle: v("--node-idle"),
    visited: v("--node-visited"), visitedStroke: v("--node-visited-stroke") || v("--settled"), frontier: v("--node-frontier"), onFrontier: v("--on-frontier") || "#fff",
    path: v("--node-path"), edge: v("--edge"), line: v("--line-2"), panel2: v("--panel-2"), onActive: v("--on-active") || "#0a0e13",
    err: v("--err") || "#ff6b6b",
    mono: v("--mono") || "monospace", font: v("--font") || "sans-serif",
  };
}

export function CanvasMarks({ frame, label }: { frame: Frame; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pal = useRef<{ theme: string; p: PaintPalette } | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const theme = document.documentElement.dataset.theme ?? "";
    if (!pal.current || pal.current.theme !== theme) pal.current = { theme, p: palette(c) };
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = c.getBoundingClientRect();
    const g = c.getContext("2d");
    if (!g) return;
    paintFrame(g, frame, pal.current.p, { cssWidth: rect.width, cssHeight: rect.height, dpr });
  }, [frame]);
  return <canvas ref={ref} className="stage-canvas engine-stage" role="img" aria-label={label} data-renderer="canvas" data-marks={frame.marks.length} />;
}


/** Labels shrink (never below 8px) to fit their mark, then truncate with an ellipsis: text never spills out of a node. */
function fitFs(label: string, width: number, fs: number): number {
  return Math.max(8, Math.min(fs, width / Math.max(1, label.length * 0.62)));
}
function fitText(label: string, width: number): string {
  const cap = Math.max(1, Math.floor(width / (8 * 0.62)));
  return label.length <= cap ? label : label.slice(0, Math.max(1, cap - 1)) + "…";
}
