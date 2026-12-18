/**
 * Coverage accounting: obj.free is lifecycle metadata, not reconstruction.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { account } from "./coverage";

test("obj.free counts as metadata, not reconstruction", () => {
  const events = [
    { seq: 1, k: "obj.new" },
    { seq: 2, k: "obj.mut" },
    { seq: 3, k: "obj.free" },
    { seq: 4, k: "gap" },
  ];
  const cov = account(events, []);
  assert.equal(cov.reconstruction, 2); // new + mut only
  assert.equal(cov.metadata, 2); // free + gap
  assert.equal(cov.dropped, 0);
});
