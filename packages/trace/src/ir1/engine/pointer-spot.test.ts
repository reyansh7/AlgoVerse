/** The name of a variable pointing at a node goes where it covers neither a node nor other text. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pointerSpot } from "./layout";
import type { Mark } from "./marks";

const node = (id: number, x: number, y: number): Mark => ({ id: `n:${id}`, kind: "circle", panel: "tree", x, y, w: 30, h: 30, role: "idle" });
const panel = { x: 0, y: 0, w: 400, h: 300 };
const boxOf = (s: { x: number; y: number; anchor: string }, label: string) => {
  const w = label.length * 7.2, x0 = s.anchor === "start" ? s.x : s.anchor === "end" ? s.x - w : s.x - w / 2;
  return { x0, x1: x0 + w, y0: s.y - 6, y1: s.y + 6 };
};
const covers = (b: ReturnType<typeof boxOf>, m: Mark) => b.x0 < m.x + m.w && m.x < b.x1 && b.y0 < m.y + m.h && m.y < b.y1;

test("with room to the right, the name stands there", () => {
  assert.equal(pointerSpot(node(1, 100, 100), "node", panel, [node(1, 100, 100)]).anchor, "start");
});

test("a neighbour on the right sends the name elsewhere", () => {
  const marks = [node(1, 100, 100), node(2, 136, 100)];
  const spot = pointerSpot(marks[0], "◂ node", panel, marks);
  const box = boxOf(spot, "◂ node");
  assert.deepEqual(marks.filter((m) => covers(box, m)).map((m) => m.id), []);
});

test("the name stays inside the panel", () => {
  for (const [x, y] of [[0, 0], [370, 0], [0, 270], [370, 270], [185, 0]]) {
    const spot = pointerSpot(node(1, x, y), "current_node", panel, [node(1, x, y)]);
    const b = boxOf(spot, spot.label);
    assert.ok(b.x0 >= 0 && b.x1 <= 400 && b.y0 >= 0 && b.y1 <= 300, `${x},${y}: ${JSON.stringify(b)}`);
  }
});
