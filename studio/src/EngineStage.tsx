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

export type Renderer = "auto" | "svg" | "canvas";
type Fetch = (ver: number, steps: number[]) => Promise<{ ver: number; scenes: [number, Scene][] }>;

const PREFETCH = 8;
const KEEP = 400;

interface Props {
  frame: StructureFrame;
  ver: number;
  fetch: Fetch;
  reduced: boolean;
  renderer: Renderer;
  onRenderer?: (r: "svg" | "canvas", marks: number) => void;
}

export function EngineStage({ frame, ver, fetch, reduced, renderer, onRenderer }: Props) {
  const cache = useRef(new Map<number, Scene>());
  const cacheVer = useRef(ver);
  const inflight = useRef(new Set<number>());
  const [tick, setTick] = useState(0);
  const last = useRef<Frame | null>(null);
  if (cacheVer.current !== ver) {
    cacheVer.current = ver;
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
      want.forEach((q) => inflight.current.delete(q));
      if (r.ver !== cacheVer.current) return;
      for (const [q, s] of r.scenes) cache.current.set(q, s);
      if (cache.current.size > KEEP) for (const k of [...cache.current.keys()]) if (Math.abs(k - b) > KEEP / 2) cache.current.delete(k);
      setTick((x) => x + 1);
    });
  }, [a, b, ver, fetch]);

  const sa = cache.current.get(a), sb = cache.current.get(b);
  const ready = !!(sa && sb);
  const out = useMemo<Frame | null>(() => {
    if (sa && sb) return reduced ? still(frame.t < 0.5 ? sa : sb) : interpolate(sa, sb, frame.t);
    const one = sb ?? sa;
    return one ? still(one) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sa, sb, frame.t, reduced, tick]);
  if (out) last.current = out;
  const f = out ?? last.current;
  const marks = f?.marks.length ?? 0;
  const use: "svg" | "canvas" = renderer === "auto" ? (marks > SVG_MAX_MARKS ? "canvas" : "svg") : renderer;
  useEffect(() => { if (f) onRenderer?.(use, marks); }, [use, marks, f, onRenderer]);
  if (!f) return <div className="engine-wrap" data-ready="false" />;
  const label = `${f.panels.map((p) => p.title).join(", ")}`;
  return (
    <div className="engine-wrap" data-ready={ready ? "true" : "false"} data-panels={f.panels.map((p) => p.kind).join(",")} data-es={b} data-renderer={use}>
      {use === "svg" ? <SvgMarks frame={f} label={label} /> : <CanvasMarks frame={f} label={label} />}
    </div>
  );
}
