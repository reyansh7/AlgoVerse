import assert from "node:assert/strict";
import { test } from "node:test";
import { overviewDurations, semanticDuration, STEP_MS } from "./pacing";

const step = (drew: boolean, tone = "write") => ({ scene: "structures", drew, tone });

test("a step that changes nothing passes quicker, a comparison does not", () => {
  assert.ok(semanticDuration(step(false, "look")) < STEP_MS);
  assert.equal(semanticDuration(step(true, "look")), STEP_MS);
  assert.equal(semanticDuration(step(false, "compare")), STEP_MS);
  assert.equal(semanticDuration({ scene: "array" }), STEP_MS);
});

test("inside a card every change is seen and the card's end is held", () => {
  const steps = [step(true), step(false, "look"), step(true), step(true)];
  const [a, b, c, d] = overviewDurations(steps, [{ from: 0, to: 3, changes: 3 }]);
  assert.ok(a >= 120 && a < STEP_MS && a === c);
  assert.ok(b < a);
  assert.ok(d > a);
});

test("a long card speeds up but never drops a change below what can be seen", () => {
  const steps = Array.from({ length: 200 }, () => step(true));
  const out = overviewDurations(steps, [{ from: 0, to: 199, changes: 200 }]);
  assert.ok(out.every((ms) => ms >= 120));
  assert.ok(out[0] < overviewDurations(steps, [{ from: 0, to: 9, changes: 10 }])[0]);
});
