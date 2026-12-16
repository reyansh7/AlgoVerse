/** Loop positions, repeated values and range dimming must hold up against programs built to fool them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";

type Step = { sentence: string; label: string; note?: { reads: { name: string; value: string }[] } };

const load = (name: string) => {
  const stream = new IrStream();
  const file = resolve(dirname(fileURLToPath(import.meta.url)), `../../fixtures/regress/${name}.avtrace`);
  assert.ok(stream.pushText(readFileSync(file, "utf8")), stream.problems.join("; "));
  const analysis = analyse(stream);
  return { steps: analysis.steps as Step[], engine: engineOf(analysis)! };
};
const positions = (steps: Step[]) => steps.map((s) => / · item (\d+) of (\d+) /.exec(s.sentence)).filter(Boolean).map((m) => `${m![1]}/${m![2]}`);
const reads = (s: Step, name: string) => s.note?.reads.find((r) => r.name === name)?.value;

test("a negative index is not wrapped where the language has no such element", () => {
  const { steps } = load("Js");
  for (const s of steps) assert.notEqual(reads(s, "a[k - 1]"), "4", `"${s.sentence}" shows a value that does not exist`);
});

test("a loop left by break and entered again starts counting again, or says nothing", () => {
  for (const p of positions(load("Rl").steps)) assert.ok(p === "1/4" || p === "2/4", `reported ${p}`);
});

test("a loop over a global does not borrow the caller's local of the same name", () => {
  assert.deepEqual(positions(load("glob").steps).filter((p) => p.endsWith("/4")), []);
});

test("rebinding the source name inside the loop does not change what is iterated", () => {
  assert.deepEqual(positions(load("re").steps), ["1/3", "2/3", "3/3"]);
});

test("bounds that index with an offset dim nothing", () => {
  const { steps, engine } = load("one");
  for (let i = 0; i < steps.length; i++) {
    assert.deepEqual(engine.sceneAt(i).marks.filter((m) => m.kind === "rect" && m.role === "muted" && /^\d+:\d+$/.test(m.id)), [], `step ${i + 1}`);
  }
});

test("only the array the bounds search is dimmed", () => {
  const { steps, engine } = load("two");
  const dimmed = new Set<string>();
  for (let i = 0; i < steps.length; i++) {
    for (const m of engine.sceneAt(i).marks) if (m.role === "muted" && /^\d+:\d+$/.test(m.id)) dimmed.add(m.panel);
  }
  assert.equal(dimmed.size, 1, [...dimmed].join(", "));
});

test("a running total never carries over from an earlier call", () => {
  for (const s of load("st").steps) if (/^k is 0$/.test(s.sentence)) assert.notEqual(reads(s, "total"), "110");
});

for (const name of ["early-py", "early-java"]) {
  test(`${name}: equal items before a break still have positions`, () => {
    assert.deepEqual(positions(load(name).steps), ["1/3", "2/3", "3/3"]);
  });
}

test("a line that throws on a negative index does not narrate an element that was never read", () => {
  for (const s of load("neg").steps) {
    assert.doesNotMatch(s.sentence, /slot 3|a\[k - 1\] · 4/i, s.sentence);
    assert.notEqual(reads(s, "a[k - 1]"), "4", s.sentence);
  }
});
