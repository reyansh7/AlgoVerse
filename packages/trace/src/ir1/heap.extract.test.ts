/**
 * A list is an array until a heap call, and a pop reports the head that was
 * present when the call began. The slot deleted to make room is not the extract.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

function ev(seq: number, rest: Record<string, unknown>): AvtraceLine {
  return { seq, t: seq, p: "observed", ...rest } as AvtraceLine;
}

test("a heap pop extracts the recorded head, and the list is an array before the call", () => {
  const items = [-6, -5, -4, -3, -2, -1].map((v) => ({ t: "int", v }));
  let seq = 1;
  const build = seq + 5;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "kth.py", sha256: "0", lang: "python", text: "def take(nums):\n    return nums[0]\n" }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "take", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 6, items } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "nums", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
    ev(build, { k: "call.native", fr: 1, fn: "heapq.heapify", args: [{ t: "ref", oid: 1 }] }),
    ev(seq = build + 1, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
    ev(++seq, { k: "call.native", fr: 1, fn: "heapq.heappop", args: [{ t: "ref", oid: 1 }] }),
    ev(++seq, { k: "obj.mut", oid: 1, op: "pop", path: [5], old: { t: "int", v: -1 } }),
    ev(++seq, { k: "obj.mut", oid: 1, op: "set", path: [0], v: { t: "int", v: -1 }, old: { t: "int", v: -6 } }),
    ev(++seq, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
    ev(++seq, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 5, items: [-5, -3, -4, -1, -2].map((v) => ({ t: "int", v })) } }),
    ev(++seq, { k: "call.native", fr: 1, fn: "heapq.heappop", args: [{ t: "ref", oid: 1 }] }),
    ev(++seq, { k: "obj.mut", oid: 1, op: "pop", path: [4], old: { t: "int", v: -2 } }),
    ev(++seq, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
    ev(++seq, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 6 }, loc: { f: 1, l: 1 } }),
    ev(++seq, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "heap", created: "2026-01-01T00:00:00Z",
    producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const eng = new Engine(s, recognize(s), { done: true });
  const sentences = eng.steps.map((st) => st.sentence);
  assert.ok(sentences.some((t) => t === "Extract -6 from the min-heap"), sentences.join(" | "));
  assert.ok(sentences.some((t) => t === "Extract -5 from the min-heap"), sentences.join(" | "));
  assert.equal(sentences.some((t) => /Remove -1/.test(t)), false, sentences.join(" | "));
  assert.match(sentences[sentences.length - 1], /Finished · take returns 6/);
  const before = eng.steps.findIndex((st) => st.seq < build);
  const after = eng.steps.findIndex((st) => st.sentence.startsWith("Extract"));
  assert.equal(eng.sceneAt(before).panels.find((p) => p.id.startsWith("heap:"))?.kind, "array");
  assert.equal(eng.sceneAt(after).panels.find((p) => p.id.startsWith("heap:"))?.kind, "heap");
  assert.ok(eng.sceneAt(eng.steps.length - 1).panels.some((p) => p.kind === "heap"));
});

test("an extraction step shows the assignment's previous value, the negation, and the return stays", () => {
  const text = ["def take(nums):", "    ans = 0", "    ans = -heapq.heappop(nums)", "    return ans", ""].join("\n");
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "kth.py", sha256: "0", lang: "python", text }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "take", fid: 1, line: 1 }, args: [{ name: "nums", v: { t: "ref", oid: 1 } }] }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 6, items: [-6, -5, -4, -3, -2, -1].map((v) => ({ t: "int", v })) } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "nums", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, loc: { f: 1, l: 2 }, scope: "local", name: "ans", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 3 } }),
    ev(seq++, { k: "call.native", fr: 1, fn: "heapq.heappop", args: [{ t: "ref", oid: 1 }] }),
    ev(seq++, { k: "var.set", fr: 1, loc: { f: 1, l: 3 }, scope: "local", name: "ans", v: { t: "int", v: 6 } }),
    ev(seq++, { k: "obj.mut", fr: 1, loc: { f: 1, l: 3 }, oid: 1, op: "replace", snap: { kind: "list", len: 5, items: [-5, -3, -4, -1, -2].map((v) => ({ t: "int", v })) } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 6 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "heap", created: "2026-01-01T00:00:00Z",
    producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const eng = new Engine(s, recognize(s), { done: true });
  const extract = eng.steps.find((st) => st.sentence === "Extract -6 from the min-heap");
  assert.ok(extract, eng.steps.map((st) => st.sentence).join(" | "));
  const ans = extract.note?.changes.find((c) => c.name === "ans");
  const size = extract.note?.changes.find((c) => c.name === "len(nums)");
  assert.deepEqual(ans, { name: "ans", prev: "0", next: "6" });
  assert.deepEqual(size, { name: "len(nums)", prev: "6", next: "5" });
  assert.equal(extract.note?.eval, "-(-6) = 6");
  assert.equal(extract.note?.result, undefined);
  const done = eng.steps[eng.steps.length - 1];
  assert.match(done.sentence, /Finished · take returns 6/);
  assert.equal(done.note?.result, "take returns 6");
});

test("a priority queue whose head is the largest value is a max-heap", () => {
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "pq.cpp", sha256: "0", lang: "cpp", text: "int run(){ return 0; }\n" }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "run", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "priority_queue", kind: "list" }, snap: { kind: "list", len: 3, items: [7, 1, 4].map((v) => ({ t: "int", v })) } }),
    ev(seq++, { k: "call.native", fr: 1, fn: "std.priority_queue.pop", args: [{ t: "ref", oid: 1 }] }),
    ev(seq++, { k: "obj.mut", oid: 1, op: "replace", snap: { kind: "list", len: 2, items: [4, 1].map((v) => ({ t: "int", v })) } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 7 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "pq", created: "2026-01-01T00:00:00Z",
    producer: { lang: "cpp", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const sentences = new Engine(s, recognize(s), { done: true }).steps.map((st) => st.sentence);
  assert.ok(sentences.includes("Extract 7 from the max-heap"), sentences.join(" | "));
  assert.equal(sentences.some((t) => /min-heap|Remove 1|Remove 4/.test(t)), false, sentences.join(" | "));
});
