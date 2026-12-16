/**
 * A min/max assignment is a decision even when the stored value does not change.
 * The sentence is rebuilt from values the tracer already stored. It is omitted
 * when a later store disagrees, so a different function is not described as min or max.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { IrStream } from "./stream";
import type { IrEvent } from "./types";

const int = (v: number) => ({ t: "int" as const, v });
const ref = { t: "ref" as const, oid: 1 };

function recording(text: string, events: Record<string, unknown>[]): IrStream {
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "t.py", text });
  stream.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e }) as IrEvent);
  return stream;
}

const list = {
  k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" },
  snap: { kind: "list", len: 5, items: [int(2), int(3), int(1), int(1), int(4)] },
};
const enter = { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "nums", v: ref }] };

function sentences(text: string, events: Record<string, unknown>[]): string[] {
  const stream = recording(text, events);
  const eng = new Engine(stream, recognize(stream), { grain: "detailed", done: true });
  return eng.steps.map((s) => s.sentence);
}

test("an assignment that does not change the maximum still explains the candidate", () => {
  const text = "farthest = max(i + nums[i], farthest)\n";
  const got = sentences(text, [
    list, enter,
    { k: "var.set", scope: "local", name: "i", v: int(2), fr: 1 },
    { k: "var.set", scope: "local", name: "farthest", v: int(4), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "frame.exit", fr: 1, how: "return" }, // the statement finished
  ]);
  const step = got.find((s) => s.includes("stays 4"));
  assert.ok(step, got.join(" | "));
  assert.match(step!, /i \+ nums\[i\] = 2 \+ 1 = 3/);
  assert.match(step!, /max keeps 4/);
  assert.doesNotMatch(step!, /error/i);
});

test("a maximum that does change names the previous value", () => {
  const text = "farthest = Math.max(i + nums[i], farthest);\n";
  const got = sentences(text, [
    list, enter,
    { k: "var.set", scope: "local", name: "i", v: int(1), fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "farthest", v: int(2), fr: 1, loc: { f: 1, l: 1 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "farthest", v: int(4), fr: 1, loc: { f: 1, l: 1 } },
  ]);
  const step = got.find((s) => s.includes("becomes 4"));
  assert.ok(step, got.join(" | "));
  assert.match(step!, /was 2/);
  assert.match(step!, /1 \+ 3 = 4/);
});

test("a character read names the character of the text on screen", () => {
  const text = "s[i]\n";
  const got = sentences(text, [
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "s", v: { t: "str", v: "ADOBECODEBANC" } }] },
    { k: "var.set", scope: "local", name: "i", v: int(0), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
  ]);
  assert.ok(got.some((s) => s === "Read character 0 'A'"), got.join(" | "));
});

test("a later store that is not the mathematical maximum is not described as one", () => {
  const text = "farthest = max(i + nums[i], farthest)\n";
  const got = sentences(text, [
    list, enter,
    { k: "var.set", scope: "local", name: "i", v: int(2), fr: 1 },
    { k: "var.set", scope: "local", name: "farthest", v: int(4), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "farthest", v: int(0), fr: 1, loc: { f: 1, l: 1 } },
  ]);
  assert.equal(got.some((s) => /stays|becomes|keeps/.test(s)), false, got.join(" | "));
});
