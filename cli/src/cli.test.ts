/**
 * CLI inspect / verify helpers — no Python spawn, no browser.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrace } from "@algoverse/trace";
import { inspectTrace, verifyTrace } from "./run";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = join(
  __dirname,
  "../../packages/trace/fixtures/bubble.trace.json",
);

describe("algoverse inspect/verify", () => {
  it("inspects a saved fixture without executing source", () => {
    const json = readFileSync(fixture, "utf8");
    const doc = parseTrace(json);
    const report = inspectTrace(doc, fixture);
    assert.match(report, /version:/);
    assert.match(report, /events:/);
    assert.doesNotMatch(report, /bubble sort pass/i);
  });

  it("verifies reduceTrace and TraceReplay agree", () => {
    const json = readFileSync(fixture, "utf8");
    const doc = parseTrace(json);
    const result = verifyTrace(doc);
    assert.equal(result.ok, true, result.message);
  });
});
