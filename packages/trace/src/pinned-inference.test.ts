/**
 * PINNED BEHAVIOR — scheduled for removal in Trace IR v0.3.
 *
 * `applyTraceEvent` is algorithm-agnostic (it never branches on an algorithm
 * name), but it is not assumption-free. The cases below are places where the
 * reducer *infers* producer intent rather than replaying a stated fact. They
 * are real, load-bearing behavior today — the web player, the embedded player,
 * and every fixture depend on them — so they are pinned here deliberately.
 *
 * Each one names the explicit mechanism that should replace it. Deleting a
 * pin without shipping its replacement is a regression; shipping the
 * replacement means updating the pin and the corpus in the same change.
 *
 * See docs/ARCHITECTURE_AUDIT.md §5 ("Semantic inference leaking into the
 * reducer") and §12 P8.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reduceTrace, type TraceDocument, type TraceEvent } from "./index";

function doc(
  initial: TraceDocument["metadata"]["initial"],
  events: Omit<TraceEvent, "timestamp">[],
): TraceDocument {
  return {
    version: "0.2",
    language: "typescript",
    algorithm: "pinned_inference",
    metadata: { initial },
    events: events.map((e, i) => ({ ...e, timestamp: i + 1 })) as TraceEvent[],
  };
}

function last(d: TraceDocument) {
  const frames = reduceTrace(d);
  return frames[frames.length - 1]!;
}

describe("PINNED: reducer infers dual-vector views", () => {
  /**
   * Replacement: the producer declares which structures are views of the same
   * storage (`metadata.presentation.views` or an explicit alias declaration),
   * and the reducer mutates exactly what it is told to.
   */
  it("swap mutates BOTH array and heap when both are present", () => {
    const f = last(
      doc({ array: [5, 1, 3], heap: [5, 1, 3] }, [
        { type: "swap", data: { i: 0, j: 1 } },
      ]),
    );
    assert.deepEqual(f.structures.array, [1, 5, 3]);
    assert.deepEqual(
      f.structures.heap,
      [1, 5, 3],
      "heap is mutated by inference, not because the event named it",
    );
  });

  it("write mutates BOTH array and heap when both are present", () => {
    const f = last(
      doc({ array: [1, 2, 3], heap: [1, 2, 3] }, [
        { type: "write", data: { i: 2, value: 9 } },
      ]),
    );
    assert.deepEqual(f.structures.array, [1, 2, 9]);
    assert.deepEqual(f.structures.heap, [1, 2, 9]);
  });

  it("the dual-vector sync is length-gated, not identity-aware", () => {
    // A shorter heap is silently left alone. Nothing declared these related;
    // the reducer simply checks bounds.
    const f = last(
      doc({ array: [1, 2, 3], heap: [1] }, [
        { type: "write", data: { i: 2, value: 9 } },
      ]),
    );
    assert.deepEqual(f.structures.array, [1, 2, 9]);
    assert.deepEqual(f.structures.heap, [1]);
  });
});

describe("PINNED: reducer infers meaning from return values", () => {
  /**
   * Replacement: an explicit `struct` / structure event naming `output`, or a
   * declared output region. A return value is a value, not a destination.
   */
  it("an array-valued return populates structures.output", () => {
    const f = last(
      doc({ array: [1] }, [
        { type: "call", data: { frame: "f" } },
        { type: "return", data: { frame: "f", value: [7, 8] } },
      ]),
    );
    assert.deepEqual(f.structures.output, [7, 8]);
  });

  it("a scalar return does not populate output", () => {
    const f = last(
      doc({ array: [1] }, [
        { type: "call", data: { frame: "f" } },
        { type: "return", data: { frame: "f", value: 7 } },
      ]),
    );
    assert.equal(f.structures.output, undefined);
  });

  /** Replacement: a first-class return-value channel on Frame. */
  it("a return value is bound to the variable name `result`", () => {
    const f = last(
      doc({ array: [1] }, [
        { type: "call", data: { frame: "f" } },
        { type: "return", data: { frame: "f", value: 42 } },
      ]),
    );
    assert.equal(
      f.variables.result,
      42,
      "`result` is a reducer-invented variable name, not one the program used",
    );
  });
});

describe("PINNED: dunder channels smuggled through variables", () => {
  /**
   * Replacement: first-class Frame fields. `Frame.callStack` already exists;
   * `__callStack` duplicates it into the user-visible variables map, and
   * `__compare` has no Frame equivalent at all.
   */
  it("compare writes variables.__compare", () => {
    const f = last(
      doc({ array: [4, 1] }, [
        { type: "compare", data: { i: 0, j: 1, values: [4, 1] } },
      ]),
    );
    assert.deepEqual(f.variables.__compare, { i: 0, j: 1, values: [4, 1] });
  });

  it("call/return duplicate the call stack into variables.__callStack", () => {
    const f = last(
      doc({ array: [1] }, [{ type: "call", data: { frame: "outer" } }]),
    );
    assert.deepEqual(f.callStack, ["outer"]);
    assert.deepEqual(f.variables.__callStack, ["outer"]);
  });
});

describe("PINNED: undocumented sentinel values", () => {
  /**
   * Replacement: a distinct event (`inspect` / `index_read`) for observing one
   * slot. `j = -1` is a magic number that the TRACE_SPEC does not define and
   * the validator does not enforce.
   */
  it("compare with j === -1 means scalar compare, highlighting only i", () => {
    const f = last(
      doc({ array: [4, 1, 7] }, [
        { type: "compare", data: { i: 2, j: -1, values: [7, 5] } },
      ]),
    );
    const kinds = f.highlights.indexKinds ?? {};
    assert.deepEqual(f.highlights.indices, [2]);
    assert.equal(kinds[2], "comparing");
    assert.equal(kinds[-1], undefined, "-1 must never be treated as a real index");
  });
});
