import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accumulateSteps } from "./clock";

describe("accumulateSteps", () => {
  it("does not advance when dt is below the step budget", () => {
    assert.deepEqual(accumulateSteps(0, 100, 400), { acc: 100, steps: 0 });
  });

  it("advances once when the accumulator crosses the budget", () => {
    assert.deepEqual(accumulateSteps(300, 150, 400), { acc: 50, steps: 1 });
  });

  it("can take multiple steps in one burst (fast-forward / lag)", () => {
    assert.deepEqual(accumulateSteps(0, 1250, 400), { acc: 50, steps: 3 });
  });

  it("ignores non-positive budgets", () => {
    assert.deepEqual(accumulateSteps(10, 10, 0), { acc: 0, steps: 0 });
  });
});
