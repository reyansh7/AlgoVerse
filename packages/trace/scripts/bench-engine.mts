/**
 * Engine timings on a committed recording and on generated long traces:
 * `npx tsx scripts/bench-engine.mts`. Prints medians of RUNS runs.
 * Uses only the public engine entry points, so it runs on older commits too.
 */
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { IrStream } from "../src/ir1/stream";
import { analyse } from "../src/ir1/semantics";
import { recognize } from "../src/ir1/recognize";
import { Engine } from "../src/ir1/engine/engine";

const RUNS = 5;

/** A scan of `n` items with a predicate, a counter and a subscript per iteration. */
function scan(n: number): IrStream {
  const stream = new IrStream();
  const text = "count = 0\nfor i in range(len(a)):\n    if a[i] > a[0]:\n        count += 1\n";
  const int = (v: number) => ({ t: "int", v });
  const at = (l: number) => ({ f: 1, l });
  const rows: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: n, items: Array.from({ length: n }, (_, i) => int(i % 7)) } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: { t: "ref", oid: 1 }, loc: at(1) },
    { k: "line", fr: 1, loc: at(1) },
    { k: "var.set", fr: 1, scope: "local", name: "count", v: int(0), loc: at(1) },
  ];
  let count = 0;
  for (let i = 0; i < n; i++) {
    rows.push({ k: "line", fr: 1, loc: at(2) }, { k: "var.set", fr: 1, scope: "local", name: "i", v: int(i), loc: at(2) }, { k: "line", fr: 1, loc: at(3) });
    rows.push({ k: "branch", fr: 1, taken: i % 7 > 0, loc: at(3) });
    if (i % 7 > 0) rows.push({ k: "line", fr: 1, loc: at(4) }, { k: "var.set", fr: 1, scope: "local", name: "count", v: int(++count), loc: at(4) });
  }
  rows.push({ k: "frame.exit", fr: 1, how: "return" });
  stream.sources.set(1, { fid: 1, path: "scan.py", text, lang: "python" });
  stream.events = rows.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as never;
  return stream;
}

function median(times: number[]): number {
  return times.sort((a, b) => a - b)[times.length >> 1];
}

function time(fn: () => void): number {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

function recorded(): IrStream {
  const stream = new IrStream();
  for (const line of readFileSync(new URL("../fixtures/crosslang/bfs_map-java.avtrace", import.meta.url), "utf8").split("\n")) stream.push(line);
  return stream;
}
const cases: [string, () => IrStream][] = [["bfs_map-java (recorded)", recorded], ["scan 1,000", () => scan(1000)], ["scan 10,000", () => scan(10000)]];

console.log(`node ${process.version}, ${cpus()[0].model.trim()}, median of ${RUNS}`);
console.log("case | events | steps | analyse ms | build ms | draw every step ms | worst step ms");
for (const [name, make] of cases) {
  const analysed: number[] = [], built: number[] = [], drawn: number[] = [], worst: number[] = [];
  let events = 0, steps = 0;
  for (let run = 0; run < RUNS; run++) {
    const stream = make();
    events = stream.events.length;
    analysed.push(time(() => analyse(stream)));
    let engine!: Engine;
    built.push(time(() => { engine = new Engine(stream, recognize(stream), {}); }));
    steps = engine.steps.length;
    // Seeking is what a scrub costs; sample at most 500 positions, spread over the run.
    const stride = Math.max(1, Math.floor(steps / 500));
    let max = 0, total = 0;
    for (let i = 0; i < steps; i += stride) {
      const took = time(() => { engine.sceneAt(i); });
      total += took;
      max = Math.max(max, took);
    }
    drawn.push(total);
    worst.push(max);
  }
  console.log([name, events, steps, median(analysed).toFixed(0), median(built).toFixed(0), median(drawn).toFixed(0), median(worst).toFixed(1)].join(" | "));
}
