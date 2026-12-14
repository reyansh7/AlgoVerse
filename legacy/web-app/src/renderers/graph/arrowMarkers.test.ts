import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { directedArrowMarkerId } from "./arrowMarkers";

describe("directedArrowMarkerId", () => {
  it("returns distinct markers for active, visited, and idle edges", () => {
    assert.equal(
      directedArrowMarkerId(true, false),
      "url(#directed-arrow-active)"
    );
    assert.equal(
      directedArrowMarkerId(false, true),
      "url(#directed-arrow-visited)"
    );
    assert.equal(
      directedArrowMarkerId(false, false),
      "url(#directed-arrow-idle)"
    );
  });

  it("prefers active over settled", () => {
    assert.equal(
      directedArrowMarkerId(true, true),
      "url(#directed-arrow-active)"
    );
  });
});
