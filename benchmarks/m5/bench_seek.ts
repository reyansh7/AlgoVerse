/**
 * M5: checkpointed seek p95 on a real ~1M-event trace, and interpolate cost
 * at the SVG (2k marks) and Canvas (50k marks) budgets.
 *
 *   cd studio && npx tsx ../benchmarks/m5/bench_seek.ts [trace]
 *
 * If no trace is given, looks for /tmp/m5/large.avtrace; prints JSON.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { IrStream } from "../../packages/trace/src/ir1/stream";
import { Replay } from "../../packages/trace/src/ir1/replay";
import { recognize } from "../../packages/trace/src/ir1/recognize";
import { Engine } from "../../packages/trace/src/ir1/engine/engine";
import { interpolate, type Mark, type Scene } from "../../packages/trace/src/ir1/engine/marks";

function load(path: string): IrStream {
  const s = new IrStream();
  if (!s.pushText(readFileSync(path, "utf8"))) throw new Error(s.problems.join("; "));
  return s;
}
function pct(xs: number[], p: number) {
  const a = xs.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))];
}
function timed(n: number, fn: () => void): number[] {
  const out: number[] = [];
  fn(); // warmup
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    out.push(performance.now() - t0);
  }
  return out;
}

const path = process.argv[2] ?? "/tmp/m5/large.avtrace";
if (!existsSync(path)) {
  console.error(`missing ${path}: generate a ~1M-event trace first`);
  process.exit(2);
}
const stream = load(path);
const nEvents = stream.events.length;
console.error(`loaded ${path}: ${nEvents} events, complete=${stream.complete}`);

const replay = new Replay(stream.events, 2048);
console.error("replay constructed, walking once to fill checkpoints…");
const targets: number[] = [];
let x = 123456789;
for (let i = 0; i < 400; i++) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  targets.push(1 + (x % Math.max(1, nEvents - 1)));
}
// walk once to fill checkpoints
const tWalk0 = performance.now();
replay.seek(nEvents);
console.error(`checkpoint walk: ${(performance.now()-tWalk0).toFixed(1)} ms`);
const seekSamples: number[] = [];
replay.seek(nEvents);
console.error(`sampling ${targets.length} random seeks…`);
for (const q of targets) {
  const t0 = performance.now();
  replay.seek(q);
  seekSamples.push(performance.now() - t0);
}
const seekReport = { n: seekSamples.length, p50_ms: pct(seekSamples, 50), p95_ms: pct(seekSamples, 95), max_ms: Math.max(...seekSamples), target_p95_ms: 16, met: pct(seekSamples, 95) <= 16 };
console.error(`seek p50=${seekReport.p50_ms.toFixed(3)} p95=${seekReport.p95_ms.toFixed(3)} max=${seekReport.max_ms.toFixed(3)} met=${seekReport.met}`);

// Engine construction is O(recognised ops). A 1M-event in-place increment
// has ~170k write ops; building every animation step is not required to
// measure checkpointed Replay.seek (the M5 AC). Cap engine work so this
// bench still reports interpolate + a sceneAt sample on a bounded prefix.
console.error("recognising…");
const tRec0 = performance.now();
const rec = recognize(stream);
console.error(`recognize: ${(performance.now()-tRec0).toFixed(1)} ms, ops=${rec.ops.length}`);
console.error("building engine…");
const tEng0 = performance.now();
const eng = new Engine(stream, rec, { callStack: true, done: true, maxSteps: 4096 });
console.error(`engine: ${(performance.now()-tEng0).toFixed(1)} ms, steps=${eng.steps.length}`);
const idx: number[] = [];
x = 987654321;
for (let i = 0; i < 400; i++) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  idx.push(x % Math.max(1, eng.steps.length));
}
const tSc0 = performance.now();
eng.sceneAt(eng.steps.length - 1);
console.error(`sceneAt warmup: ${(performance.now()-tSc0).toFixed(1)} ms; sampling sceneAt…`);
const sceneSamples: number[] = [];
for (const i of idx) {
  const t0 = performance.now();
  eng.sceneAt(i);
  sceneSamples.push(performance.now() - t0);
}

function fakeScene(marks: number, step: number): Scene {
  const ms: Mark[] = [];
  const cols = Math.ceil(Math.sqrt(marks));
  for (let k = 0; k < marks; k++) {
    const c = k % cols, r = Math.floor(k / cols);
    ms.push({ id: `m${k}`, kind: "rect", panel: "p", x: c * 8, y: r * 8, w: 6, h: 6, label: String(k % 99), role: "idle", fs: 8 });
  }
  return { step, primitive: "move", width: 1000, height: 520, panels: [{ id: "p", kind: "array", title: "T", x: 0, y: 0, w: 1000, h: 520 }], marks: ms };
}
function interpCost(marks: number, n = 120) {
  const a = fakeScene(marks, 0), b = fakeScene(marks, 1);
  // shift every mark a little so interpolation does work
  for (const m of b.marks) m.x += 4;
  interpolate(a, b, 0.5);
  const s: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    interpolate(a, b, (i + 1) / (n + 1));
    s.push(performance.now() - t0);
  }
  return { marks, n, p50_ms: pct(s, 50), p95_ms: pct(s, 95), fps_if_frame_is_p95: 1000 / Math.max(0.001, pct(s, 95)) };
}

const report = {
  trace: path,
  events: nEvents,
  engineSteps: eng.steps.length,
  checkpointEvery: 2048,
  seek_replay: { n: seekSamples.length, p50_ms: pct(seekSamples, 50), p95_ms: pct(seekSamples, 95), max_ms: Math.max(...seekSamples), target_p95_ms: 16, met: pct(seekSamples, 95) <= 16 },
  seek_sceneAt: { n: sceneSamples.length, p50_ms: pct(sceneSamples, 50), p95_ms: pct(sceneSamples, 95), max_ms: Math.max(...sceneSamples) },
  interpolate: { svg_2k: interpCost(2000), canvas_50k: interpCost(50_000, 40) },
};
console.log(JSON.stringify(report, null, 2));
const out = process.argv[3];
if (out) writeFileSync(out, JSON.stringify(report, null, 2));
