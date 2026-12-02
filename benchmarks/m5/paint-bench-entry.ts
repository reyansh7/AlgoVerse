/**
 * Browser-side entry for the honest 50k Canvas FPS bench. Bundled as an IIFE
 * (`PaintBench`) by bench_paint.ts and run inside Chromium.
 */
import { interpolate, type Mark, type Scene } from "../../packages/trace/src/ir1/engine/marks";
import { paintFrame, DEFAULT_PALETTE } from "../../studio/src/paintFrame";

function fakeScene(marks: number, step: number): Scene {
  const ms: Mark[] = [];
  const cols = Math.ceil(Math.sqrt(marks));
  for (let k = 0; k < marks; k++) {
    const c = k % cols, r = Math.floor(k / cols);
    ms.push({ id: `m${k}`, kind: "rect", panel: "p", x: c * 8, y: r * 8, w: 6, h: 6, label: String(k % 99), role: "idle", fs: 8 });
  }
  return { step, primitive: "move", width: 1000, height: 520, panels: [{ id: "p", kind: "array", title: "T", x: 0, y: 0, w: 1000, h: 520 }], marks: ms };
}

function pct(xs: number[], p: number) {
  const a = xs.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))];
}

export function measure(opts: { marks: number; frames: number; width: number; height: number; dpr: number; moving?: number }) {
  const canvas = document.getElementById("c") as HTMLCanvasElement;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no 2d context");
  const a = fakeScene(opts.marks, 0);
  const b = fakeScene(opts.marks, 1);
  // `moving`: share of marks that change between the two scenes (1 = every mark moves, the worst case; a typical step changes a few)
  const movers = Math.max(1, Math.round(b.marks.length * (opts.moving ?? 1)));
  for (let i = 0; i < movers; i++) b.marks[Math.floor((i * b.marks.length) / movers)].x += 4;
  const view = { cssWidth: opts.width, cssHeight: opts.height, dpr: opts.dpr };
  // warmup: interpolate + paint + flush
  const warm = interpolate(a, b, 0.5);
  paintFrame(g, warm, DEFAULT_PALETTE, view);
  g.getImageData(0, 0, 1, 1);
  const samples: number[] = [];
  const interpS: number[] = [];
  for (let i = 0; i < opts.frames; i++) {
    const t = (i + 1) / (opts.frames + 1);
    const t0 = performance.now();
    const frame = interpolate(a, b, t);
    interpS.push(performance.now() - t0);
    paintFrame(g, frame, DEFAULT_PALETTE, view);
    // Force the 2D rasterizer to finish so we do not report a queued paint.
    g.getImageData(0, 0, 1, 1);
    samples.push(performance.now() - t0);
  }
  const p50 = pct(samples, 50);
  const p95 = pct(samples, 95);
  return {
    marks: opts.marks,
    moving_share: opts.moving ?? 1,
    frames: opts.frames,
    width: opts.width,
    height: opts.height,
    dpr: opts.dpr,
    p50_ms: p50,
    interpolate_p50_ms: pct(interpS, 50),
    p95_ms: p95,
    max_ms: Math.max(...samples),
    fps_if_frame_is_p95: 1000 / Math.max(0.001, p95),
    target_fps: 60,
    met_60fps: p95 <= 1000 / 60,
    method: "Chromium Canvas 2D: interpolate + paintFrame + getImageData flush",
  };
}

declare global { interface Window { PaintBench?: { measure: typeof measure } } }
export { interpolate, paintFrame, DEFAULT_PALETTE };
