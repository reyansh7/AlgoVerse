/**
 * The stage packer is generic: it never assumes a graph, a heap, and an array.
 * Motion between two scenes is checked at the ends and in the middle.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { packStage, type StageSlot } from "./layout";
import { interpolate, type Mark, type Scene } from "./marks";

const W = 1000, H = 560;

function overlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
}

function assertPacked(boxes: Map<string, { x: number; y: number; w: number; h: number }>) {
  const list = [...boxes.entries()];
  for (const [, b] of list) {
    assert.ok(b.w >= 36 && b.h >= 24, `box too small ${b.w}x${b.h}`);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= W + 1 && b.y + b.h <= H + 1, `box outside the stage`);
  }
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    assert.ok(!overlap(list[i][1], list[j][1]), `${list[i][0]} overlaps ${list[j][0]}`);
  }
}

test("three trees, two matrices and five arrays do not need a graph", () => {
  const slots: StageSlot[] = [
    { id: "tree:a", kind: "tree", extent: 40, heat: 12 },
    { id: "tree:b", kind: "tree", extent: 18, heat: 4 },
    { id: "tree:c", kind: "tree", extent: 9, heat: 2 },
    { id: "trie", kind: "tree", extent: 30, heat: 8 },
    { id: "matrix:a", kind: "matrix", extent: 80, heat: 6 },
    { id: "matrix:b", kind: "matrix", extent: 16, heat: 1 },
    { id: "array:0", kind: "array", extent: 50, heat: 20 },
    { id: "array:1", kind: "array", extent: 12, heat: 2 },
    { id: "array:2", kind: "array", extent: 8, heat: 1 },
    { id: "array:3", kind: "array", extent: 8, heat: 1 },
    { id: "array:4", kind: "array", extent: 4, heat: 1 },
    { id: "callstack", kind: "callstack", extent: 1, heat: 6 },
  ];
  const boxes = packStage(slots, [], W, H);
  assertPacked(boxes);
  assert.equal(boxes.has("graph"), false);
  const drawnCanvas = ["tree:a", "trie", "matrix:a"].filter((id) => boxes.has(id));
  assert.equal(drawnCanvas.length, 3, `expected the three largest 2D structures, got ${[...boxes.keys()].join(",")}`);
  assert.ok((boxes.get("array:0")?.h ?? 0) > 40, "the busiest array takes a band");
  assert.ok((boxes.get("array:1")?.h ?? 0) > 40, "the next one shares the band row");
  assert.ok(boxes.has("array:2") && (boxes.get("array:2")?.h ?? 99) < 40, "a quieter array is a compact row, not a third band");
  assert.ok(boxes.has("callstack"));
  const wide = boxes.get("matrix:a")!;
  const narrow = boxes.get("tree:b");
  assert.ok(narrow && narrow.h < 40, "the smaller tree loses the third 2D slot and stays as a compact row");
  assert.ok(wide.w > boxes.get("tree:a")!.w * 0.5);
  assert.ok(wide.w > boxes.get("trie")!.w);
});

test("a pin keeps a small structure on stage and puts it first in its class", () => {
  const slots: StageSlot[] = [
    { id: "tree:big", kind: "tree", extent: 40, heat: 4 },
    { id: "tree:mid", kind: "tree", extent: 20, heat: 2 },
    { id: "tree:small", kind: "tree", extent: 3, heat: 1 },
    { id: "array:long", kind: "array", extent: 80, heat: 10 },
    { id: "array:pinned", kind: "array", extent: 4, heat: 0 },
  ];
  const boxes = packStage(slots, ["array:pinned", "tree:small"], W, H);
  assertPacked(boxes);
  assert.ok(boxes.has("array:pinned"));
  assert.ok((boxes.get("array:long")?.h ?? 0) > 40, "the busier array shares the band row with the pin");
  assert.ok(boxes.get("array:pinned")!.x < boxes.get("array:long")!.x, "the pin comes first");
  assert.ok(boxes.has("tree:small"));
  assert.ok(boxes.get("tree:small")!.x < boxes.get("tree:big")!.x);
});

test("arrays alone give the busiest one the tall region", () => {
  const slots: StageSlot[] = [0, 1, 2, 3, 4].map((i) => ({ id: `array:${i}`, kind: "array" as const, extent: i === 2 ? 40 : 6, heat: i === 2 ? 15 : 1 }));
  const boxes = packStage(slots, [], W, H);
  assertPacked(boxes);
  const hero = boxes.get("array:2")!;
  const other = [...boxes.values()].find((b) => b !== hero)!;
  assert.ok(hero.h > other.h);
  assert.ok(hero.w > other.w);
});

test("a comparison grows its operands only between the two recorded scenes", () => {
  const cell = (role: Mark["role"]): Mark => ({ id: "c", kind: "rect", panel: "p", x: 10, y: 20, w: 40, h: 40, label: "3", role, fs: 14 });
  const scene = (role: Mark["role"], primitive: Scene["primitive"], step: number): Scene => ({ step, primitive, width: 200, height: 120, panels: [], marks: [cell(role)] });
  const a = scene("idle", "none", 0);
  const b = scene("compare", "compare", 1);
  assert.equal(interpolate(a, b, 0).marks[0].w, 40);
  assert.equal(interpolate(a, b, 1).marks[0].w, 40);
  assert.ok(interpolate(a, b, 0.5).marks[0].w > 40);
});

test("an edge that becomes current draws outward and is complete at the end", () => {
  const edge = (role: Mark["role"]): Mark => ({ id: "e", kind: "edge", panel: "g", x: 0, y: 0, x2: 100, y2: 0, w: 0, h: 0, role });
  const scene = (role: Mark["role"], step: number): Scene => ({ step, primitive: "visit", width: 200, height: 80, panels: [], marks: [edge(role)] });
  const mid = interpolate(scene("muted", 0), scene("current", 1), 0.5);
  assert.ok((mid.marks[0].x2 ?? 0) < 100 && (mid.marks[0].x2 ?? 0) > 40);
  assert.equal(interpolate(scene("muted", 0), scene("current", 1), 1).marks[0].x2, 100);
});

test("stacked panels leave room for the lower panel's title", () => {
  const slot = (id: string, kind: StageSlot["kind"]) => ({ id, kind }) as StageSlot;
  const boxes = [...packStage([slot("t", "tree"), slot("g", "graph"), slot("a", "array"), slot("c", "callstack"), slot("m", "map"), slot("s", "set")], [], 900, 560).values()];
  for (const upper of boxes) for (const lower of boxes) {
    const overlapsAcross = upper.x < lower.x + lower.w && lower.x < upper.x + upper.w;
    if (upper !== lower && overlapsAcross && upper.y < lower.y) assert.ok(lower.y - (upper.y + upper.h) >= 24, `${JSON.stringify(upper)} / ${JSON.stringify(lower)}`);
  }
});

test("a long list that is only read does not take the stage from a shorter one that is written", () => {
  const slots: StageSlot[] = [
    { id: "array:input", kind: "array", extent: 40, heat: 30, writes: 0 },
    { id: "array:state", kind: "array", extent: 28, heat: 30, writes: 14 },
    { id: "array:state2", kind: "array", extent: 24, heat: 20, writes: 9 },
    { id: "tree:t", kind: "tree", extent: 10, heat: 4, writes: 2 },
  ];
  const boxes = packStage(slots, [], W, H);
  assert.ok((boxes.get("array:state")?.h ?? 0) > 40 && (boxes.get("array:state2")?.h ?? 0) > 40, "the written arrays are drawn in full");
  assert.ok((boxes.get("array:input")?.h ?? 99) <= 40, "the input list is a chip");
});

// A table's columns, at the cell size its rows allow, are all the width it can use.
test("a narrow table leaves the width it cannot use to the structure beside it", () => {
  const forest = { id: "forest", kind: "heap" as const, extent: 6, heat: 3, writes: 5 };
  const table = { id: "table", kind: "matrix" as const, extent: 36, heat: 0, writes: 0, grid: [12, 3] as [number, number] };
  const boxes = packStage([table, forest], [], 900, 560);
  assert.ok(boxes.get("table")!.w <= 300, `three columns took ${boxes.get("table")!.w}px`);
  assert.ok(boxes.get("forest")!.w >= 500, `the forest was left ${boxes.get("forest")!.w}px`);
  assert.equal(packStage([table], [], 900, 560).get("table")!.w, 900 - 32, "alone, it keeps the stage");
});
