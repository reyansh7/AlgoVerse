/**
 * M5 stage: scenes come from the engine in the worker, on demand, by engine
 * step index; the UI only interpolates between two completed scenes and
 * renders. Seeking anywhere asks for exactly the two scenes it needs (plus a
 * small prefetch window), so a 1M-event trace costs the same per frame as a
 * tiny one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { StructureFrame } from "@ir1/scene";
import { interpolate, still, type Frame, type Scene } from "@ir1/engine/marks";
import { CanvasMarks, SvgMarks, SVG_MAX_MARKS } from "./marksRender";

const NARROW = 720;

/** One button for each name: several structures can be called the same, one after another. */
export function pinGroups(panels: { id: string; title: string; caption?: string }[]): { label: string; ids: string[] }[] {
  const groups = new Map<string, { label: string; ids: string[] }>();
  for (const p of panels) {
    const label = p.caption ? `${p.title} · ${p.caption}` : p.title;
    const g = groups.get(label);
    if (g) g.ids.push(p.id); else groups.set(label, { label, ids: [p.id] });
  }
  return [...groups.values()];
}

/**
 * The order panels are stacked in on a narrow screen, where only the first is in view: the chosen
 * one, then those that are open, then those collapsed to a chip.
 */
export function stackOrder<P extends { id: string }>(panels: P[], marks: { id: string; panel?: string }[], focus: string | null): P[] {
  const collapsed = new Set(marks.filter((m) => m.id.startsWith("chip:")).map((m) => m.panel));
  const rank = (p: P) => (p.id === focus ? 0 : collapsed.has(p.id) ? 2 : 1);
  return [...panels].sort((a, b) => rank(a) - rank(b));
}

export type Renderer = "auto" | "svg" | "canvas";
type Fetch = (ver: number, steps: number[]) => Promise<{ ver: number; scenes: [number, Scene][] }>;

const PREFETCH = 16;
const KEEP = 400;

interface Props {
  frame: StructureFrame;
  ver: number;
  fetch: Fetch;
  pinKey?: string;
  reduced: boolean;
  renderer: Renderer;
  onRenderer?: (r: "svg" | "canvas", marks: number) => void;
}

