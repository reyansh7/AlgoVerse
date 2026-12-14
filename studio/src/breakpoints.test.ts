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
