/**
 * Benchmark: eager reduction vs checkpointed replay.
 *
 * Question this answers: does checkpointing actually buy anything, and what
 * does it cost? Run before claiming the optimization works.
 *
 *   node benchmarks/replay.mjs
 *   node --expose-gc benchmarks/replay.mjs     # precise memory numbers
 */

import { reduceTrace, TraceReplay } from "@algoverse/trace";
import { hasGc, mb, ms, retainedBytes, syntheticSortTrace, table, timeIt } from "./lib.mjs";

const SIZES = [40, 80, 140];
const INTERVALS = [1, 16, 64, 256];

console.log("AlgoVerse — reduction vs checkpointed replay");
console.log(
  hasGc
    ? "memory: measured with forced GC"
    : "memory: OMITTED — heap deltas without --expose-gc are noise. Use `npm run bench:mem`.",
);
console.log();

for (const n of SIZES) {
  const doc = syntheticSortTrace(n);
  const events = doc.events.length;
  const traceBytes = Buffer.byteLength(JSON.stringify(doc));

  console.log(`── array ${n} · ${events.toLocaleString()} events · trace ${mb(traceBytes)}`);

  const eagerMem = retainedBytes(() => reduceTrace(doc));
  const eagerTime = timeIt(() => reduceTrace(doc), 3);
  const frames = eagerMem.held;

  const rows = [];
  for (const interval of INTERVALS) {
    const mem = retainedBytes(() => new TraceReplay(doc, { checkpointInterval: interval }));
    const replay = mem.held;
    const build = timeIt(() => new TraceReplay(doc, { checkpointInterval: interval }), 3);

    // Sequential playback: the common case, should be ~O(1) per step.
    const seq = timeIt(() => {
      for (let i = 0; i < replay.length; i++) replay.frameAt(i);
    }, 3);

    // Cold random seeks: the case checkpoint interval directly controls.
    const targets = [];
    for (let i = 0; i < 500; i++) {
      targets.push(Math.floor((i * 7919) % replay.length));
    }
    const seek = timeIt(() => {
      for (const t of targets) replay.frameAt(t);
    }, 3);

    rows.push({
      interval,
      checkpoints: replay.checkpointCount,
      bytes: mem.bytes,
      buildMs: build.medianMs,
      perStepUs: (seq.medianMs * 1000) / replay.length,
      perSeekUs: (seek.medianMs * 1000) / targets.length,
      ratio: eagerMem.bytes > 0 ? mem.bytes / eagerMem.bytes : NaN,
    });
  }

  table(
    [
      {
        interval: "eager",
        checkpoints: frames.length,
        bytes: eagerMem.bytes,
        buildMs: eagerTime.medianMs,
        perStepUs: 0,
        perSeekUs: 0,
        ratio: 1,
      },
      ...rows,
    ],
    [
      { header: "mode", value: (r) => (r.interval === "eager" ? "eager" : `cp=${r.interval}`) },
      { header: "snapshots", value: (r) => r.checkpoints },
      // Heap deltas without a forced GC are dominated by uncollected garbage
      // and routinely come out negative or backwards. Printing them would be
      // worse than printing nothing.
      ...(hasGc
        ? [
            { header: "retained", value: (r) => mb(r.bytes) },
            {
              header: "vs eager",
              value: (r) => (Number.isNaN(r.ratio) ? "n/a" : `${(r.ratio * 100).toFixed(1)}%`),
            },
          ]
        : []),
      { header: "build", value: (r) => ms(r.buildMs) },
      { header: "per step", value: (r) => (r.perStepUs ? `${r.perStepUs.toFixed(2)} us` : "-") },
      { header: "per seek", value: (r) => (r.perSeekUs ? `${r.perSeekUs.toFixed(2)} us` : "-") },
    ],
  );
  console.log();
}

console.log(
  "Reading this: `retained` for eager is every frame held at once; for cp=N it is\n" +
    "the checkpoints only. `per seek` is cold random access and should grow with the\n" +
    "interval; `per step` is sequential playback and should stay flat.",
);
