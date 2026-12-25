/**
 * One reading of a graph for the API and the drawing: direction, the logical edges, what is
 * left uncertain. The drawing's pieces name the logical edge they belong to, so the two are
 * compared by id, never by counting segments.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { adjacency, layoutGraph, layoutGraphLayers } from "./engine/layout";
import { interpretGraph } from "./engine/graphModel";
import { Replay } from "./replay";
import { IrStream } from "./stream";
import type { AvtraceLine, Value } from "./types";

const int = (v: number): Value => ({ t: "int", v });
const ref = (oid: number): Value => ({ t: "ref", oid });

let seq = 0;
const ev = (rest: Record<string, unknown>) => ({ seq: ++seq, t: seq, p: "reconstructed", ...rest }) as AvtraceLine;
const list = (oid: number, items: Value[]) =>
  ev({ k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items } });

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

function rowsState(rows: number[][]) {
  seq = 0;
  const lines = rows.map((row, i) => list(10 + i, row.map(int)));
  lines.push(list(1, rows.map((_, i) => ref(10 + i))));
  return stateOf(lines);
}

function read(rows: number[][], zeroUsed?: boolean) {
  const adj = adjacency(rowsState(rows), 1, "rows", 0, zeroUsed);
  const model = interpretGraph(adj, "rows");
  seq = 0;
  const marks = layoutGraph(
    { state: stateOf([list(99, [])]), ids: new Map(), hl: new Map(), panel: "p" }, 1,
    { keys: adj.keys, labels: adj.labels, edges: adj.edges, directed: model.directed, pos: layoutGraphLayers(adj.keys, adj.edges) },
    new Map(), { x: 0, y: 0, w: 700, h: 500 },
  );
  return { adj, model, marks };
}

const heads = (marks: { arrow?: boolean; kind: string }[]) => marks.filter((m) => m.kind === "edge" && m.arrow).length;
const drawnIds = (marks: { logical?: string }[]) => [...new Set(marks.flatMap((m) => (m.logical ? [m.logical] : [])))].sort();

test("a graph written both ways, loops included, has no arrowhead anywhere", () => {
  // `adj[u].append(v); if u != v: adj[v].append(u)` over (1,1)x2 and (1,2)x2 and (2,2)
  const { model, marks } = read([[], [1, 1, 2, 2], [1, 1, 2]]);
  assert.equal(model.directed, false);
  assert.equal(heads(marks), 0, "an undirected loop with a head says it has a direction");
});

test("a graph with a one-way link has arrows, on its loops too", () => {
  const { model, marks } = read([[1, 0], [], []]);
  assert.equal(model.directed, true);
  assert.ok(heads(marks) >= 2, "the link and the loop");
});

test("the logical edges the API reports are exactly the ones drawn, however many pieces a loop has", () => {
  const { model, marks } = read([[], [1, 1, 1, 1, 2, 2], [1, 1, 2, 2]]);
  assert.deepEqual(model.edges.map((e) => e.id).sort(), drawnIds(marks));
  const loop = marks.filter((m) => m.kind === "edge" && m.logical === "i:1>i:1");
  assert.equal(loop.length, 3, "three pieces, one edge");
});

test("an undirected pair written in both rows is one logical edge with its count", () => {
  const { model } = read([[], [2, 2], [1, 1]]);
  const e = model.edges.find((x) => x.id === "i:1|i:2")!;
  assert.equal(e.times, 2);
  assert.deepEqual(model.edges.length, 1);
});

test("a loop listed more than once in an undirected row is flagged as ambiguous, not guessed", () => {
  const { model } = read([[], [1, 1, 2], [1]]);
  assert.ok(model.uncertain.some((u) => /lists itself 2 times/.test(u)), model.uncertain.join("|"));
});

test("a graph of nothing but loops does not claim to know its direction", () => {
  const { model } = read([[], [1], []]);
  assert.equal(model.directionKnown, false);
  assert.equal(model.directed, false);
});

test("vertex 0 of a table filled from 1 is left out when no edge names it, and the omission is reported", () => {
  // Vertices 3 and 4 are real and isolated: that must not bring a phantom 0 back.
  const { adj, model } = read([[], [2], [1], [], []]);
  assert.deepEqual(adj.keys, ["i:1", "i:2", "i:3", "i:4"]);
  assert.ok(model.uncertain.some((u) => /slot 0/.test(u)));
});

test("vertex 0 stays when the run's edges ever name it", () => {
  const { adj, model } = read([[], [2], [1], [], []], true);
  assert.deepEqual(adj.keys, ["i:0", "i:1", "i:2", "i:3", "i:4"]);
  assert.ok(!model.uncertain.some((u) => /slot 0/.test(u)));
});

test("an edge list has no known direction: lines without heads, said so", () => {
  seq = 0;
  const rec = (oid: number, a: number, b: number) => list(oid, [int(a), int(b)]);
  const state = stateOf([rec(10, 1, 2), rec(11, 2, 3), list(1, [ref(10), ref(11)])]);
  const adj = adjacency(state, 1, "records");
  const model = interpretGraph(adj, "records");
  assert.equal(model.directed, false);
  assert.equal(model.directionKnown, false);
  assert.ok(model.uncertain.some((u) => /does not say whether its links have a direction/.test(u)));
  assert.deepEqual(model.edges.map((e) => e.id).sort(), ["i:1|i:2", "i:2|i:3"]);
});
