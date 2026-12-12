import assert from "node:assert/strict";
import { test } from "node:test";
import { functionSpan } from "./functionSpan";

const py = [
  "import heapq",                   // 1
  "",                               // 2
  "class Item:",                    // 3
  "    def __init__(self, n):",     // 4
  "        self.n = n",             // 5
  "",                               // 6
  "orders = [1, 2]",                // 7
  "while orders:",                  // 8
  "    x = orders.pop()",           // 9
  "    if x:",                      // 10
  "        print(x)",               // 11
  "",                               // 12
  "@trace",                         // 13
  "def work(a):",                   // 14
  "    return a + 1",               // 15
];

test("a line inside a function shows that function", () => {
  assert.deepEqual(functionSpan(py, 5), [4, 5]);
});

test("module-level code after a function is not cut down to that function", () => {
  // Line 11 is not inside __init__ (lines 4-5). The whole file is shown, so the line is in the panel.
  const [a, b] = functionSpan(py, 11);
  assert.ok(a <= 11 && 11 <= b, `span ${a}-${b} must contain line 11`);
  assert.deepEqual([a, b], [1, py.length]);
});

test("a decorator line resolves to its function, decorator included", () => {
  assert.deepEqual(functionSpan(py, 13), [13, 15]);
});

test("every focus line is inside the span that is returned for it", () => {
  for (let line = 1; line <= py.length; line++) {
    const [a, b] = functionSpan(py, line);
    assert.ok(a <= line && line <= b, `line ${line} outside ${a}-${b}`);
  }
});

import { currentLine } from "./functionSpan";

test("a step with no line of its own keeps the last executed line marked", () => {
  const lines = [undefined, 24, 24, undefined, 9, undefined, undefined, 12];
  assert.equal(currentLine(lines, 0), undefined, "nothing has run before the first line");
  assert.equal(currentLine(lines, 1), 24);
  assert.equal(currentLine(lines, 3), 24, "a Return step stays on the line that returned");
  assert.equal(currentLine(lines, 6), 9);
  assert.equal(currentLine(lines, 7), 12);
});
