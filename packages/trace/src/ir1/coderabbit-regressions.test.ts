/**
 * Regressions for CodeRabbit findings on attribution, semantics, and engine.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { adjacency } from "./engine/layout";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { emptyState, apply } from "./replay";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import type { IrEvent } from "./types";

const int = (v: number) => ({ t: "int" as const, v });
const ref = (oid: number) => ({ t: "ref" as const, oid });

function stream(events: Record<string, unknown>[], text = ""): IrStream {
  const s = new IrStream();
  if (text) s.sources.set(1, { fid: 1, path: "t.py", text });
  s.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed" as const, ...e }) as IrEvent);
  return s;
}

test("raw gap stop stays in sequence order when session.end follows", () => {
  const s = stream([
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(1)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: ref(1) },
    { k: "gap", reason: "max_events", scope: "events", detail: "capped" },
    { k: "session.end", outcome: "return", complete: true, events: 4, dropped: 0 },
  ]);
  s.end = s.events[s.events.length - 1] as IrEvent & { k: "session.end" };
  const a = analyse(s, { grain: "raw" });
  const seqs = a.steps.map((st) => st.seq);
  for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] >= seqs[i - 1], seqs.join(","));
  assert.equal(a.steps.filter((st) => st.tone === "gap" || st.label === "Gap").length, 1);
});

test("step cap reports omitted raw events even without leftover ops", () => {
  const events: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [int(0)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: ref(1) },
  ];
  for (let i = 0; i < 40; i++) events.push({ k: "diag", level: "info", message: `d${i}` });
  const s = stream(events);
  const rec = recognize(s);
  assert.equal(rec.ops.length, 0);
  const eng = new Engine(s, rec, { maxSteps: 5, grain: "raw" });
  assert.ok(eng.omitted > 0, `omitted=${eng.omitted}`);
});

test("list-backed graph keeps isolated vertices before the first edge", () => {
  const state = emptyState();
  const events: IrEvent[] = [
    { seq: 1, t: 1, p: "observed", k: "obj.new", oid: 2, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 0, items: [] } },
    { seq: 2, t: 2, p: "observed", k: "obj.new", oid: 3, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 0, items: [] } },
    { seq: 3, t: 3, p: "observed", k: "obj.new", oid: 4, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 0, items: [] } },
    { seq: 4, t: 4, p: "observed", k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [ref(2), ref(3), ref(4)] } },
  ] as IrEvent[];
  for (const e of events) apply(state, e);
  const adj = adjacency(state, 1);
  assert.deepEqual(adj.keys, ["i:0", "i:1", "i:2"]);
  assert.equal(adj.edges.length, 0);
});

test("literal write equal to a neighbour is not a transfer without a source read", () => {
  const text = "a[1] = 7\n";
  const s = stream([
    { k: "source", fid: 1, path: "t.py", sha256: "0", lang: "python", text },
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [int(7), int(0), int(9)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: ref(1) },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "obj.mut", fr: 1, loc: { f: 1, l: 1 }, oid: 1, op: "set", path: [1], v: int(7), old: int(0) },
  ], text);
  s.sources.set(1, { fid: 1, path: "t.py", text });
  const eng = new Engine(s, recognize(s));
  assert.ok(!eng.steps.some((st) => st.shift || st.label === "Shift"), eng.steps.map((st) => st.sentence).join(" | "));
});

test("read indexes for an assignment use pre-store locals", () => {
  const text = "i = max(nums[i], i)\n";
  const s = stream([
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [int(2), int(9), int(8)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "nums", v: ref(1) }] },
    { k: "var.set", fr: 1, scope: "local", name: "nums", v: ref(1) },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(0) },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(2), loc: { f: 1, l: 1 } },
  ], text);
  s.sources.set(1, { fid: 1, path: "t.py", text });
  s.end = {
    seq: 99, t: 99, p: "observed", k: "session.end", outcome: "return", complete: true, events: 6, dropped: 0,
  } as IrEvent;
  const a = analyse(s);
  // Engine path: pre-store index must appear in note reads or the sentence, never as post-store 2 alone.
  const step = a.steps.find((st) =>
    /i becomes|i changes|nums\[i\]/.test(st.sentence)
    || st.note?.reads.some((r) => /nums\[0\]|index 0|\[0\]/.test(r.name) || r.name.includes("0")));
  assert.ok(step, a.steps.map((st) => `${st.sentence} note=${JSON.stringify(st.note?.reads)}`).join("\n"));
  const readNames = (step!.note?.reads ?? []).map((r) => r.name).join(" ");
  assert.ok(!/\b2\b/.test(readNames) || /0/.test(readNames) || /nums\[i\] is 2/.test(step!.sentence),
    `reads must use pre-store i=0; got sentence=${step!.sentence} reads=${readNames}`);
});

test("diagnostics between a min/max line and its store do not claim Keep", () => {
  const text = "farthest = max(i + nums[i], farthest)\n";
  const s = stream([
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [int(1), int(2), int(3)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "nums", v: ref(1) },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(2) },
    { k: "var.set", fr: 1, scope: "local", name: "farthest", v: int(4) },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "diag", level: "info", message: "a" },
    { k: "diag", level: "info", message: "b" },
    { k: "var.set", fr: 1, scope: "local", name: "farthest", v: int(0), loc: { f: 1, l: 1 } },
  ], text);
  s.sources.set(1, { fid: 1, path: "t.py", text });
  s.end = {
    seq: 99, t: 99, p: "observed", k: "session.end", outcome: "return", complete: true, events: 9, dropped: 0,
  } as IrEvent;
  const a = analyse(s);
  assert.equal(a.steps.some((st) => /stays 4|keeps 4/.test(st.sentence)), false, a.steps.map((st) => st.sentence).join(" | "));
});

test("progress de-duplication compares typed values, not sentence substrings", () => {
  const text = "while i < n:\n  i = 10\n  i = 1\n";
  const s = stream([
    { k: "source", fid: 1, path: "t.py", sha256: "0", lang: "python", text },
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 2, items: [int(0), int(0)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: ref(1) },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(0), loc: { f: 1, l: 1 } },
    { k: "var.set", fr: 1, scope: "local", name: "n", v: int(2), loc: { f: 1, l: 1 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "branch", fr: 1, loc: { f: 1, l: 1 }, dir: "taken", x: { py: { jump_if: true } } },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(10), loc: { f: 1, l: 2 } },
    { k: "var.set", fr: 1, scope: "local", name: "i", v: int(1), loc: { f: 1, l: 3 } },
  ], text);
  s.sources.set(1, { fid: 1, path: "t.py", text });
  const eng = new Engine(s, recognize(s), { grain: "semantic" });
  const assigns = eng.steps.filter((st) => /i changes from|i is /.test(st.sentence) || st.label === "Assign");
  assert.ok(assigns.some((st) => /to 1\b|is 1\b|→ 1\b|i = 1/.test(st.sentence) || st.note?.changes.some((c) => c.name === "i" && c.next === "1")),
    eng.steps.map((st) => st.sentence).join(" | "));
});
