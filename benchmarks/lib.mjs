/**
 * Shared benchmark helpers.
 *
 * Deliberately small and dependency-free. The point of these numbers is to
 * establish a baseline that later optimizations are measured against, not to
 * produce publication-grade microbenchmarks.
 */

/** Run `fn` n times, return median and mean milliseconds. */
export function timeIt(fn, iterations = 5) {
  const samples = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return {
    medianMs: samples[Math.floor(samples.length / 2)],
    meanMs: samples.reduce((a, b) => a + b, 0) / samples.length,
    minMs: samples[0],
  };
}

/**
 * Approximate retained heap of whatever `build` returns.
 *
 * Without --expose-gc this is a lower bound contaminated by whatever the
 * collector has not yet reclaimed. Run with `node --expose-gc` for numbers
 * worth quoting; the report labels which mode produced them.
 */
export function retainedBytes(build) {
  const gc = globalThis.gc;
  if (gc) {
    gc();
    gc();
  }
  const before = process.memoryUsage().heapUsed;
  const held = build();
  if (gc) gc();
  const after = process.memoryUsage().heapUsed;
  // Touch `held` so it cannot be optimized away before the measurement.
  void (Array.isArray(held) ? held.length : typeof held);
  return { bytes: Math.max(0, after - before), precise: Boolean(gc), held };
}

export const hasGc = Boolean(globalThis.gc);

export function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function ms(value) {
  return `${value.toFixed(3)} ms`;
}

/** Fixed-width table printer — no dependencies, stable output for diffing. */
export function table(rows, columns) {
  const widths = columns.map((c) =>
    Math.max(c.header.length, ...rows.map((r) => String(c.value(r)).length)),
  );
  const line = (cells) =>
    cells.map((cell, i) => String(cell).padEnd(widths[i])).join("  ");
  console.log(line(columns.map((c) => c.header)));
  console.log(line(widths.map((w) => "-".repeat(w))));
  for (const row of rows) console.log(line(columns.map((c) => c.value(row))));
}

/**
 * Generate a synthetic bubble-sort trace of a requested size.
 *
 * Synthetic rather than captured because the interesting axis is event count,
 * and no committed fixture is large enough to show the memory behaviour that
 * checkpointing exists to fix.
 */
export function syntheticSortTrace(n) {
  const array = [];
  for (let i = 0; i < n; i++) array.push((i * 7919) % n);
  const work = [...array];
  const events = [];
  let t = 0;
  events.push({ type: "program.start", timestamp: t++, data: {} });
  events.push({
    type: "loop.enter",
    timestamp: t++,
    data: { id: "L1", kind: "for", label: "i in range(n)" },
  });
  for (let i = 0; i < n; i++) {
    events.push({ type: "loop.iteration", timestamp: t++, data: { id: "L1", n: i } });
    for (let j = 0; j < n - i - 1; j++) {
      events.push({
        type: "compare",
        timestamp: t++,
        line: 4,
        data: { i: j, j: j + 1, values: [work[j], work[j + 1]] },
      });
      const taken = work[j] > work[j + 1];
      events.push({ type: "branch", timestamp: t++, line: 4, data: { taken, kind: "if" } });
      if (taken) {
        const tmp = work[j];
        work[j] = work[j + 1];
        work[j + 1] = tmp;
        events.push({ type: "swap", timestamp: t++, line: 5, data: { i: j, j: j + 1 } });
      }
    }
  }
  events.push({
    type: "loop.exit",
    timestamp: t++,
    data: { id: "L1", iterations: n, reason: "normal" },
  });
  events.push({ type: "program.end", timestamp: t++, data: { status: "success" } });

  return {
    version: "0.3",
    language: "synthetic",
    algorithm: "synthetic_sort",
    metadata: { initial: { array } },
    outcome: { status: "success" },
    events,
  };
}
