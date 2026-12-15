/**
 * Graph recognition is evidence-based: adjacency (list-of-lists or map) whose
 * neighbour values index back into the same structure, used with a frontier.
 * Real matrices and ordinary nested collections must not be labelled graph.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse } from "./semantics";
import { recognize } from "./recognize";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

function ev(seq: number, rest: Record<string, unknown>): AvtraceLine {
  return { seq, t: seq, p: "reconstructed", ...rest } as AvtraceLine;
}
const int = (v: number) => ({ t: "int" as const, v });
const ref = (oid: number) => ({ t: "ref" as const, oid });
const str = (v: string) => ({ t: "str" as const, v, len: v.length });

function load(lines: AvtraceLine[]): IrStream {
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "g", created: "2026-01-01T00:00:00Z",
    producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return s;
}

test("list-of-lists adjacency with neighbour indices is a graph", () => {
  let seq = 1;
  // adj = [[1,2],[0,3],[0],[1]] — ragged neighbour ids into the outer list
  const s = load([
    ev(seq++, { k: "source", fid: 1, path: "bfs.py", sha256: "0", lang: "python", text: "def bfs(adj):\n  q=[0]\n  while q:\n    u=q.pop(0)\n    for v in adj[u]: q.append(v)\n" }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [int(1), int(2)] } }),
    ev(seq++, { k: "obj.new", oid: 3, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [int(0), int(3)] } }),
    ev(seq++, { k: "obj.new", oid: 4, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } }),
    ev(seq++, { k: "obj.new", oid: 5, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(1)] } }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 4, items: [ref(2), ref(3), ref(4), ref(5)] } }),
    ev(seq++, { k: "obj.new", oid: 6, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "bfs", fid: 1, line: 1 }, args: [{ name: "adj", v: ref(1) }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "q", scope: "local", v: ref(6) }),
    // FIFO evidence: ≥2 front removals with length≥2 so recognition labels queue.
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "append", v: int(1) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "append", v: int(2) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "pop", path: [0], old: int(0) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "pop", path: [0], old: int(1) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "append", v: int(3) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 6, op: "pop", path: [0], old: int(2) }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const rec = recognize(s);
  assert.ok(rec.structures.some((x) => x.kind === "graph"), JSON.stringify(rec.structures));
  const a = analyse(s);
  assert.equal(a.scene, "structures", `scene=${a.scene} structs=${JSON.stringify(rec.structures.map((x) => x.kind))}`);
  assert.ok(a.engine?.panels.some((p) => p.kind === "graph"), JSON.stringify(a.engine?.panels));
});

test("dict adjacency with neighbour keys is a graph", () => {
  let seq = 1;
  const s = load([
    ev(seq++, { k: "source", fid: 1, path: "g.py", sha256: "0", lang: "python", text: "def bfs(adj):\n  q=[0]\n" }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [int(1), int(2)] } }),
    ev(seq++, { k: "obj.new", oid: 3, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } }),
    ev(seq++, { k: "obj.new", oid: 4, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "dict", kind: "dict" }, snap: { kind: "dict", len: 3, entries: [[int(0), ref(2)], [int(1), ref(3)], [int(2), ref(4)]] } }),
    ev(seq++, { k: "obj.new", oid: 5, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "bfs", fid: 1, line: 1 }, args: [{ name: "adj", v: ref(1) }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "q", scope: "local", v: ref(5) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 5, op: "pop", path: [0], old: int(0) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 5, op: "append", v: int(1) }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const rec = recognize(s);
  assert.ok(rec.structures.some((x) => x.kind === "graph"), JSON.stringify(rec.structures));
});

test("DP grid / matrix with coordinate indexing is matrix, not graph", () => {
  let seq = 1;
  // 3x3 zeros written as a table — square scalar rows, not neighbour indices
  const row = (oid: number, vals: number[]) =>
    ev(seq++, { k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: vals.map(int) } });
  const s = load([
    ev(seq++, { k: "source", fid: 1, path: "dp.py", sha256: "0", lang: "python", text: "def paths(grid):\n  grid[0][0]=1\n  return grid[2][2]\n" }),
    row(2, [0, 0, 0]), row(3, [0, 0, 0]), row(4, [0, 0, 0]),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [ref(2), ref(3), ref(4)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "paths", fid: 1, line: 1 }, args: [{ name: "grid", v: ref(1) }] }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 2, op: "set", path: [0], v: int(1), old: int(0) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 3, op: "set", path: [1], v: int(1), old: int(0) }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 4, op: "set", path: [2], v: int(2), old: int(0) }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const rec = recognize(s);
  assert.equal(rec.structures.some((x) => x.kind === "graph"), false, JSON.stringify(rec.structures));
  assert.ok(rec.structures.some((x) => x.kind === "matrix"), JSON.stringify(rec.structures));
});

test("list of string lists is not a graph", () => {
  let seq = 1;
  const s = load([
    ev(seq++, { k: "source", fid: 1, path: "rows.py", sha256: "0", lang: "python", text: "def rows(xs):\n  return xs\n" }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [str("a"), str("b")] } }),
    ev(seq++, { k: "obj.new", oid: 3, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [str("c"), str("d")] } }),
    ev(seq++, { k: "obj.new", oid: 4, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [str("e")] } }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [ref(2), ref(3), ref(4)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "rows", fid: 1, line: 1 }, args: [{ name: "xs", v: ref(1) }] }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const rec = recognize(s);
  assert.equal(rec.structures.some((x) => x.kind === "graph"), false, JSON.stringify(rec.structures));
});

test("list of record tuples is not a graph", () => {
  let seq = 1;
  const s = load([
    ev(seq++, { k: "source", fid: 1, path: "recs.py", sha256: "0", lang: "python", text: "def recs(xs):\n  return xs\n" }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "tuple", kind: "tuple" }, snap: { kind: "tuple", len: 2, items: [str("alice"), int(3)] } }),
    ev(seq++, { k: "obj.new", oid: 3, gen: 1, type: { name: "tuple", kind: "tuple" }, snap: { kind: "tuple", len: 2, items: [str("bob"), int(7)] } }),
    ev(seq++, { k: "obj.new", oid: 4, gen: 1, type: { name: "tuple", kind: "tuple" }, snap: { kind: "tuple", len: 2, items: [str("cara"), int(1)] } }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [ref(2), ref(3), ref(4)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "recs", fid: 1, line: 1 }, args: [{ name: "xs", v: ref(1) }] }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const rec = recognize(s);
  assert.equal(rec.structures.some((x) => x.kind === "graph"), false, JSON.stringify(rec.structures));
});
