/**
 * One decorated entry must keep every user callee on the same timeline.
 * The program is the read-only subarray count: two calls, no list writes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { analyse, type ArrayStep } from "./semantics";

const here = dirname(fileURLToPath(import.meta.url));
const path = join(here, "..", "..", "..", "..", "studio", ".fixtures", "window-calls.avtrace");

test("two helper calls stay on one array timeline with their own returns", () => {
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")), s.problems.join("; "));
  const a = analyse(s);
  assert.equal(a.scene, "array");
  const steps = a.steps as ArrayStep[];
  assert.ok(steps.length > 12, `steps=${steps.length}`);
  const calls = steps.filter((st) => st.sentence.startsWith("Call atMost("));
  assert.equal(calls.length, 2);
  assert.match(calls[0].sentence, /goal=2/);
  assert.match(calls[1].sentence, /goal=1/);
  const returns = steps.filter((st) => st.sentence.startsWith("atMost returns"));
  assert.deepEqual(returns.map((st) => st.sentence), ["atMost returns 14", "atMost returns 10"]);
  assert.match(steps[steps.length - 1].sentence, /returns 4/);
  const named = new Set(steps.flatMap((st) => st.note?.changes.map((c) => c.name) ?? []));
  for (const name of ["head", "tail", "total", "result"]) assert.ok(named.has(name), `missing ${name}`);
  const moving = steps.filter((st) => st.cursors && Object.keys(st.cursors).length >= 2);
  assert.ok(moving.length > 0, "head and tail should both be drawn");
  const lines = new Set(steps.map((st) => st.line).filter((n): n is number => n !== undefined));
  const src = [...s.sources.values()][0]?.text ?? "";
  const atMostLine = src.split(/\n/).findIndex((l) => l.includes("def atMost")) + 1;
  assert.ok(atMostLine > 1);
  assert.ok([...lines].some((n) => n >= atMostLine), "a step must land in the helper");
  const nested = steps.find((st) => (st.frames ?? []).some((f) => f.name === "atMost") && (st.frames ?? []).some((f) => f.name === "numSubarraysWithSum"));
  assert.ok(nested, "the helper frame stays above the caller");
  assert.equal(new Set(calls.map((st) => st.fr)).size, 2);
});
