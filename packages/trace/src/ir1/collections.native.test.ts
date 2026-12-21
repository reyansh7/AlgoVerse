/**
 * A recorded Java collection is named from the value that actually joined or
 * left it. A priority queue's poll is the old head, not whichever slot the
 * snapshot still holds, and every collection stays on the stage.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

function ev(seq: number, rest: Record<string, unknown>): AvtraceLine {
  return { seq, t: seq, p: "reconstructed", ...rest } as AvtraceLine;
}
const n = (v: number) => ({ t: "int" as const, v });

test("java priority queue, map, deque and set name the value that changed", () => {
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "Cols.java", sha256: "0", lang: "java", text: "class Cols { int run(){ return 0; } }\n" }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "run", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "java.util.ArrayList", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "xs", v: { t: "ref", oid: 2 } }),
    ev(seq++, { k: "obj.mut", oid: 2, op: "replace", snap: { kind: "list", len: 1, items: [n(3)] } }),
    ev(seq++, { k: "obj.new", oid: 3, gen: 1, type: { name: "java.util.PriorityQueue", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "pq", v: { t: "ref", oid: 3 } }),
    ev(seq++, { k: "obj.mut", oid: 3, op: "replace", snap: { kind: "list", len: 1, items: [n(4)] } }),
    ev(seq++, { k: "obj.mut", oid: 3, op: "replace", snap: { kind: "list", len: 2, items: [n(1), n(4)] } }),
    ev(seq++, { k: "obj.mut", oid: 3, op: "replace", snap: { kind: "list", len: 3, items: [n(1), n(4), n(7)] } }),
    ev(seq++, { k: "obj.mut", oid: 3, op: "replace", snap: { kind: "list", len: 2, items: [n(4), n(7)] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "taken", v: n(1) }),
    ev(seq++, { k: "obj.new", oid: 4, gen: 1, type: { name: "java.util.HashMap", kind: "dict" }, snap: { kind: "dict", len: 0, entries: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "m", v: { t: "ref", oid: 4 } }),
    ev(seq++, { k: "obj.mut", oid: 4, op: "replace", snap: { kind: "dict", len: 1, entries: [[{ t: "str", v: "k" }, n(9)]] } }),
    ev(seq++, { k: "obj.new", oid: 5, gen: 1, type: { name: "java.util.ArrayDeque", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "d", v: { t: "ref", oid: 5 } }),
    ev(seq++, { k: "obj.mut", oid: 5, op: "replace", snap: { kind: "list", len: 1, items: [n(8)] } }),
    ev(seq++, { k: "obj.mut", oid: 5, op: "replace", snap: { kind: "list", len: 2, items: [n(5), n(8)] } }),
    ev(seq++, { k: "obj.new", oid: 7, gen: 1, type: { name: "java.util.HashSet", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "set", v: { t: "ref", oid: 7 } }),
    ev(seq++, { k: "obj.mut", oid: 7, op: "replace", snap: { kind: "list", len: 1, items: [n(11)] } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: n(25) }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "cols", created: "2026-01-01T00:00:00Z",
    producer: { lang: "java", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const eng = new Engine(s, recognize(s), { done: true });
  const sentences = eng.steps.map((st) => st.sentence);
  const joined = sentences.join(" | ");
  assert.ok(sentences.includes("Insert 1 into the min-heap"), joined);
  assert.ok(sentences.includes("Extract 1 from the min-heap"), joined);
  assert.equal(sentences.some((t) => /Remove 7|Delete a value/.test(t)), false, joined);
  assert.ok(sentences.filter((t) => t === "Insert 4 into the min-heap").length === 1, joined);
  assert.ok(sentences.includes("Insert \"k\" = 9"), joined);
  // ArrayDeque is typed as a queue: FIFO ops, not generic list inserts.
  // Into an empty deque both ends are the same place, and no line names one.
  assert.ok(sentences.includes("Enqueue 8"), joined);
  // The recorded contents go [8] -> [5, 8], so 5 went in at the front.
  assert.ok(sentences.includes("Enqueue 5 at the front"), joined);
  assert.ok(sentences.some((t) => t.startsWith("Insert 11")), joined);
  const end = eng.sceneAt(eng.steps.length - 1);
  const kinds = end.panels.map((p) => p.kind).sort();
  assert.ok(kinds.includes("heap"), kinds.join(","));
  assert.ok(kinds.includes("map"), kinds.join(","));
  assert.ok(kinds.includes("set"), kinds.join(","));
  assert.ok(kinds.includes("queue"), kinds.join(","));
  assert.ok(end.panels.length >= 5, `${end.panels.length} panels: ${end.panels.map((p) => p.kind + ":" + p.title).join(", ")}`);
  assert.match(sentences[sentences.length - 1], /Finished · run returns 25/);
});

test("Java ArrayList ring rotate (front replace + append) is a queue, not a heap", () => {
  // Evidence: whole-list replace that drops the head (old[1:]) then appends at the
  // end — FIFO rotate. Values may stay heap-ordered; that must not steal the role.
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "Ring.java", sha256: "0", lang: "java",
      text: "class Ring { int run(){ java.util.ArrayList<Integer> q = new java.util.ArrayList<>(); q.add(2); q.add(3); q.add(1); q.remove(0); q.add(2); q.remove(0); q.add(3); return q.get(0); } }\n" }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "run", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "java.util.ArrayList", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "q", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 1, items: [n(2)] } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 2, items: [n(2), n(3)] } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [n(2), n(3), n(1)] } }),
    // remove(0) → replace(snap=old[1:]); append 2
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 2, items: [n(3), n(1)] } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [n(3), n(1), n(2)] } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 2, items: [n(1), n(2)] } }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [n(1), n(2), n(3)] } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: n(1) }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "ring", created: "2026-01-01T00:00:00Z",
    producer: { lang: "java", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const rec = recognize(s);
  const kinds = rec.structures.map((x) => x.kind);
  assert.ok(kinds.includes("queue"), `expected queue, got ${kinds.join(",")}`);
  assert.equal(kinds.includes("heap"), false, `ArrayList FIFO rotate must not be heap: ${kinds.join(",")}`);
  const eng = new Engine(s, rec, { done: true });
  assert.ok(eng.panels.some((p) => p.kind === "queue"), eng.panels.map((p) => p.kind).join(","));
  assert.equal(eng.panels.some((p) => p.kind === "heap"), false);
});
