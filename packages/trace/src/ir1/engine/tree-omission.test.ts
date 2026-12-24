/**
 * A tree too large for its panel may show part of itself, but the part must be the top when nothing
 * is being worked on, every node left out must be counted on screen, and a second tree the program
 * still holds (through a list) is not dropped as if it were gone.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutTree, type Ctx } from "./layout";
import type { State, ObjState } from "../replay";

const obj = (oid: number, val: number, left?: number, right?: number): ObjState => ({
  oid,
  type: { name: "Node" },
  kind: "object",
  items: [],
  entries: [
    [{ t: "str", v: "val" }, { t: "int", v: val }],
    [{ t: "str", v: "left" }, left === undefined ? { t: "none" } : { t: "ref", oid: left }],
    [{ t: "str", v: "right" }, right === undefined ? { t: "none" } : { t: "ref", oid: right }],
  ],
}) as unknown as ObjState;

/** A complete tree of 25 nodes (ids 1..25) and a three-node tree (101..103) held by a list. */
function state(): State {
  const objects = new Map<number, ObjState>();
  for (let i = 1; i <= 25; i++) objects.set(i, obj(i, i, 2 * i <= 25 ? 2 * i : undefined, 2 * i + 1 <= 25 ? 2 * i + 1 : undefined));
  objects.set(101, obj(101, 900, 102, 103));
  objects.set(102, obj(102, 901));
  objects.set(103, obj(103, 902));
  objects.set(200, { oid: 200, type: { name: "list" }, kind: "list", items: [{ t: "ref", oid: 101 }], entries: [] } as unknown as ObjState);
  const frames = [{ locals: { root: { t: "ref", oid: 1 }, spares: { t: "ref", oid: 200 } } }];
  return { objects, frames } as unknown as State;
}

const all = [...Array.from({ length: 25 }, (_, i) => i + 1), 101, 102, 103];
const ctx = (hl = new Map()): Ctx => ({ state: state(), ids: new Map(), hl, panel: "tree" });
const drawn = (marks: ReturnType<typeof layoutTree>) => new Set(marks.filter((m) => m.kind === "circle").map((m) => Number(m.id.slice(2))));
const counted = (marks: ReturnType<typeof layoutTree>) => marks.filter((m) => m.kind === "text" && /^(view|more):/.test(m.id)).map((m) => m.label!).join(" ");

for (const box of [{ x: 0, y: 0, w: 740, h: 340 }, { x: 0, y: 0, w: 741, h: 200 }, { x: 0, y: 0, w: 300, h: 340 }, { x: 0, y: 0, w: 220, h: 150 }]) {
  test(`in a ${box.w}x${box.h} panel the root stays in view and every node left out is counted`, () => {
    const marks = layoutTree(ctx(), all, box, ["left", "right"]);
    const shown = drawn(marks);
    assert.ok(shown.has(1), `the root is drawn; shown ${[...shown].join(",")}`);
    const missing = all.length - shown.size;
    if (!missing) return;
    const view = counted(marks).match(/(\d+) of (\d+) nodes/);
    const detached = counted(marks).match(/(\d+) detached/);
    const numbers = (view ? Number(view[2]) - Number(view[1]) : 0) + (detached ? Number(detached[1]) : 0);
    assert.equal(numbers, missing, `"${counted(marks)}" must account for ${missing} missing nodes`);
  });
}

test("a tree held only through a list is drawn, not reported detached", () => {
  const marks = layoutTree(ctx(), all, { x: 0, y: 0, w: 1000, h: 420 }, ["left", "right"]);
  assert.equal(drawn(marks).size, all.length, counted(marks));
});

test("the notes saying what was left out are written inside the panel", () => {
  const box = { x: 0, y: 0, w: 300, h: 200 };
  const notes = layoutTree(ctx(), all, box, ["left", "right"]).filter((m) => m.kind === "text" && /^(view|more):/.test(m.id));
  assert.ok(notes.length, "something is left out of this panel");
  for (const m of notes) assert.ok(m.y + (m.fs ?? 12) / 2 <= box.y + box.h, `${m.label} at ${m.y}`);
});
