import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTrace, reduceTrace } from "@/core/trace";
import type { ExecutionEvent } from "@/core/events/types";
import { learnEventsToTrace } from "./learn-to-trace";
import { bubbleSortSolution } from "@/problems/bubble-sort/solutions/standard";

describe("learnEventsToTrace — array subset mapping", () => {
  it("seeds structures from the first setStructure and maps compare/swap", () => {
    const events: ExecutionEvent[] = [
      { type: "setStructure", structures: { array: [3, 1, 2] } },
      { type: "compare", indices: [0, 1], line: 3 },
      { type: "swap", i: 0, j: 1, line: 4 },
      { type: "updateVariable", name: "i", value: 0 },
      { type: "done", value: [1, 2, 3] },
    ];
    const doc = learnEventsToTrace(events, { algorithm: "test-sort" });
    // Must round-trip through the canonical validator without throwing.
    const parsed = parseTrace(JSON.stringify(doc));
    const frames = reduceTrace(parsed);
    assert.ok(frames.length > 0);
    const final = frames[frames.length - 1]!;
    // swap(0,1) on [3,1,2] → [1,3,2] (single swap — reducer applies it).
    assert.deepEqual(final.structures.array, [1, 3, 2]);
    // assign stays variables-only (invariant #2): i lands in variables.
    const lastWithI = [...frames].reverse().find((f) => "i" in f.variables);
    assert.equal(lastWithI?.variables.i, 0);
  });

  it("skips unmappable events without corrupting the document", () => {
    const events: ExecutionEvent[] = [
      { type: "setStructure", structures: { array: [5] } },
      { type: "describe", description: "a note" },
      { type: "setLine", line: 7 },
      { type: "done" },
    ];
    const doc = learnEventsToTrace(events, { algorithm: "tiny" });
    const frames = reduceTrace(parseTrace(JSON.stringify(doc)));
    assert.deepEqual(frames[frames.length - 1]?.structures.array, [5]);
  });
});

describe("learnEventsToTrace — curated bubble-sort proof (MIGRATION Phase 3 exit)", () => {
  it("produces a valid TraceDocument whose reduced end state equals the sorted input", () => {
    const input = { array: [5, 1, 4, 2, 8] };
    const events = bubbleSortSolution.execute(input);
    const doc = learnEventsToTrace(events, {
      algorithm: bubbleSortSolution.id,
      language: "learn",
    });

    // 1. Canonical validation.
    const parsed = parseTrace(JSON.stringify(doc));
    assert.equal(parsed.algorithm, bubbleSortSolution.id);

    // 2. Canonical reduction — the single semantic reducer.
    const frames = reduceTrace(parsed);
    assert.ok(frames.length > 1, "bubble sort must produce multiple frames");

    // 3. Final frame is the sorted array (animation-correctness invariant:
    //    seeking to the end lands exactly on the semantic end state).
    const finalArray = frames[frames.length - 1]!.structures.array;
    assert.deepEqual(finalArray, [1, 2, 4, 5, 8]);

    // 4. Swap events mutated the structure, not just variables.
    const swaps = events.filter((e) => e.type === "swap").length;
    assert.ok(swaps > 0, "fixture input must trigger at least one swap");
  });

  it("is deterministic — same events, same document bytes", () => {
    const run = () =>
      learnEventsToTrace(bubbleSortSolution.execute({ array: [2, 1] }), {
        algorithm: bubbleSortSolution.id,
      });
    assert.equal(JSON.stringify(run()), JSON.stringify(run()));
  });
});
