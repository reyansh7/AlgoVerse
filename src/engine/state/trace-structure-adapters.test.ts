import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adaptTraceGraph,
  adaptTraceList,
  adaptTraceTree,
} from "./trace-structure-adapters.ts";
import { frameToExecutionState } from "./frame-to-execution.ts";
import type { Frame } from "@/core/trace";

describe("adaptTraceTree", () => {
  it("nests flat Trace tree nodes by left/right ids", () => {
    const root = adaptTraceTree({
      root: "a",
      nodes: [
        { id: "a", value: 2, left: "b", right: "c" },
        { id: "b", value: 1, left: null, right: null },
        { id: "c", value: 3, left: null, right: null },
      ],
    });
    assert.ok(root);
    assert.equal(root!.id, "a");
    assert.equal(root!.value, 2);
    assert.equal(root!.left?.value, 1);
    assert.equal(root!.right?.value, 3);
  });

  it("passes nested Learn trees through", () => {
    const nested = {
      id: "r",
      value: 5,
      left: { id: "l", value: 1 },
      right: null,
    };
    const out = adaptTraceTree(nested);
    assert.equal(out?.id, "r");
    assert.equal(out?.left?.value, 1);
  });
});

describe("adaptTraceGraph", () => {
  it("maps value → label and edge label → weight", () => {
    const g = adaptTraceGraph({
      directed: true,
      nodes: [
        { id: "A", value: "A", x: 0, y: 0 },
        { id: "B", value: "B", x: 1, y: 0 },
      ],
      edges: [{ id: "e1", from: "A", to: "B", label: "4" }],
    });
    assert.ok(g);
    assert.equal(g!.nodes[0]!.label, "A");
    assert.equal(g!.edges[0]!.weight, 4);
    assert.equal(g!.edges[0]!.directed, true);
  });
});

describe("adaptTraceList", () => {
  it("preserves head and next refs", () => {
    const list = adaptTraceList({
      head: "n1",
      nodes: [
        { id: "n1", value: 1, next: "n2" },
        { id: "n2", value: 2, next: null },
      ],
    });
    assert.equal(list?.head, "n1");
    assert.equal(list?.nodes[0]?.next, "n2");
  });
});

describe("frameToExecutionState adapters", () => {
  it("exposes nested tree + links from a Trace frame", () => {
    const frame = {
      step: 0,
      line: 1,
      algorithm: "bst",
      variables: {},
      structures: {
        tree: {
          root: "a",
          nodes: [{ id: "a", value: 9, left: null, right: null }],
        },
      },
      highlights: { nodes: ["a"], edges: [], indices: [] },
      links: { head: { from: null, to: "a" } },
      operation: "node",
      description: "create root",
      callStack: [],
    } as Frame;

    const state = frameToExecutionState(frame);
    assert.ok(state);
    assert.equal(state!.structures.tree?.value, 9);
    assert.equal(state!.links?.head?.to, "a");
  });
});
