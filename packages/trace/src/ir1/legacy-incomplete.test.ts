import { test } from "node:test";
import assert from "node:assert/strict";
import { loadLegacyV0 } from "./legacyV0";

const doc = (metadata: Record<string, unknown>) => JSON.stringify({
  version: "0.3",
  language: "python",
  algorithm: "bubble_sort",
  metadata: { initial: { array: [2, 1] }, ...metadata },
  events: [{ type: "swap", timestamp: 1, data: { i: 0, j: 1 } }],
});

test("a legacy recording is complete unless its recorder says it failed part way", () => {
  assert.equal(loadLegacyV0(doc({})).analysis.complete, true);
  const partial = loadLegacyV0(doc({ incomplete: "tracer error: RuntimeError: boom" }));
  assert.equal(partial.analysis.complete, false);
  assert.equal(partial.analysis.gaps, 1);
  assert.match(partial.problems.join(" "), /incomplete: tracer error/);
});
