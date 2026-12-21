/**
 * explainLoopLine must only narrate while/for headers — never plain if/elif.
 * Condition text is included only when locals resolve the predicate.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, newLocals, type State } from "./replay";
import { explainLoopLine } from "./recognize";

function withLocals(vars: Record<string, number>): State {
  const s = emptyState();
  const locals = newLocals();
  for (const [k, v] of Object.entries(vars)) locals[k] = { t: "int", v };
  s.frames = [{ fr: 1, name: "f", locals }];
  return s;
}

test("explainLoopLine narrates a while condition when locals resolve", () => {
  const said = explainLoopLine("while (r < n - 1) {", withLocals({ r: 4, n: 5 }), 1);
  assert.ok(said);
  assert.match(said!, /the loop ends/);
  assert.match(explainLoopLine("while (r < n - 1) {", withLocals({ r: 0, n: 5 }), 1)!, /the loop continues/);
});

test("explainLoopLine refuses an ordinary if condition", () => {
  const state = withLocals({ r: 4, n: 5 });
  assert.equal(explainLoopLine("if (r < n - 1) {", state, 1), null);
  assert.equal(explainLoopLine("elif x > 0:", state, 1), null);
  assert.equal(explainLoopLine("if x > 0:", state, 1), null);
});