export function EngineStage({ frame, ver, fetch, pinKey, reduced, renderer, onRenderer }: Props) {
  const cache = useRef(new Map<number, Scene>());
  const cacheVer = useRef(ver);
  const cachePin = useRef(pinKey);
  const inflight = useRef(new Set<number>());
  const [tick, setTick] = useState(0);
  if (cacheVer.current !== ver || cachePin.current !== pinKey) {
    cacheVer.current = ver;
    cachePin.current = pinKey;
    cache.current.clear();
    inflight.current.clear();
  }
  const a = frame.from.es, b = frame.to.es;
  useEffect(() => {
    const want: number[] = [];
    const need = [a, b];
    for (let q = Math.max(0, b - PREFETCH); q <= b + PREFETCH; q++) need.push(q);
    for (const q of need) if (!cache.current.has(q) && !inflight.current.has(q) && !want.includes(q)) want.push(q);
    if (!want.length) return;
    want.forEach((q) => inflight.current.add(q));
    fetch(ver, want).then((r) => {
      if (r.ver !== cacheVer.current || pinKey !== cachePin.current) return;
      want.forEach((q) => inflight.current.delete(q));
      for (const [q, s] of r.scenes) cache.current.set(q, s);
      if (cache.current.size > KEEP) for (const k of [...cache.current.keys()]) if (Math.abs(k - b) > KEEP / 2) cache.current.delete(k);
      setTick((x) => x + 1);
    });
  }, [a, b, ver, fetch, pinKey]);

  const wrap = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [focus, setFocus] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const apply = () => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (narrow) return;
      e.preventDefault();
      setZoom((z) => Math.min(4, Math.max(0.6, z * (e.deltaY < 0 ? 1.12 : 1 / 1.12))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [narrow]);
  const sa = cache.current.get(a), sb = cache.current.get(b);
  const ready = !!(sa && sb);
  const painted = useRef<{ ver: number; frame: Frame } | null>(null);
  const current = useMemo<Frame | null>(() => {
    if (!sb) return null;
    return reduced || !sa ? still(sb) : interpolate(sa, sb, frame.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sa, sb, frame.t, reduced, tick]);
  // Quick steps can outrun the worker: keep the last drawing of this recording up, not an empty stage.
  if (current) painted.current = { ver, frame: current };
  const f = current ?? (painted.current?.ver === ver ? painted.current.frame : null);
  const marks = f?.marks.length ?? 0;
  const use: "svg" | "canvas" = renderer === "auto" ? (marks > SVG_MAX_MARKS ? "canvas" : "svg") : renderer;
  useEffect(() => { if (f) onRenderer?.(use, marks); }, [use, marks, f, onRenderer]);
  if (!f) return <div className="engine-wrap" ref={wrap} data-ready="false" />;
  const visible = f.panels.filter((p) => !p.hidden);
  const label = `${visible.map((p) => p.title).join(", ")}`;
  const fit = () => { setZoom(1); setPan({ x: 0, y: 0 }); setFocus(null); };
  // A panel for a structure that does not exist yet has no box, so it gets no title and no chip.
  const drawn = { ...f, panels: visible };
  const surface = !visible.length && !f.marks.length ? <p className="engine-empty">{f.step > 0 ? "No structure to draw yet: the program has not created one at this step." : "Nothing to draw yet. Press Play, or the right arrow, to run the first statement."}</p>
    : use === "canvas" ? <CanvasMarks frame={drawn} label={label} />
    : narrow ? (
      <div className="engine-stack">
        {stackOrder(visible, f.marks, focus).map((p, i) => (
          <SvgMarks key={p.id} frame={drawn} label={p.title} panelId={p.id} marker={`s${i}`} tight />
        ))}
      </div>
    ) : (
      <div className="engine-zoom" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
        <SvgMarks frame={drawn} label={label} panelId={focus ?? undefined} />
      </div>
    );
  // The first statements build nothing to draw: say so rather than leave the stage blank.
  const bare = visible.length > 0 && visible.every((p) => p.kind === "callstack");
  return (
    <div
      className="engine-wrap"
      ref={wrap}
      data-ready={ready ? "true" : "false"}
      data-panels={f.panels.map((p) => p.kind).join(",")}
      data-es={b}
      data-renderer={use}
      data-layout={narrow ? "stack" : "fit"}
      data-zoom={zoom.toFixed(2)}
      data-focus={focus ?? ""}
      onPointerDown={(e) => {
        if (narrow || e.button !== 0) return;
        drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
      }}
      onPointerUp={() => { drag.current = null; }}
    >
      <div className="zoom-tools" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="chip" onClick={() => setZoom((z) => Math.min(4, z * 1.25))} aria-label="Zoom in">+</button>
        <button type="button" className="chip" onClick={() => setZoom((z) => Math.max(0.6, z / 1.25))} aria-label="Zoom out">−</button>
        <button type="button" className="chip" onClick={fit} aria-label="Fit to view">Fit</button>
        {visible.length > 1 && <span className="pin-label">Show only</span>}
        {pinGroups(visible).map(({ label, ids }) => {
          const on = ids.includes(focus ?? "");
          return (
            <button type="button" key={label} className={`chip ${on ? "on" : ""}`} onClick={() => { setFocus(on ? null : ids[ids.length - 1]); setZoom(1); setPan({ x: 0, y: 0 }); }} aria-pressed={on}>
              {ids.length > 1 ? `${label} ×${ids.length}` : label}
            </button>
          );
        })}
      </div>
      {surface}
      {bare && <p className="engine-hint">Only the call stack to draw at this step.</p>}
    </div>
  );
}
