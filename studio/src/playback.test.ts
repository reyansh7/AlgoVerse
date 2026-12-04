import assert from "node:assert/strict";
import { test } from "node:test";
import { advancePlay, frameStats } from "./playback";

test("frame stats report the median and the slow tail", () => {
  const samples = [...Array(18).fill(16), 40, 40];
  const stats = frameStats(samples);
  assert.ok(stats);
  assert.equal(stats!.n, 20);
  assert.equal(stats!.median, 16);
  assert.equal(stats!.fps, 63);
  assert.equal(stats!.p95, 40);
});

test("the hold between steps does not skip ahead one step per frame", () => {
  let p = 0;
  let phase = 0;
  const dur = 1100;
  for (let t = 0; t < 3000; t += 16) {
    const next = advancePlay(p, phase, 16, dur, 100);
    p = next.p;
    phase = next.phase;
  }
  // 3000 ms at 1100 ms/step is step 2, partway through. The bug burned a step every frame.
  assert.ok(p > 2 && p < 3.2, `expected about step 2.7, got ${p}`);
});

test("a step becomes the next integer only after the full duration", () => {
  let p = 0;
  let phase = 0;
  for (let i = 0; i < 68; i++) {
    const next = advancePlay(p, phase, 16, 1100, 10);
    p = next.p;
    phase = next.phase;
    assert.ok(p < 1, `crossed into the next step at frame ${i}, p=${p}`);
  }
  const landed = advancePlay(p, phase, 16, 1100, 10);
  assert.equal(landed.p, 1);
  assert.equal(landed.phase, 0);
});
