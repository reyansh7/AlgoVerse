import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffStates } from "./diff";
import { planAnimation, phaseDurationSec } from "./orchestrator";
import type { ExecutionState } from "../types/execution";

function state(
  partial: Partial<ExecutionState> & { step: number },
): ExecutionState {
  return {
    line: 0,
    algorithm: "demo",
    variables: {},
    structures: { array: [3, 1, 2] },
    highlights: { nodes: [], edges: [], indices: [] },
    operation: "init",
    description: "",
    ...partial,
  };
}

describe("planAnimation", () => {
  it("plans swap phases from array exchange", () => {
    const prev = state({
      step: 0,
      structures: { array: [3, 1, 2] },
      operation: "compare",
    });
    const curr = state({
      step: 1,
      structures: { array: [1, 3, 2] },
      operation: "swap",
      highlights: {
        nodes: [],
        edges: [],
        indices: [0, 1],
        indexKinds: { 0: "swapped", 1: "swapped" },
      },
    });
    const plan = planAnimation(diffStates(prev, curr));
    assert.deepEqual(plan.swap, [0, 1]);
    assert.ok(plan.phases.some((p) => p.id === "action"));
    assert.ok(plan.phases.some((p) => p.id === "anticipate"));
    assert.ok(phaseDurationSec(plan, "action", 1) > 0);
  });

  it("plans highlight-only phases for compare", () => {
    const prev = state({ step: 0, operation: "assign" });
    const curr = state({
      step: 1,
      operation: "compare",
      highlights: {
        nodes: [],
        edges: [],
        indices: [0, 1],
        indexKinds: { 0: "comparing", 1: "comparing" },
      },
    });
    const plan = planAnimation(diffStates(prev, curr));
    assert.equal(plan.highlightOnly, true);
    assert.ok(plan.phases.every((p) => p.id === "highlight" || p.id === "settle"));
  });

  it("returns empty plan for null diff", () => {
    const plan = planAnimation(null);
    assert.equal(plan.phases.length, 0);
    assert.equal(plan.swap, null);
  });

  it("plans swap from heap vector exchange without array", () => {
    const prev = state({
      step: 0,
      structures: { heap: [3, 1, 2] },
      operation: "compare",
    });
    const curr = state({
      step: 1,
      structures: { heap: [1, 3, 2] },
      operation: "swap",
      highlights: {
        nodes: [],
        edges: [],
        indices: [0, 1],
        indexKinds: { 0: "swapped", 1: "swapped" },
      },
    });
    const plan = planAnimation(diffStates(prev, curr));
    assert.deepEqual(plan.swap, [0, 1]);
    assert.ok(plan.phases.some((p) => p.id === "action"));
  });
});
