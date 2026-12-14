import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  indexTreeFromVector,
  layoutIndexTree,
  leftChildIndex,
  parentIndex,
  rightChildIndex,
} from "./indexLayout";

describe("indexTreeFromVector", () => {
  it("derives parent/child links from dense indices", () => {
    const nodes = indexTreeFromVector([3, 7, 19, 42, 11]);
    assert.equal(parentIndex(0), null);
    assert.equal(parentIndex(1), 0);
    assert.equal(parentIndex(2), 0);
    assert.equal(leftChildIndex(0, 5), 1);
    assert.equal(rightChildIndex(0, 5), 2);
    assert.equal(nodes[3].parentIndex, 1);
    assert.equal(nodes[1].leftIndex, 3);
    assert.equal(nodes[1].rightIndex, 4);
  });

  it("layouts every index with a position", () => {
    const { nodes, positions } = layoutIndexTree([1, 2, 3, 4]);
    assert.equal(nodes.length, 4);
    assert.equal(positions.size, 4);
    assert.ok(positions.get(0)!.cy < positions.get(1)!.cy);
  });
});
