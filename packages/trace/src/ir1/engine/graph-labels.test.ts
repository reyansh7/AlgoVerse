/**
 * A weight label is text, so its anchor being inside the panel is not enough: the whole label must be.
 * And a vertex with no edge must not stretch a drawing into one long row beside the connected part.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutGraph, layoutGraphLayers, type Ctx, type GraphLayout } from "./layout";

const ctx = { panel: "graph", hl: new Map() } as unknown as Ctx;
const box = { x: 100, y: 60, w: 360, h: 220 };

function graph(keys: string[], edges: [string, string, string?][], directed = true): GraphLayout {
  return { keys, labels: new Map(keys.map((k) => [k, k])), pos: layoutGraphLayers(keys, edges), edges, directed };
}

/** The same estimate the layout uses for a label's width. */
const extent = (label: string, fs: number) => label.length * fs * 0.6;

test("every weight label lies wholly inside its panel", () => {
  const keys = Array.from({ length: 9 }, (_, i) => String(i + 1));
  const edges: [string, string, string?][] = [];
  // Parallel edges make the longest labels, and they start on the outermost vertices.
  for (const to of ["2", "3", "4"]) { edges.push(["1", to, "17"], ["1", to, "17"]); }
  for (const to of ["5", "6", "7", "8", "9"]) edges.push(["2", to, "1000000000"], ["3", to, "0"]);
  const marks = layoutGraph(ctx, 1, graph(keys, edges), new Map(), box);
  const labels = marks.filter((m) => m.id.startsWith("gw:"));
  assert.ok(labels.length >= 8, "the weights are drawn");
  for (const m of labels) {
    const half = extent(m.label!, m.fs!) / 2;
    assert.ok(m.x - half >= box.x && m.x + half <= box.x + box.w, `${m.label} at x=${m.x.toFixed(0)} leaves the panel sideways`);
    assert.ok(m.y - m.fs! >= box.y && m.y <= box.y + box.h, `${m.label} at y=${m.y.toFixed(0)} leaves the panel`);
  }
});

test("vertices without an edge are packed in rows of their own, not strung out as layers", () => {
  const keys = Array.from({ length: 24 }, (_, i) => String(i));
  const edges: [string, string, string?][] = [["1", "2"], ["1", "3"], ["2", "4"], ["3", "5"]];
  const pos = layoutGraphLayers(keys, edges);
  const connected = ["1", "2", "3", "4", "5"];
  const alone = keys.filter((k) => !connected.includes(k));
  const rows = new Set([...pos.values()].map((p) => p.y.toFixed(3))).size;
  assert.ok(rows <= 7, `${rows} rows for a graph three layers deep and 19 spare vertices`);
  const lowestConnected = Math.max(...connected.map((k) => pos.get(k)!.y));
  for (const k of alone) assert.ok(pos.get(k)!.y > lowestConnected, `spare vertex ${k} sits among the linked ones`);
  assert.equal(new Set([...pos.values()].map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size, keys.length, "no two vertices share a place");
});

test("a weight label is not put where another edge's line runs through it, and is painted over the lines", () => {
  // Two edges crossing at their middles: the usual place of each label is on the other's line.
  const g: GraphLayout = {
    keys: ["a", "b", "c", "d"], labels: new Map(["a", "b", "c", "d"].map((k) => [k, k])),
    pos: new Map([["a", { x: 0, y: 1 }], ["b", { x: 2, y: 1 }], ["c", { x: 1, y: 0 }], ["d", { x: 1, y: 2 }]]),
    edges: [["a", "b", "7"], ["c", "d", "9"]], directed: false,
  };
  const marks = layoutGraph(ctx, 1, g, new Map(), box);
  const lines = marks.filter((m) => m.kind === "edge");
  const labels = marks.filter((m) => m.id.startsWith("gw:"));
  assert.equal(labels.length, 2);
  for (const l of labels) {
    const half = extent(l.label!, l.fs!) / 2;
    for (const e of lines) {
      // Points along the line, a pixel or less apart.
      const n = Math.ceil(Math.hypot(e.x2! - e.x, e.y2! - e.y));
      const through = Array.from({ length: n + 1 }, (_, i) => ({ x: e.x + ((e.x2! - e.x) * i) / n, y: e.y + ((e.y2! - e.y) * i) / n }))
        .some((p) => Math.abs(p.x - l.x) < half && Math.abs(p.y - l.y) < l.fs! / 2);
      assert.ok(!through, `${l.label} has ${e.id} running through it`);
    }
  }
  const lastLine = Math.max(...lines.map((e) => marks.indexOf(e)));
  for (const l of labels) assert.ok(marks.indexOf(l) > lastLine, `${l.label} is painted under a line`);
});
