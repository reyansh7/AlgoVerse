/**
 * A list is drawn as a tree only when the run itself shows the tree: parent slots computed from the same
 * two other slots every time, one parent per child, and children worked out before their parents. Neither
 * a name nor index arithmetic alone is evidence.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { layoutIndexTree } from "./engine/layout";
import { emptyState } from "./replay";
import { recognize } from "./recognize";

function load(name: string): IrStream {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
  return stream;
}
const trees = (name: string) => recognize(load(name)).indexTrees ?? [];
const links = (t: ReturnType<typeof trees>[number]) => Object.fromEntries([...t.children].sort((a, b) => a[0] - b[0]));
const ranges = (t: ReturnType<typeof trees>[number]) => Object.fromEntries([...t.ranges].sort((a, b) => a[0] - b[0]));

test("a recursive build with a statement over several lines gives the tree and each node's range", () => {
  const [tree, ...rest] = trees("itree-recursive");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), { 1: [2, 3], 2: [4, 5], 3: [6, 7], 4: [8, 9], 6: [12, 13] });
  assert.deepEqual(ranges(tree), {
    1: [0, 5], 2: [0, 2], 3: [3, 5], 4: [0, 1], 5: [2, 2], 6: [3, 4], 7: [5, 5], 8: [0, 0], 9: [1, 1], 12: [3, 3], 13: [4, 4],
  });
});

test("a bottom-up loop gives the tree, and no ranges it never stated", () => {
  const [tree, ...rest] = trees("itree-bottom-up");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), { 1: [2, 3], 2: [4, 5], 3: [6, 7], 4: [8, 9], 5: [10, 11] });
  assert.equal(tree.ranges.size, 0);
});

test("children at 2k+1 and 2k+2 are read from the run like any other pair", () => {
  const [tree, ...rest] = trees("itree-zero-based");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), { 0: [1, 2], 1: [3, 4], 2: [5, 6] });
});

test("lists whose arithmetic only looks like a tree stay lists", () => {
  // Fibonacci, an in-place ascending compaction, a halves-into-another-list copy, a bit count on i // 2,
  // coin change, a heap, and a slot computed from two different pairs.
  assert.deepEqual(trees("itree-lookalikes"), []);
});

test("the drawing shows a link only from the step that computed it", () => {
  const stream = load("itree-bottom-up");
  const engine = engineOf(analyse(stream))!;
  const linksAt = (i: number) => engine.sceneAt(i).marks.filter((m) => m.kind === "edge" && m.id.startsWith("it:")).length;
  assert.equal(linksAt(0), 0, "no link before anything was combined");
  assert.equal(linksAt(engine.steps.length - 1), 10);
  const last = engine.sceneAt(engine.steps.length - 1);
  const panel = last.panels.find((p) => p.title.startsWith("Tree in a list"));
  assert.ok(panel, JSON.stringify(last.panels.map((p) => p.title)));
  const nodes = last.marks.filter((m) => m.panel === panel.id && m.kind === "circle");
  assert.equal(nodes.length, 11, "slots 1 to 11 are in the tree; slot 0 is not");
  // The root holds what the program printed: 5 + 2 + 7 + 9 + 6 + 3.
  assert.ok(nodes.some((m) => m.label === "32"), JSON.stringify(nodes.map((m) => m.label)));
});

test("slots the run never changed, past the tree, are counted instead of drawn", () => {
  const engine = engineOf(analyse(load("itree-recursive")))!;
  const last = engine.sceneAt(engine.steps.length - 1);
  const panel = last.panels.find((p) => p.title.startsWith("Tree in a list"))!;
  const cells = last.marks.filter((m) => m.panel === panel.id && m.id.endsWith("#row"));
  // The list has 24 slots; the tree ends at slot 13.
  assert.equal(cells.length, 14);
  assert.ok(last.marks.some((m) => m.label === "+10 more slots, never changed"), JSON.stringify(last.marks.filter((m) => m.panel === panel.id && m.kind === "text").map((m) => m.label)));
});

test("a function building a list kept at module level", () => {
  const [tree, ...rest] = trees("itree-global");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), { 1: [2, 3], 2: [4, 5], 3: [6, 7] });
  assert.deepEqual(ranges(tree)[2], [0, 1]);
});

// Six values: node 1 spans 0–5, its children 0–2 and 3–5, down to the single values.
const SIX = { 1: [2, 3], 2: [4, 5], 3: [6, 7], 4: [8, 9], 6: [12, 13] };

test("C++: a member of the object, shifted indexes, and values that do not change", () => {
  const [tree, ...rest] = trees("itree-cpp");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), SIX);
  assert.deepEqual(ranges(tree)[1], [0, 5]);
});

test("Java: a static array and a statement over two lines", () => {
  const [tree, ...rest] = trees("itree-java");
  assert.equal(rest.length, 0);
  assert.deepEqual(links(tree), SIX);
  assert.deepEqual(ranges(tree)[3], [3, 5]);
});

test("a slot written and then set back to zero is not counted as never changed", () => {
  const engine = engineOf(analyse(load("itree-cleared")))!;
  const last = engine.sceneAt(engine.steps.length - 1);
  const panel = last.panels.find((p) => p.title.startsWith("Tree in a list"))!;
  // 24 slots, tree up to slot 7, slot 15 written twice: the 8 slots after it never changed.
  assert.equal(last.marks.filter((m) => m.panel === panel.id && m.id.endsWith("#row")).length, 16);
  assert.ok(last.marks.some((m) => m.label === "+8 more slots, never changed"), JSON.stringify(last.marks.filter((m) => m.panel === panel.id && m.kind === "text").map((m) => m.label)));
});

test("the note about unchanged slots is not written over the list, however short the panel", () => {
  const state = emptyState();
  state.objects.set(9, { oid: 9, type: { name: "list", kind: "list" }, kind: "list", items: new Array(32).fill({ t: "int", v: 0 }), entries: [] } as never);
  const children = new Map<number, [number, number]>([[1, [2, 3]], [2, [4, 5]], [3, [6, 7]], [4, [8, 9]]]);
  const tree = { oid: 9, children, since: new Map([...children].map(([k]) => [k, 0])), ranges: new Map(), halfOpen: false };
  for (let h = 160; h <= 420; h += 20) {
    const marks = layoutIndexTree({ state, ids: new Map(), hl: new Map(), panel: "p" }, 9, { x: 0, y: 0, w: 520, h }, tree, 99);
    const note = marks.find((m) => m.id.startsWith("unused:"))!;
    const row = marks.filter((m) => m.id.startsWith("ix:"));
    assert.ok(note && row.length, `height ${h}: both are drawn`);
    for (const ix of row) assert.ok(note.y - ix.y >= 12, `height ${h}: the note at ${note.y} is on the index at ${ix.y}`);
    assert.ok(note.y <= h, `height ${h}: the note is inside the panel`);
    const lowest = Math.max(...marks.filter((m) => m.kind === "circle").map((m) => m.y + m.h));
    const top = Math.min(...marks.filter((m) => m.id.endsWith("#row")).map((m) => m.y));
    if (h >= 220) assert.ok(lowest <= top, `height ${h}: the tree reaches ${lowest}, the list starts at ${top}`);
  }
});
