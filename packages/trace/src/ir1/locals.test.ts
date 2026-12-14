/**
 * A source line that mentions a name every JavaScript object inherits (toString, constructor,
 * valueOf, ...) must not be read as a local variable. A real Java recording whose lines do this
 * made the engine throw, and Studio stayed on "Open a trace" with no message.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { analyse } from "./semantics";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "..", "..", "..", "..", "studio", "e2e", "fixtures", "java-climbstairs.avtrace");

test("a Java recording whose source names inherited object members analyses without throwing", () => {
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(fixture, "utf8")), s.problems.join("; "));
  const a = analyse(s);
  assert.ok(a.steps.length > 10, `steps=${a.steps.length}`);
});
