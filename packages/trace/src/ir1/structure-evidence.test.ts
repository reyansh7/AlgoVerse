/**
 * What the engine claims about a structure must follow from the recorded values:
 * which end of a queue changed, and whether a list of pairs is a graph at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse } from "./semantics";

function sentences(name: string): string[] {
  const stream = new IrStream();
  for (const line of readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8").split("\n")) stream.push(line);
  return analyse(stream).steps.map((s) => s.sentence);
}

test("a removal from the back of a deque is not narrated as a removal from the front", () => {
  const removals = sentences("deque").filter((s) => /^Dequeue/.test(s));
  // pollLast three times (lines 8), then pollFirst once.
  assert.deepEqual(removals, ["Dequeue 1 from the back", "Dequeue 2 from the back", "Dequeue 3 from the back", "Dequeue 5 from the front"], removals.join(" | "));
});
