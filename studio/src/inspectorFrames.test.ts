import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesForInspector } from "./inspectorFrames";

const mod = { implicit: true, name: "<module>" };
const fn = { implicit: false, name: "solve" };

describe("framesForInspector", () => {
  it("keeps an implicit module while it is still running", () => {
    const r = framesForInspector([mod], []);
    assert.equal(r.returned, false);
    assert.deepEqual(r.frames, [mod]);
  });

  it("restores the module locals after the script returns", () => {
    const r = framesForInspector([], [mod]);
    assert.equal(r.returned, true);
    assert.deepEqual(r.frames, [mod]);
  });

  it("restores a returned function when only an implicit frame remains", () => {
    const r = framesForInspector([mod], [mod, fn]);
    assert.equal(r.returned, true);
    assert.deepEqual(r.frames, [mod, fn]);
  });

  it("does not replace a live user frame", () => {
    const r = framesForInspector([mod, fn], [mod]);
    assert.equal(r.returned, false);
    assert.deepEqual(r.frames, [mod, fn]);
  });
});
