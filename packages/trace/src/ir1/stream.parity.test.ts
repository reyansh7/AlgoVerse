/** The same cases are run by sdk/python/tests/test_invalid_recordings.py: `algoverse inspect` must agree with Studio. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";

const cases = JSON.parse(readFileSync(new URL("../../fixtures/stream-cases.json", import.meta.url), "utf8")) as { name: string; text: string; valid: boolean }[];

test("a recording is read or refused as the shared cases say", () => {
  assert.ok(cases.length >= 20);
  for (const c of cases) {
    const stream = new IrStream();
    stream.pushText(c.text);
    assert.equal(stream.problems.length === 0, c.valid, `${c.name}: ${stream.problems.join("; ")}`);
  }
});
