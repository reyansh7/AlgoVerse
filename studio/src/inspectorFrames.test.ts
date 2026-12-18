import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesForInspector, inspectorLookback } from "./inspectorFrames";

const mod = { implicit: true, name: "<module>" };
const fn = { implicit: false, name: "solve" };

describe("inspectorLookback", () => {
  const run = ["frame.enter", "line", "var.set", "frame.exit", "lane.end", "x-io", "session.end"].map((k) => ({ k }));
  const at = (seq: number) => run[seq - 1];

  it("looks just before the last frame exit when no frame is left", () => {
    assert.equal(inspectorLookback(at, 7, false), 3);
  });

  it("looks one event back while a frame is still there", () => {
    assert.equal(inspectorLookback(at, 3, true), 2);
  });

  it("looks one event back when nothing has returned", () => {
    assert.equal(inspectorLookback(at, 1, false), 0);
  });
});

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
