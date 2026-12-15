/**
 * The semantic scrubber stops on structure operations. Assignments that do
 * not change a collection are still recorded; detailed and raw grains make
 * them stops. Counts are not the goal: every event stays classifiable, and
 * the default grain does not grow.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { recognize, type Recognition } from "../recognize";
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

test("generic presentation respects grain via the shared plan pipeline", () => {
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "t.py", text: "x = 1\nx = 2\n" });
  stream.events = [
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", scope: "local", name: "x", v: int(1), fr: 1, loc: { f: 1, l: 1 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "x", v: int(2), fr: 1, loc: { f: 1, l: 2 } },
    { k: "line", fr: 1, loc: { f: 1, l: 2 } },
  ].map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as IrEvent[];
  const semantic = Engine.genericSteps(stream, { grain: "semantic" });
  const detailed = Engine.genericSteps(stream, { grain: "detailed" });
  assert.ok(semantic.some((s) => /x/.test(s.sentence)), semantic.map((s) => s.sentence).join(" | "));
  assert.equal(semantic.some((s) => s.label === "Line"), false);
  assert.ok(detailed.some((s) => s.label === "Line"), detailed.map((s) => s.sentence).join(" | "));
  assert.ok(detailed.length > semantic.length);
});

test("generic presentation still narrates a recognised max Keep (no structure panels)", () => {
  // Selection/compare ops must not be discarded when presentation is generic.
  const text = "far = max(i + nums[i], far)\n";
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "t.py", text });
  const ref = { t: "ref" as const, oid: 1 };
  stream.events = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 5, items: [2, 3, 1, 1, 4].map(int) } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "nums", v: ref }] },
    { k: "var.set", scope: "local", name: "nums", v: ref, fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "i", v: int(2), fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "far", v: int(4), fr: 1, loc: { f: 1, l: 1 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "far", v: int(4), fr: 1, loc: { f: 1, l: 1 } },
  ].map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as IrEvent[];
  const steps = Engine.genericSteps(stream, { grain: "semantic" });
  const keep = steps.find((s) => /stays 4|keeps 4/.test(s.sentence));
  assert.ok(keep, steps.map((s) => `${s.label}: ${s.sentence}`).join(" | "));
  // Adapter strips marks; the Engine step itself carries empty hl under generic.
  const eng = new Engine(stream, recognize(stream), { presentation: "generic", grain: "semantic", done: false });
  const keepEng = eng.steps.find((s) => /stays 4|keeps 4/.test(s.sentence));
  assert.ok(keepEng);
  assert.equal(keepEng!.hl.length, 0, "generic keeps narration but draws no structure marks");
});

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

test("semantic mode keeps bounds, the returned count, a rejected candidate and the loop exit", () => {
  const text = [
    "while right < len(nums) - 1:",
    "    farthest = max(i + nums[i], farthest)",
    "    left = right + 1",
    "    right = farthest",
    "    jumps += 1",
    "return jumps",
    "",
  ].join("\n");
  const intv = (v: number) => ({ t: "int" as const, v });
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "t.py", text });
  const ev: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 5, items: [intv(2), intv(3), intv(1), intv(1), intv(4)] } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "jump", fid: 1, line: 1 }, args: [{ name: "nums", v: { t: "ref", oid: 1 } }] },
    { k: "var.set", scope: "local", name: "jumps", v: intv(0), fr: 1, loc: { f: 1, l: 6 } },
    { k: "var.set", scope: "local", name: "left", v: intv(0), fr: 1, loc: { f: 1, l: 3 } },
    { k: "var.set", scope: "local", name: "right", v: intv(0), fr: 1, loc: { f: 1, l: 1 } },
    { k: "var.set", scope: "local", name: "farthest", v: intv(4), fr: 1, loc: { f: 1, l: 2 } },
    { k: "var.set", scope: "local", name: "i", v: intv(2), fr: 1, loc: { f: 1, l: 1 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "branch", fr: 1, loc: { f: 1, l: 1 }, dir: "not_taken", x: { py: { jump_if: false } } },
    { k: "line", fr: 1, loc: { f: 1, l: 2 } },
    { k: "line", fr: 1, loc: { f: 1, l: 3 } },
    { k: "var.set", scope: "local", name: "left", v: intv(1), fr: 1, loc: { f: 1, l: 3 } },
    { k: "line", fr: 1, loc: { f: 1, l: 4 } },
    { k: "var.set", scope: "local", name: "right", v: intv(4), fr: 1, loc: { f: 1, l: 4 } },
    { k: "line", fr: 1, loc: { f: 1, l: 5 } },
    { k: "var.set", scope: "local", name: "jumps", v: intv(1), fr: 1, loc: { f: 1, l: 5 } },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { k: "branch", fr: 1, loc: { f: 1, l: 1 }, dir: "taken", x: { py: { jump_if: false } } },
    { k: "line", fr: 1, loc: { f: 1, l: 6 } },
    { k: "frame.exit", fr: 1, how: "return", v: intv(1), loc: { f: 1, l: 6 } },
  ];
  stream.events = ev.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as IrEvent[];
  const semantic = new Engine(stream, recognize(stream), { grain: "semantic", done: true });
  const sentences = semantic.steps.map((s) => s.sentence);
  const joined = sentences.join("\n");
  assert.match(joined, /farthest stays 4/);
  assert.match(joined, /left changes from 0 to 1/);
  assert.match(joined, /right changes from 0 to 4/);
  assert.match(joined, /jumps changes from 0 to 1/);
  assert.match(joined, /the loop ends/);
  assert.ok(semantic.steps.length > 5, sentences.join(" | "));
  const covered = account(stream.events, semantic.steps);
  assert.equal(covered.dropped, 0);
});

test("a Java while with no branch event still says when the loop ends", () => {
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "Main.java", text: "while (r < n - 1) {\n" });
  stream.events = [
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "jump", fid: 1, line: 1 }, args: [] },
    { k: "var.set", scope: "local", name: "r", v: int(4), fr: 1 },
    { k: "var.set", scope: "local", name: "n", v: int(5), fr: 1 },
    { k: "line", fr: 1, loc: { f: 1, l: 1 } },
  ].map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as IrEvent[];
  const semantic = new Engine(stream, recognize(stream), { grain: "semantic" });
  const step = semantic.steps.find((s) => s.label === "Branch");
  assert.ok(step, semantic.steps.map((s) => s.sentence).join(" | "));
  assert.match(step!.sentence, /r < n - 1 is false/);
  assert.match(step!.sentence, /the loop ends/);
  assert.doesNotMatch(step!.sentence, /error/i);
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

test("step cap omitted count includes the current event and the unplanned tail", () => {
  const events: Record<string, unknown>[] = [
    list,
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] },
    { k: "var.set", scope: "local", name: "a", v: { t: "ref", oid: 1 }, fr: 1 },
  ];
  for (let i = 0; i < 30; i++) {
    events.push({ k: "line", fr: 1, loc: { f: 1, l: 2 } });
    events.push({ k: "var.set", scope: "local", name: "i", v: int(i), fr: 1 });
  }
  const stream = trace(...events);
  const eng = new Engine(stream, rec, { maxSteps: 4, grain: "raw" });
  assert.equal(eng.steps.length, 4);
  assert.ok(eng.omitted >= stream.events.length - 4, `omitted=${eng.omitted} events=${stream.events.length}`);
});

test("array panel extent never exceeds CAP_CELLS for stage scoring", () => {
  const items = Array.from({ length: 200 }, (_, i) => int(i));
  const stream = trace({
    k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" },
    snap: { kind: "list", len: items.length, items },
  }, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name: "a", v: { t: "ref", oid: 1 } }] });
  const big: Recognition = {
    structures: [{ p: "inferred", basis: "observed", confidence: 1, why: "fixture", evidence: [1], kind: "array", oids: [1] }],
    ops: [{
      seq: 1, op: "read", p: "inferred", basis: "observed", confidence: 1, why: "fixture", evidence: [1],
      targets: [{ oid: 1, path: [0] }], fr: 1, line: 1,
    }],
  };
  const eng = new Engine(stream, big, { grain: "semantic" });
  const array = eng.panels.find((p) => p.kind === "array");
  assert.ok(array, eng.panels.map((p) => p.kind).join(","));
  assert.ok((array!.extent ?? 0) <= 64, `extent=${array!.extent}`);
});
