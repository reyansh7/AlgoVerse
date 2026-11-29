/**
 * Checkpointed replay must be indistinguishable from eager reduction.
 *
 * The contract is exactly one sentence: for every document, every step, and
 * every checkpoint interval, `replay.frameAt(i)` deep-equals
 * `reduceTrace(doc)[i]`. Everything else here exists to attack that claim from
 * a different direction — random seeks, backward walks, interval sweeps, and
 * checkpoint-boundary arithmetic — because a checkpoint bug is exactly the
 * kind that hides until someone scrubs a timeline.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrace, reduceTrace, reduceTraceDetailed, TraceReplay } from "./index";
import type { TraceDocument } from "./schema";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");
const fixtures = readdirSync(fixturesDir)
  .filter((f) => f.endsWith(".trace.json"))
  .map((f) => ({
    name: f,
    doc: parseTrace(readFileSync(join(fixturesDir, f), "utf8")) as TraceDocument,
  }));

/** Deterministic PRNG so a failing seek is reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe("TraceReplay — equivalence with eager reduction", () => {
  assert.ok(fixtures.length >= 5, "expected the canonical fixture set");

  for (const { name, doc } of fixtures) {
    it(`reconstructs every frame of ${name} identically`, () => {
      const eager = reduceTrace(doc);
      const replay = new TraceReplay(doc, { checkpointInterval: 4 });
      assert.equal(replay.length, eager.length);
      for (let i = 0; i < eager.length; i++) {
        assert.deepEqual(replay.frameAt(i), eager[i], `step ${i}`);
      }
    });

    it(`reconstructs ${name} identically when walked backward`, () => {
      // Backward walking always misses the resumable cursor, so every step
      // rewinds to a checkpoint and replays forward. This is the path that
      // catches checkpoint state being aliased rather than copied.
      const eager = reduceTrace(doc);
      const replay = new TraceReplay(doc, { checkpointInterval: 3 });
      for (let i = eager.length - 1; i >= 0; i--) {
        assert.deepEqual(replay.frameAt(i), eager[i], `step ${i}`);
      }
    });

    it(`reconstructs ${name} identically under random seeks`, () => {
      const eager = reduceTrace(doc);
      const replay = new TraceReplay(doc, { checkpointInterval: 5 });
      const rand = lcg(0xa1607e);
      for (let n = 0; n < 200; n++) {
        const i = Math.floor(rand() * eager.length);
        assert.deepEqual(replay.frameAt(i), eager[i], `seek ${i}`);
      }
    });
  }
});

describe("TraceReplay — checkpoint interval", () => {
  const doc = fixtures.find((f) => f.name === "bubble.trace.json")!.doc;
  const eager = reduceTrace(doc);

  for (const interval of [1, 2, 3, 7, 64, 1000]) {
    it(`is exact at interval ${interval}`, () => {
      const replay = new TraceReplay(doc, { checkpointInterval: interval });
      for (let i = 0; i < eager.length; i++) {
        assert.deepEqual(replay.frameAt(i), eager[i], `step ${i}`);
      }
    });
  }

  it("stores fewer checkpoints as the interval grows", () => {
    const dense = new TraceReplay(doc, { checkpointInterval: 1 });
    const sparse = new TraceReplay(doc, { checkpointInterval: 1000 });
    // interval 1 => bootstrap + one per event; interval 1000 => bootstrap only.
    assert.equal(dense.checkpointCount, eager.length + 1);
    assert.equal(sparse.checkpointCount, 1);
    assert.ok(sparse.checkpointCount < dense.checkpointCount);
  });

  it("clamps a nonsensical interval instead of dividing by zero", () => {
    for (const bad of [0, -5, 0.4]) {
      const replay = new TraceReplay(doc, { checkpointInterval: bad });
      assert.equal(replay.checkpointInterval, 1);
      assert.deepEqual(replay.frameAt(0), eager[0]);
    }
  });

  it("defaults to the documented interval", () => {
    assert.equal(new TraceReplay(doc).checkpointInterval, 64);
  });
});

describe("TraceReplay — bounds and stats", () => {
  const doc = fixtures.find((f) => f.name === "bubble.trace.json")!.doc;

  it("returns null outside the frame range", () => {
    const replay = new TraceReplay(doc);
    assert.equal(replay.frameAt(-1), null);
    assert.equal(replay.frameAt(replay.length), null);
    assert.equal(replay.frameAt(10_000), null);
  });

  it("reports the same stats as reduceTraceDetailed", () => {
    for (const { name, doc: d } of fixtures) {
      assert.deepEqual(
        new TraceReplay(d).stats,
        reduceTraceDetailed(d).stats,
        name,
      );
    }
  });

  it("toFrames matches reduceTrace", () => {
    assert.deepEqual(new TraceReplay(doc).toFrames(), reduceTrace(doc));
  });

  it("never hands out a frame that later mutates", () => {
    // The cursor keeps being mutated as playback advances, so a returned frame
    // must be a copy. If it aliased the cursor, held frames would rewrite
    // themselves underneath the caller.
    const replay = new TraceReplay(doc, { checkpointInterval: 2 });
    const held = replay.frameAt(0)!;
    const snapshot = structuredClone(held);
    for (let i = 1; i < replay.length; i++) replay.frameAt(i);
    assert.deepEqual(held, snapshot);
  });
});

describe("TraceReplay — empty and single-event documents", () => {
  const base = {
    version: "0.3" as const,
    language: "python",
    algorithm: "edge_case",
    metadata: { initial: {} },
  };

  it("handles a document with no events", () => {
    const doc = parseTrace(JSON.stringify({ ...base, events: [] }));
    const replay = new TraceReplay(doc);
    assert.equal(replay.length, 0);
    assert.equal(replay.frameAt(0), null);
    assert.deepEqual(replay.toFrames(), reduceTrace(doc));
  });

  it("handles a single-event document", () => {
    const doc = parseTrace(
      JSON.stringify({
        ...base,
        events: [{ type: "assign", timestamp: 1, data: { name: "x", value: 1 } }],
      }),
    );
    const replay = new TraceReplay(doc, { checkpointInterval: 1 });
    assert.deepEqual(replay.frameAt(0), reduceTrace(doc)[0]);
  });
});
