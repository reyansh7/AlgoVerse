/**
 * What a graph's adjacency says must follow the data: direction, vertex domain,
 * isolated vertices, self-loops and parallel edges are all things a drawing can
 * silently get wrong, so each is pinned on its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { adjacency } from "./engine/layout";
import { Replay } from "./replay";
import { IrStream } from "./stream";
import type { AvtraceLine, Value } from "./types";

const int = (v: number): Value => ({ t: "int", v });
const ref = (oid: number): Value => ({ t: "ref", oid });
const str = (v: string): Value => ({ t: "str", v, len: v.length });

let seq = 0;
const ev = (rest: Record<string, unknown>) => ({ seq: ++seq, t: seq, p: "reconstructed", ...rest }) as AvtraceLine;
const list = (oid: number, items: Value[]) =>
  ev({ k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items } });
const dict = (oid: number, entries: [Value, Value][]) =>
  ev({ k: "obj.new", oid, gen: 1, type: { name: "dict", kind: "dict" }, snap: { kind: "dict", len: entries.length, entries } });

function stateOf(lines: AvtraceLine[]) {
  const s = new IrStream();
  s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "g", created: "2026-01-01T00:00:00Z",
    producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine);
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return new Replay(s.events).seek(s.events[s.events.length - 1]!.seq);
}

/** A graph held as rows of neighbour ids: rows[i] are the ids of vertex i's neighbours. */
function rowsGraph(rows: number[][]) {
  seq = 0;
  const lines = rows.map((row, i) => list(10 + i, row.map(int)));
  lines.push(list(1, rows.map((_, i) => ref(10 + i))));
  return adjacency(stateOf(lines), 1);
}

const edgeList = (g: ReturnType<typeof adjacency>) => g.edges.map(([a, b, w]) => `${a}>${b}${w ? `:${w}` : ""}`);

test("direction is kept: 0 -> 1 alone is not also 1 -> 0", () => {
  const g = rowsGraph([[1], []]);
  assert.deepEqual(edgeList(g), ["i:0>i:1"]);
});

test("a vertex with no edges is still a vertex", () => {
  const g = rowsGraph([[1], [0], []]);
  assert.deepEqual(g.keys, ["i:0", "i:1", "i:2"]);
});

test("a self-loop is one edge from a vertex to itself", () => {
  const g = rowsGraph([[0, 1], [1]]);
  assert.deepEqual(edgeList(g), ["i:0>i:0", "i:0>i:1", "i:1>i:1"]);
});

test("parallel edges stay two edges", () => {
  const g = rowsGraph([[1, 1], [0]]);
  assert.deepEqual(edgeList(g), ["i:0>i:1", "i:0>i:1", "i:1>i:0"]);
});

test("an undirected graph written both ways keeps both directions", () => {
  const g = rowsGraph([[1, 2], [0], [0]]);
  assert.deepEqual(edgeList(g).sort(), ["i:0>i:1", "i:0>i:2", "i:1>i:0", "i:2>i:0"]);
});

test("a table filled from 1 does not draw its empty slot 0", () => {
  const g = rowsGraph([[], [2], [1, 3], [2]]);
  assert.deepEqual(g.keys, ["i:1", "i:2", "i:3"]);
});

test("a table filled from 0 keeps vertex 0 once an edge touches it, however empty its own row", () => {
  const g = rowsGraph([[], [0, 2], [1]]);
  assert.deepEqual(g.keys, ["i:0", "i:1", "i:2"]);
});

test("vertices named by an edge but beyond the table are kept, not dropped", () => {
  seq = 0;
  const lines = [list(10, [int(1)]), list(11, [int(0)]), list(1, [ref(10), ref(11)])];
  const g = adjacency(stateOf(lines), 1);
  assert.deepEqual(edgeList(g).sort(), ["i:0>i:1", "i:1>i:0"]);
});

test("a map's vertices are its own keys, in any domain, including one nothing points to", () => {
  seq = 0;
  const lines = [
    list(10, [int(20)]), list(11, []), list(12, []),
    dict(1, [[int(10), ref(10)], [int(20), ref(11)], [int(30), ref(12)]]),
  ];
  const g = adjacency(stateOf(lines), 1);
  assert.deepEqual([...g.labels.values()].sort(), ["10", "20", "30"]);
  assert.equal(g.edges.length, 1);
});

