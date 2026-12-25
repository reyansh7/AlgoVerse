/** A frame's card shows values the reader passed or computed, not the modules and functions in scope. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutCallStack, type Ctx } from "./layout";
import type { State } from "../replay";

test("imported modules, functions and classes are not shown as a frame's values", () => {
  const locals = {
    sys: { t: "opaque", type: "module" },
    solve: { t: "opaque", type: "function" },
    Solution: { t: "opaque", type: "type" },
    n: { t: "int", v: 7 },
    handle: { t: "opaque", type: "socket" },
  };
  const state = { objects: new Map(), frames: [{ fr: 1, name: "<module>", locals }] } as unknown as State;
  const ctx: Ctx = { state, ids: new Map(), hl: new Map(), panel: "callstack" };
  const [card] = layoutCallStack(ctx, { x: 0, y: 0, w: 600, h: 200 });
  assert.match(card.sub ?? "", /^n=7/);
  assert.doesNotMatch(card.sub ?? "", /module|function|sys|solve|Solution/);
  // Any other value the tracer could not open is still a value of the frame.
  assert.match(card.sub ?? "", /handle=/);
});
