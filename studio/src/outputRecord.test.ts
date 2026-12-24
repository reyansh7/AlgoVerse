/** The same cases are run by sdk/python/tests/test_output_record.py: what it writes is what is shown. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { IrEvent } from "@ir1/types";
import { outputOf } from "./session";

const cases = JSON.parse(readFileSync(new URL("../../packages/trace/fixtures/output-cases.json", import.meta.url), "utf8")) as { name: string; fields: object[]; view: object[] }[];

test("the recorder's output record is shown as the shared cases say", () => {
  assert.ok(cases.length >= 5);
  for (const c of cases) {
    const events = c.fields.map((fields, seq) => ({ seq, k: "x-io", t: seq, p: "observed", ...fields }) as unknown as IrEvent);
    // Absent and undefined mean the same to the panel.
    assert.deepEqual(JSON.parse(JSON.stringify(outputOf(events))), c.view, c.name);
  }
});
