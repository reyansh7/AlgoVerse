/** The same cases are run by sdk/python/tests/test_invalid_recordings.py: both HTML exports must agree. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { rewriteWorkerConstructor } from "./exportHtml";

const cases = JSON.parse(readFileSync(new URL("../../packages/trace/fixtures/worker-url-cases.json", import.meta.url), "utf8")) as { name: string; js: string; out: string | null }[];

test("the worker address is rewritten or refused as the shared cases say", () => {
  assert.ok(cases.length >= 10);
  for (const c of cases) {
    if (c.out === null) assert.throws(() => rewriteWorkerConstructor(c.js, "blob:x"), /worker URL/, c.name);
    else assert.equal(rewriteWorkerConstructor(c.js, "blob:x"), c.out, c.name);
  }
});
