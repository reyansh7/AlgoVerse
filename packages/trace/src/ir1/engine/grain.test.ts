/**
 * The semantic scrubber stops on structure operations. Assignments that do
 * not change a collection are still recorded; detailed and raw grains make
 * them stops. Counts are not the goal: every event stays classifiable, and
 * the default grain does not grow.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recognition } from "../recognize";
import { IrStream } from "../stream";
import type { IrEvent } from "../types";
import { account } from "./coverage";
import { Engine } from "./engine";

const int = (v: number) => ({ t: "int" as const, v });
function trace(...events: Record<string, unknown>[]) {
  const stream = new IrStream();
  stream.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e }) as IrEvent);
  return stream;
}
const rec: Recognition = {
  structures: [{ p: "inferred", basis: "observed", confidence: 1, why: "fixture", evidence: [1], kind: "array", oids: [1] }],
  ops: [],
};
const list = {
  k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" },
  snap: { kind: "list", len: 1, items: [int(1)] },
};

test("a scalar assignment is recorded but not a semantic step", () => {
  const stream = trace(list,
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", scope: "local", name: "i", v: int(0), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 2 } },
    { k: "var.set", scope: "local", name: "i", v: int(1), fr: 1 },
    { k: "x-io", stream: "stdout", text: "1\n", bytes: 2 });
  const semantic = new Engine(stream, rec);
  const detailed = new Engine(stream, rec, { grain: "detailed" });
  const raw = new Engine(stream, rec, { grain: "raw" });

  assert.equal(semantic.steps.some((s) => s.sentence.includes("i changes")), false);
  const moved = detailed.steps.find((s) => s.sentence.includes("i changes from 0 to 1"));
  assert.ok(moved, detailed.steps.map((s) => s.sentence).join(" | "));
  assert.ok(detailed.steps.some((s) => s.label === "Line"));
  for (const e of stream.events) assert.ok(raw.steps.some((s) => s.seq === e.seq), `raw missed seq ${e.seq}`);

  const sem = account(stream.events, semantic.steps);
  const det = account(stream.events, detailed.steps);
  const all = account(stream.events, raw.steps);
  for (const c of [sem, det, all]) {
    assert.equal(c.dropped, 0);
    assert.equal(c.anchor + c.grouped + c.metadata + c.reconstruction + c.filtered + c.unsupported + c.dropped, c.total);
  }
  assert.ok(sem.filtered >= 2, "semantic mode leaves the assignment and the line off the scrubber");
  assert.equal(all.filtered, 0);
  assert.ok(all.anchor >= stream.events.length);
});

test("a loop condition uses the recorded jump polarity", () => {
  const stream = trace(
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 5, items: [int(2), int(3), int(1), int(1), int(4)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "nums", v: { t: "ref", oid: 1 } }] },
    { k: "var.set", scope: "local", name: "right", v: int(0), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "branch", fr: 1, loc: { f: 1, l: 1 }, dir: "not_taken", x: { py: { jump_if: false } } },
    { k: "var.set", scope: "local", name: "right", v: int(4), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "branch", fr: 1, loc: { f: 1, l: 1 }, dir: "taken", x: { py: { jump_if: false } } },
  );
  stream.sources.set(1, { fid: 1, path: "t.py", text: "while right < len(nums) - 1:\n" });
  const detailed = new Engine(stream, rec, { grain: "detailed" });
  const branches = detailed.steps.filter((s) => s.label === "Branch").map((s) => s.sentence);
  assert.equal(branches.length, 2, branches.join(" | "));
  assert.match(branches[0], /true/);
  assert.match(branches[0], /continues/);
  assert.match(branches[1], /false/);
  assert.match(branches[1], /ends/);
  for (const s of branches) assert.doesNotMatch(s, /error/i);
});

test("a false comparison is a branch outcome, not an error", () => {
  const stream = trace(list, {
    k: "compare", fr: 1, loc: { f: 1, l: 3 }, op: "<", l: int(2), r: int(1), result: false,
  });
  const detailed = new Engine(stream, rec, { grain: "detailed" });
  const step = detailed.steps.find((s) => s.label === "Compare");
  assert.ok(step);
  assert.match(step!.sentence, /false/);
  assert.doesNotMatch(step!.sentence, /error/i);
});
