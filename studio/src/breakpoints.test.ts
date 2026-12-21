import assert from "node:assert/strict";
import { test } from "node:test";
import { nextBreak, toggleBreak } from "./breakpoints";

// Source line of each step, as the timeline reports it (undefined = a step with no line).
const lines = [1, 2, 3, 2, 3, 2, 4, undefined, 5];

test("continue goes to the next step on a breakpoint line, after the current one", () => {
  const bps = new Set([3, 5]);
  assert.equal(nextBreak(lines, 0, 1, bps), 2);
  assert.equal(nextBreak(lines, 2, 1, bps), 4);
  assert.equal(nextBreak(lines, 4, 1, bps), 8);
});

test("running back goes to the previous step on a breakpoint line", () => {
  const bps = new Set([3, 2]);
  assert.equal(nextBreak(lines, 8, -1, bps), 5);
  assert.equal(nextBreak(lines, 5, -1, bps), 4);
  assert.equal(nextBreak(lines, 2, -1, bps), 1);
});

test("with nothing ahead there is no stop", () => {
  assert.equal(nextBreak(lines, 8, 1, new Set([5])), null);
  assert.equal(nextBreak(lines, 0, -1, new Set([1])), null);
  assert.equal(nextBreak(lines, 0, 1, new Set()), null);
  assert.equal(nextBreak(lines, 0, 1, new Set([99])), null);
});

test("toggling adds then removes a line without mutating the old set", () => {
  const a = new Set<number>();
  const b = toggleBreak(a, 7);
  assert.deepEqual([...b], [7]);
  assert.deepEqual([...a], []);
  assert.deepEqual([...toggleBreak(b, 7)], []);
});

test("a scan searches only steps beyond what an earlier page already held", async () => {
  const { scanPage, scanned } = await import("./breakpoints");
  const bps = new Set([7]);
  const lines = [1, 7, 2, 3];
  // forward from global step 100; this page starts at 100, so its first hit is not past the origin
  const scan = { dir: 1 as const, bound: 100, origin: { first: 100, at: 100 } };
  assert.equal(scanPage(lines, 100, scan, bps), 1);
  assert.equal(scanPage(lines, 100, { ...scan, bound: 101 }, bps), null);
  // backward: a hit in the overlap at or after the bound is ignored
  const back = { dir: -1 as const, bound: 102, origin: { first: 102, at: 103 } };
  assert.equal(scanPage(lines, 100, back, bps), 1);
  assert.equal(scanPage(lines, 100, { ...back, bound: 101 }, bps), null);
  assert.deepEqual(scanned(scan, 100, 4), { ...scan, bound: 103 });
  assert.deepEqual(scanned(back, 100, 4), { ...back, bound: 100 });
});
