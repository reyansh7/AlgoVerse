/** The same cases are run by sdk/python/tests/test_classify_parity.py: the HTML export must agree with Studio. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyTrace } from "./classify";

const cases = JSON.parse(readFileSync(new URL("../../fixtures/classify-cases.json", import.meta.url), "utf8")) as { name: string; text: string; kind: string }[];

test("recordings are classified as the shared cases say", () => {
  assert.ok(cases.length >= 10);
  for (const c of cases) assert.equal(classifyTrace(c.text).kind, c.kind, c.name);
});
