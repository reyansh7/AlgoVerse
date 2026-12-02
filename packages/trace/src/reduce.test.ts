/**
 * Per-event-type coverage for reduceTrace (all 13 Trace IR kinds).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reduceTrace, reduceTraceDetailed, type TraceDocument, type TraceEvent } from "./index";

function doc(
  initial: TraceDocument["metadata"]["initial"],
  events: Omit<TraceEvent, "timestamp">[],
): TraceDocument {
  return {
    version: "0.2",
    language: "typescript",
    algorithm: "reduce_unit",
    metadata: { initial },
    events: events.map((e, i) => ({ ...e, timestamp: i + 1 })) as TraceEvent[],
  };
}

function last(d: TraceDocument) {
  const frames = reduceTrace(d);
  return frames[frames.length - 1]!;
}

describe("reduceTrace event kinds", () => {
  it("assign writes variables only", () => {
    const f = last(
      doc({ array: [1, 2] }, [
        { type: "assign", data: { name: "i", value: 3 } },
      ]),
    );
    assert.equal(f.variables.i, 3);
    assert.deepEqual(f.structures.array, [1, 2]);
    assert.equal(f.operation, "assign");
  });

  it("write mutates dense vectors at an index", () => {
    const f = last(
      doc({ array: [1, 2, 3], heap: [1, 2, 3] }, [
        { type: "write", data: { i: 1, value: 9 } },
      ]),
    );
    assert.deepEqual(f.structures.array, [1, 9, 3]);
    assert.deepEqual(f.structures.heap, [1, 9, 3]);
    assert.equal(f.highlights.indexKinds?.[1], "write");
  });

  it("compare highlights both indices", () => {
    const f = last(
      doc({ array: [4, 1] }, [
        { type: "compare", data: { i: 0, j: 1, values: [4, 1] } },
      ]),
    );
    assert.deepEqual(f.highlights.indices, [0, 1]);
    assert.equal(f.highlights.indexKinds?.[0], "comparing");
  });

  it("swap exchanges two slots", () => {
    const f = last(
      doc({ array: [4, 1] }, [{ type: "swap", data: { i: 0, j: 1 } }]),
    );
    assert.deepEqual(f.structures.array, [1, 4]);
    assert.equal(f.highlights.indexKinds?.[0], "swapped");
  });

  it("call / return maintain the call stack", () => {
    const frames = reduceTrace(
      doc({ array: [1] }, [
        { type: "call", data: { frame: "outer" } },
        { type: "call", data: { frame: "inner" } },
        { type: "return", data: { frame: "inner", value: 2 } },
      ]),
    );
    assert.deepEqual(frames[1]!.callStack, ["outer", "inner"]);
    assert.deepEqual(frames[2]!.callStack, ["outer"]);
    assert.equal(frames[2]!.variables.result, 2);
  });

  it("line updates the program counter", () => {
    const f = last(doc({ array: [1] }, [{ type: "line", data: { line: 12 } }]));
    assert.equal(f.line, 12);
    assert.equal(f.operation, "line");
  });

  it("highlight sets index kinds, nodes, and sorted", () => {
    const f = last(
      doc({ array: [1, 2, 3] }, [
        {
          type: "highlight",
          data: {
            indices: [0, 2],
            kinds: { "0": "found", "2": "sorted" },
            sorted: [2],
            nodes: ["n1"],
            edges: ["e1"],
          },
        },
      ]),
    );
    assert.equal(f.highlights.indexKinds?.[0], "found");
    assert.deepEqual(f.highlights.sorted, [2]);
    assert.deepEqual(f.highlights.nodes, ["n1"]);
  });

  it("node create / delete mutates a tree", () => {
    const frames = reduceTrace(
      doc(
        { tree: { root: "a", nodes: [{ id: "a", value: 1 }] } },
        [
          {
            type: "node",
            data: { op: "create", id: "b", value: 2, parent: "a", structure: "tree" },
          },
          { type: "node", data: { op: "delete", id: "b", structure: "tree" } },
        ],
      ),
    );
    assert.equal(frames[0]!.structures.tree?.nodes.length, 2);
    assert.equal(frames[1]!.structures.tree?.nodes.length, 1);
  });

  it("edge create / delete mutates a graph", () => {
    const frames = reduceTrace(
      doc(
        {
          graph: {
            nodes: [{ id: "A" }, { id: "B" }],
            edges: [],
            directed: false,
          },
        },
        [
          {
            type: "edge",
            data: { op: "create", id: "e1", from: "A", to: "B", structure: "graph" },
          },
          {
            type: "edge",
            data: { op: "delete", id: "e1", from: "A", to: "B", structure: "graph" },
          },
        ],
      ),
    );
    assert.equal(frames[0]!.structures.graph?.edges.length, 1);
    assert.equal(frames[1]!.structures.graph?.edges.length, 0);
  });

  it("link records a named pointer", () => {
    const f = last(
      doc({ array: [1] }, [
        { type: "link", data: { name: "head", from: "n0", to: "n1" } },
      ]),
    );
    assert.deepEqual(f.links.head, { from: "n0", to: "n1" });
  });

  it("focus sets entity or index attention", () => {
    const f = last(
      doc({ array: [1, 2] }, [
        { type: "focus", data: { index: 1, structure: "array" } },
      ]),
    );
    assert.equal(f.focus?.index, 1);
    assert.equal(f.highlights.indexKinds?.[1], "focus");
  });

  it("struct replaces a named structure", () => {
    const f = last(
      doc({ queue: [] }, [
        { type: "struct", data: { name: "queue", value: ["A", "B"] } },
      ]),
    );
    assert.deepEqual(f.structures.queue, ["A", "B"]);
  });

  it("bootstraps initial.output", () => {
    const frames = reduceTrace(
      doc({ array: [1], output: [9] }, [
        { type: "assign", data: { name: "x", value: 1 } },
      ]),
    );
    assert.deepEqual(frames[0]!.structures.output, [9]);
  });

  it("collects runtime ExecutionStats during reduce", () => {
    const { stats } = reduceTraceDetailed(
      doc({ array: [2, 1] }, [
        { type: "call", data: { frame: "s" } },
        { type: "compare", data: { i: 0, j: 1 } },
        { type: "swap", data: { i: 0, j: 1 } },
        { type: "return", data: { frame: "s" } },
      ]),
    );
    assert.equal(stats.comparisons, 1);
    assert.equal(stats.swaps, 1);
    assert.equal(stats.calls, 1);
    assert.equal(stats.returns, 1);
    assert.equal(stats.maxDepth, 1);
  });
});