test("a map keyed by names keeps the names and a vertex only ever a target", () => {
  seq = 0;
  const lines = [
    list(10, [str("b"), str("c")]), list(11, []),
    dict(1, [[str("a"), ref(10)], [str("b"), ref(11)]]),
  ];
  const g = adjacency(stateOf(lines), 1);
  assert.equal(g.keys.length, 3, g.keys.join(","));
  assert.deepEqual([...g.labels.values()].map((l) => l.replace(/"/g, "")).sort(), ["a", "b", "c"]);
  assert.equal(g.edges.length, 2);
});

test("an adjacency matrix draws its diagonal as self-loops and a zero as no edge", () => {
  seq = 0;
  const lines = [list(10, [int(1), int(1)]), list(11, [int(0), int(0)]), list(1, [ref(10), ref(11)])];
  const g = adjacency(stateOf(lines), 1, "cells");
  assert.deepEqual(edgeList(g).sort(), ["i:0>i:0", "i:0>i:1"]);
  assert.deepEqual(g.keys, ["i:0", "i:1"]);
});

test("an edge list names exactly the vertices its edges touch, with a weight when given", () => {
  seq = 0;
  const lines = [
    list(10, [int(2), int(5), int(7)]), list(11, [int(5), int(2), int(9)]), list(12, [int(5), int(5)]),
    list(1, [ref(10), ref(11), ref(12)]),
  ];
  const g = adjacency(stateOf(lines), 1, "records");
  assert.deepEqual(g.keys, ["i:2", "i:5"]);
  assert.deepEqual(edgeList(g), ["i:2>i:5:7", "i:5>i:2:9", "i:5>i:5"]);
});

// ---------------------------------------------------------------- drawing agrees with the data
import { layoutGraph, layoutGraphLayers } from "./engine/layout";

function drawn(rows: number[][], directed = true) {
  const g = rowsGraph(rows);
  seq = 0;
  const layout = { keys: g.keys, labels: g.labels, edges: g.edges, directed, pos: layoutGraphLayers(g.keys, g.edges) };
  seq = 0;
  const ctx = { state: stateOf([list(99, [])]), ids: new Map(), hl: new Map(), panel: "p" };
  return layoutGraph(ctx, 1, layout, new Map(), { x: 0, y: 0, w: 600, h: 400 });
}

test("a self-loop is drawn: three segments standing on its vertex, the last with the head", () => {
  const marks = drawn([[0, 1], [0]]);
  const loop = marks.filter((m) => m.kind === "edge" && m.id.includes("i:0>i:0"));
  assert.equal(loop.length, 3);
  assert.equal(loop.filter((m) => m.arrow).length, 1);
});

test("parallel edges are one line carrying their count, not a silent single edge", () => {
  const marks = drawn([[1, 1], []]);
  assert.equal(marks.filter((m) => m.kind === "edge").length, 1);
  assert.ok(marks.some((m) => m.kind === "text" && m.label === "×2"), marks.map((m) => m.label).join(","));
});

test("every vertex is drawn once, isolated ones included", () => {
  const marks = drawn([[1], [0], []]);
  assert.equal(marks.filter((m) => m.kind === "circle").length, 3);
});

test("parallel edges with different weights list each weight, not the first one's", () => {
  seq = 0;
  const lines = [list(10, [{ t: "str", v: "1,3", len: 3 }, { t: "str", v: "1,7", len: 3 }]), list(11, []), list(1, [ref(10), ref(11)])];
  const g = adjacency(stateOf(lines), 1);
  seq = 0;
  const ctx = { state: stateOf([list(99, [])]), ids: new Map(), hl: new Map(), panel: "p" };
  const marks = layoutGraph(ctx, 1, { keys: g.keys, labels: g.labels, edges: g.edges, directed: true, pos: layoutGraphLayers(g.keys, g.edges) }, new Map(), { x: 0, y: 0, w: 600, h: 400 });
  const label = marks.find((m) => m.kind === "text" && (m.label ?? "").startsWith("×"))?.label ?? "";
  assert.ok(label.includes("3") && label.includes("7") && label.startsWith("×2"), label);
});
