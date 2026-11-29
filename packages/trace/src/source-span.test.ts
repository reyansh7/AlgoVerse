/**
 * Validation of the optional per-event `source` span.
 *
 * The span type shipped with v0.2 but was never validated, so no producer
 * could depend on its shape. Enforcing it is a prerequisite for column-accurate
 * source mapping once Python instrumentation moves to AST rewriting.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTrace, serializeTrace, TraceValidationError } from "./index";

function docWith(source: unknown): string {
  return JSON.stringify({
    version: "0.2",
    language: "python",
    algorithm: "span_unit",
    metadata: { initial: { array: [1, 2] } },
    events: [{ type: "line", timestamp: 1, data: { line: 3 }, source }],
  });
}

describe("event.source span validation", () => {
  it("accepts a well-formed span and round-trips it", () => {
    const span = { path: "main.py", line: 3, column: 4, endLine: 3, endColumn: 19 };
    const doc = parseTrace(docWith(span));
    assert.deepEqual(doc.events[0]!.source, span);
    assert.deepEqual(parseTrace(serializeTrace(doc)).events[0]!.source, span);
  });

  it("accepts a partial span", () => {
    const doc = parseTrace(docWith({ line: 7 }));
    assert.deepEqual(doc.events[0]!.source, { line: 7 });
  });

  it("accepts an absent span", () => {
    const doc = parseTrace(docWith(undefined));
    assert.equal(doc.events[0]!.source, undefined);
  });

  it("rejects a non-object span", () => {
    assert.throws(() => parseTrace(docWith("main.py:3")), TraceValidationError);
  });

  it("rejects a non-string path", () => {
    assert.throws(() => parseTrace(docWith({ path: 3 })), /source\.path/);
  });

  it("rejects non-integer and negative positions", () => {
    assert.throws(() => parseTrace(docWith({ line: 1.5 })), /source\.line/);
    assert.throws(() => parseTrace(docWith({ column: -1 })), /source\.column/);
  });

  it("rejects an end position that precedes its start", () => {
    assert.throws(
      () => parseTrace(docWith({ line: 9, endLine: 4 })),
      /endLine must not precede/,
    );
    assert.throws(
      () => parseTrace(docWith({ line: 3, endLine: 3, column: 20, endColumn: 4 })),
      /endColumn must not precede/,
    );
  });

  it("allows endColumn < column when the span crosses lines", () => {
    const span = { line: 3, endLine: 5, column: 20, endColumn: 4 };
    assert.deepEqual(parseTrace(docWith(span)).events[0]!.source, span);
  });
});
