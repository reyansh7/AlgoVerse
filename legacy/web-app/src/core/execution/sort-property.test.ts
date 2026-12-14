import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runAlgorithm } from "@/core/execution/engine";

const SORT_IDS = [
  "bubble-sort",
  "insertion-sort",
  "selection-sort",
  "merge-sort",
  "quick-sort",
] as const;

function isSorted(arr: number[]): boolean {
  for (let i = 1; i < arr.length; i++) {
    if (arr[i]! < arr[i - 1]!) return false;
  }
  return true;
}

function multiset(arr: number[]): string {
  return [...arr].sort((a, b) => a - b).join(",");
}

describe("sorting adapters preserve the multiset and emit a sorted array", () => {
  const cases = [
    [],
    [1],
    [3, 1, 2],
    [5, 4, 3, 2, 1],
    [1, 1, 2, 2],
    [0, -1, 4, -1],
  ];

  for (const id of SORT_IDS) {
    for (const input of cases) {
      it(`${id} sorts ${JSON.stringify(input)}`, () => {
        const timeline = runAlgorithm(id, { array: [...input] });
        const last = timeline.states[timeline.states.length - 1];
        const out = (last?.structures.array ?? []) as number[];
        assert.equal(multiset(out), multiset(input));
        assert.ok(isSorted(out));
      });
    }
  }
});
