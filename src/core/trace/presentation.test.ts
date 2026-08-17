import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  presentationFromMetadata,
  resolvePrimaryStructure,
} from "./presentation";

describe("presentationFromMetadata", () => {
  it("reads primaryStructure and views", () => {
    const p = presentationFromMetadata({
      presentation: {
        primaryStructure: "heap",
        views: ["heap", "array", "output"],
        roles: { heap: "active", array: "storage", output: "destination" },
      },
    });
    assert.equal(p?.primaryStructure, "heap");
    assert.deepEqual(p?.views, ["heap", "array", "output"]);
    assert.equal(p?.roles?.output, "destination");
  });

  it("prefers presentation primary over array presence", () => {
    const primary = resolvePrimaryStructure(
      { array: [1, 2], heap: [1, 2] },
      { primaryStructure: "heap", views: ["heap", "array"] },
    );
    assert.equal(primary, "heap");
  });

  it("falls back to structure presence without presentation", () => {
    assert.equal(resolvePrimaryStructure({ graph: {} }, null), "graph");
    assert.equal(resolvePrimaryStructure({ array: [1] }, null), "array");
  });
});
