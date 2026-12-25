import { test } from "node:test";
import assert from "node:assert/strict";
import { pinGroups, stackOrder } from "./EngineStage";

const panel = (id: string, title: string) => ({ id, title });
const marks = [{ id: "chip:a", panel: "a" }, { id: "cell", panel: "b" }, { id: "chip:c", panel: "c" }, { id: "cell2", panel: "d" }];
const panels = [panel("a", "List · s"), panel("b", "Tree · tg"), panel("c", "List · res"), panel("d", "List · tmn")];

test("the stacked phone view shows the chosen structure, then the open ones, then the collapsed", () => {
  assert.deepEqual(stackOrder(panels, marks, null).map((p) => p.id), ["b", "d", "a", "c"]);
  assert.deepEqual(stackOrder(panels, marks, "c").map((p) => p.id), ["c", "b", "d", "a"]);
});

test("structures with one name share a button", () => {
  assert.deepEqual(pinGroups([panel("1", "List · res"), panel("2", "Call stack"), panel("3", "List · res")]), [
    { label: "List · res", ids: ["1", "3"] },
    { label: "Call stack", ids: ["2"] },
  ]);
});
