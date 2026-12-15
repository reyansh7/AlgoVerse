/**
 * The finished step points at where execution really ended. A value returned by a helper is called
 * the last call's return, not the program's result, when the program kept running afterwards.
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

function build(lang: string, text: string, body: (n: () => number) => AvtraceLine[]): Engine {
  let seq = 1;
  const n = () => seq++;
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "fin", created: "2026-01-01T00:00:00Z",
    producer: { lang, runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  const lines = [ev(n(), { k: "source", fid: 1, path: "t.src", sha256: "0", lang, text }), ...body(n)];
  lines.push(ev(n(), { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return new Engine(s, recognize(s), { done: true });
}

const SRC = ["int helper(int x) {", "  return x + 1;", "}", "int main() {", "  int a = helper(4);", "  int b = a;", "  return 0;", "}", ""].join("\n");

test("a helper's return followed by more code in main is the last call, and the pointer is main's last line", () => {
  const eng = build("cpp", SRC, (n) => [
    ev(n(), { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 4 }, args: [] }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 5 } }),
    ev(n(), { k: "frame.enter", fr: 2, lane: 0, fn: { name: "helper", fid: 1, line: 1 }, args: [{ name: "x", v: { t: "int", v: 4 } }] }),
    ev(n(), { k: "line", fr: 2, loc: { f: 1, l: 2 } }),
    ev(n(), { k: "frame.exit", fr: 2, how: "return", v: { t: "int", v: 5 }, loc: { f: 1, l: 2 } }),
    ev(n(), { k: "var.set", fr: 1, loc: { f: 1, l: 5 }, scope: "local", name: "a", v: { t: "int", v: 5 } }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 6 } }),
    ev(n(), { k: "var.set", fr: 1, loc: { f: 1, l: 6 }, scope: "local", name: "b", v: { t: "int", v: 5 } }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 7 } }),
    ev(n(), { k: "frame.exit", fr: 1, how: "return" }),
  ]);
  const done = eng.steps[eng.steps.length - 1];
  assert.equal(done.sentence, "Finished · last call helper returned 5", eng.steps.map((s) => s.sentence).join(" | "));
  assert.equal(done.line, 7, "the pointer is the last line main executed, not the helper's return line");
});

test("when the returning frame is the one that ended the program the result reads as before", () => {
  const eng = build("cpp", SRC, (n) => [
    ev(n(), { k: "frame.enter", fr: 1, lane: 0, fn: { name: "helper", fid: 1, line: 1 }, args: [{ name: "x", v: { t: "int", v: 4 } }] }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 2 } }),
    ev(n(), { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 5 }, loc: { f: 1, l: 2 } }),
  ]);
  const done = eng.steps[eng.steps.length - 1];
  assert.equal(done.sentence, "Finished · helper returns 5");
  assert.equal(done.line, 2);
});

test("a returned list is described at the return even when the caller mutates it later", () => {
  const eng = build("java", SRC, (n) => [
    ev(n(), { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 4 } }),
    ev(n(), { k: "frame.enter", fr: 2, lane: 0, fn: { name: "helper", fid: 1, line: 1 } }),
    ev(n(), { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [{ t: "int", v: 5 }] } }),
    ev(n(), { k: "frame.exit", fr: 2, how: "return", v: { t: "ref", oid: 1 } }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 7 } }),
    ev(n(), { k: "obj.mut", fr: 1, oid: 1, op: "append", v: { t: "int", v: 8 } }),
    ev(n(), { k: "frame.exit", fr: 1, how: "return" }),
  ]);
  assert.equal(eng.steps.at(-1)?.sentence, "Finished · last call helper returned [5]");
  assert.ok(eng.steps.at(-1)?.evidence.includes(5));
});

test("a program with no returned value finishes on its last executed line", () => {
  const eng = build("cpp", SRC, (n) => [
    ev(n(), { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 4 }, args: [] }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 5 } }),
    ev(n(), { k: "var.set", fr: 1, loc: { f: 1, l: 5 }, scope: "local", name: "a", v: { t: "int", v: 1 } }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 6 } }),
    ev(n(), { k: "line", fr: 1, loc: { f: 1, l: 7 } }),
    ev(n(), { k: "frame.exit", fr: 1, how: "return" }),
  ]);
  const done = eng.steps[eng.steps.length - 1];
  assert.equal(done.sentence, "Finished");
  assert.equal(done.line, 7);
});

test("the generic return step keeps the line the frame returned from, not the previous step's", async () => {
  const { analyseGeneric } = await import("./semantics");
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "gen", created: "2026-01-01T00:00:00Z",
    producer: { lang: "cpp", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  let seq = 1;
  const lines = [
    ev(seq++, { k: "source", fid: 1, path: "t.cpp", sha256: "0", lang: "cpp", text: SRC }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 4 }, args: [] }),
    ev(seq++, { k: "var.set", fr: 1, loc: { f: 1, l: 5 }, scope: "local", name: "a", v: { t: "int", v: 5 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 5 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 6 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 7 } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return" }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0 }),
  ];
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const steps = analyseGeneric(s);
  const ret = steps[steps.length - 1];
  assert.equal(ret.sentence, "Return");
  assert.equal(ret.line, 7, "the return is on line 7, where main last was");
});
