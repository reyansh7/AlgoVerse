/** A parent forest leaves room between its lowest nodes and its list for a pointer's name. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutForest } from "./layout";

const POINTER_DROP = 32, HALF_TEXT = 7; // how far under a node a pointer's name is written

for (const [h, parents] of [
  [340, [0, 0, 1, 3]],
  [220, [0, 0, 1, 2, 3]],
  [560, [0, 0, 0, 1, 1, 2, 2]],
] as const) {
  test(`pointer room under ${parents.join(",")} in a ${h}px panel`, () => {
    const items = parents.map((p) => ({ t: "int" as const, v: p }));
    const state = { objects: new Map([[1, { oid: 1, type: "list", kind: "list", items, keys: [], fields: new Map() }]]) };
    const ctx = { state, ids: new Map(), hl: new Map(), panel: "p" };
    const marks = layoutForest(ctx as never, 1, { x: 0, y: 0, w: 600, h });
    const lowest = Math.max(...marks.filter((m) => m.kind === "circle").map((m) => m.y + m.h));
    const list = Math.min(...marks.filter((m) => m.id.endsWith("#row") && m.kind === "rect").map((m) => m.y));
    assert.ok(list - lowest >= POINTER_DROP + HALF_TEXT, `the list starts ${list - lowest}px under the nodes`);
    assert.ok(Math.max(...marks.map((m) => m.y + m.h)) <= h, "and stays inside the panel");
  });
}
