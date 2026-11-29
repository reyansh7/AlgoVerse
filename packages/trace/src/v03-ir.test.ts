/**
 * Trace IR v0.3 — event vocabulary, version gating, outcome envelope, and the
 * reducer's reconstruction of control-flow state.
 *
 * The load-bearing property tested here is that v0.3 is *additive*: a v0.1 or
 * v0.2 document must reduce to exactly the frames it always did, and must not
 * acquire an `execution` block it never asked for.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  minVersionForEvent,
  parseTrace,
  reduceTrace,
  serializeTrace,
  TRACE_VERSION,
  TraceValidationError,
  type TraceDocument,
  type TraceEvent,
} from "./index";

function doc(
  events: unknown[],
  over: Record<string, unknown> = {},
  version = "0.3",
): string {
  return JSON.stringify({
    version,
    language: "python",
    algorithm: "v03_unit",
    metadata: { initial: { array: [1, 2, 3] } },
    events,
    ...over,
  });
}

const ev = (type: string, data: Record<string, unknown>, ts = 1) => ({
  type,
  timestamp: ts,
  data,
});

describe("v0.3 version constants", () => {
  it("latest version is 0.3", () => {
    assert.equal(TRACE_VERSION, "0.3");
  });

  it("maps each event type to the version that introduced it", () => {
    assert.equal(minVersionForEvent("assign"), "0.1");
    assert.equal(minVersionForEvent("struct"), "0.2");
    assert.equal(minVersionForEvent("loop.enter"), "0.3");
    assert.equal(minVersionForEvent("semantic"), "0.3");
  });
});

describe("v0.3 version gating", () => {
  it("accepts v0.3 events in a v0.3 document", () => {
    const parsed = parseTrace(
      doc([
        ev("program.start", {}),
        ev("loop.enter", { id: "L1", kind: "for" }),
        ev("loop.iteration", { id: "L1", n: 0 }),
        ev("branch", { taken: true, kind: "if", label: "x > 5" }),
        ev("loop.exit", { id: "L1", iterations: 1, reason: "normal" }),
        ev("program.end", { status: "success" }),
      ]),
    );
    assert.equal(parsed.events.length, 6);
  });

  it("rejects a v0.3 event inside a document that declares v0.2", () => {
    // Without this, a v0.3 producer could ship control-flow events under an
    // old version header and every older reader would drop them silently.
    assert.throws(
      () => parseTrace(doc([ev("loop.enter", { id: "L1" })], {}, "0.2")),
      (e: unknown) =>
        e instanceof TraceValidationError && /introduced in Trace IR v0.3/.test(e.message),
    );
  });

  it("rejects an outcome envelope on a v0.2 document", () => {
    assert.throws(
      () =>
        parseTrace(
          doc([ev("line", { line: 1 })], { outcome: { status: "success" } }, "0.2"),
        ),
      TraceValidationError,
    );
  });

  it("still accepts unmodified v0.1 and v0.2 documents", () => {
    assert.equal(parseTrace(doc([ev("line", { line: 1 })], {}, "0.1")).version, "0.1");
    assert.equal(
      parseTrace(doc([ev("struct", { name: "stack", value: [] })], {}, "0.2")).version,
      "0.2",
    );
  });
});

describe("v0.3 event validation", () => {
  it("requires branch.taken to be an observed boolean", () => {
    assert.throws(() => parseTrace(doc([ev("branch", {})])), TraceValidationError);
    assert.throws(
      () => parseTrace(doc([ev("branch", { taken: "yes" })])),
      TraceValidationError,
    );
  });

  it("requires loop events to carry a loop id", () => {
    assert.throws(() => parseTrace(doc([ev("loop.enter", {})])), TraceValidationError);
    assert.throws(() => parseTrace(doc([ev("loop.exit", { id: "" })])), TraceValidationError);
  });

  it("requires loop.iteration to carry a non-negative 0-based counter", () => {
    assert.throws(
      () => parseTrace(doc([ev("loop.iteration", { id: "L1" })])),
      TraceValidationError,
    );
    assert.throws(
      () => parseTrace(doc([ev("loop.iteration", { id: "L1", n: -1 })])),
      TraceValidationError,
    );
    assert.ok(parseTrace(doc([ev("loop.iteration", { id: "L1", n: 0 })])));
  });

  it("requires scope events to carry a scope id", () => {
    assert.throws(() => parseTrace(doc([ev("scope.enter", {})])), TraceValidationError);
  });

  it("requires a name on variable observation events", () => {
    assert.throws(() => parseTrace(doc([ev("variable.read", {})])), TraceValidationError);
    assert.throws(
      () => parseTrace(doc([ev("variable.delete", { name: "" })])),
      TraceValidationError,
    );
  });

  it("requires a non-empty op on semantic events and an array of targets", () => {
    assert.throws(() => parseTrace(doc([ev("semantic", { op: "" })])), TraceValidationError);
    assert.throws(
      () => parseTrace(doc([ev("semantic", { op: "swap", targets: 3 })])),
      TraceValidationError,
    );
    assert.ok(parseTrace(doc([ev("semantic", { op: "relax", targets: ["a", "b"] })])));
  });

  it("accepts an unknown semantic op as an opaque label", () => {
    // The whole point of `semantic` is extensibility: a consumer must not need
    // a code change to accept an op it has never seen.
    const parsed = parseTrace(doc([ev("semantic", { op: "quantum_entangle", targets: [0] })]));
    assert.equal((parsed.events[0] as TraceEvent & { data: { op: string } }).data.op, "quantum_entangle");
  });

  it("constrains error.kind to the structured failure taxonomy", () => {
    assert.throws(
      () => parseTrace(doc([ev("error", { kind: "oops", message: "x" })])),
      TraceValidationError,
    );
    assert.ok(parseTrace(doc([ev("error", { kind: "timeout", message: "exceeded 5s" })])));
  });
});

describe("v0.3 outcome envelope", () => {
  it("round-trips through serialize and parse", () => {
    const original = parseTrace(
      doc([ev("program.end", { status: "success" })], {
        outcome: { status: "success", durationMs: 12.5 },
      }),
    );
    const again = parseTrace(serializeTrace(original));
    assert.deepEqual(again.outcome, { status: "success", durationMs: 12.5 });
  });

  it("requires an error description when the status is not success", () => {
    assert.throws(
      () => parseTrace(doc([ev("line", { line: 1 })], { outcome: { status: "timeout" } })),
      (e: unknown) => e instanceof TraceValidationError && /requires outcome.error/.test(e.message),
    );
  });

  it("carries a structured failure with its source span", () => {
    const parsed = parseTrace(
      doc([ev("line", { line: 4 })], {
        outcome: {
          status: "runtime_error",
          error: {
            kind: "runtime_error",
            name: "ZeroDivisionError",
            message: "division by zero",
            source: { path: "m.py", line: 4, column: 8 },
            atEvent: 0,
          },
        },
      }),
    );
    assert.equal(parsed.outcome?.error?.name, "ZeroDivisionError");
    assert.equal(parsed.outcome?.error?.source?.line, 4);
    assert.equal(parsed.outcome?.error?.atEvent, 0);
  });

  it("rejects an atEvent that is not an index", () => {
    assert.throws(
      () =>
        parseTrace(
          doc([ev("line", { line: 1 })], {
            outcome: {
              status: "runtime_error",
              error: { kind: "runtime_error", message: "x", atEvent: -1 },
            },
          }),
        ),
      TraceValidationError,
    );
  });
});

describe("v0.3 bootstrap relaxation", () => {
  it("allows a scalar-only program to declare no structures", () => {
    // `x = 10; if x > 5: x += 2` has no array. Demanding one would force the
    // producer to fabricate a structure the program never had.
    const parsed = parseTrace(
      JSON.stringify({
        version: "0.3",
        language: "python",
        algorithm: "scalar_only",
        metadata: { initial: {} },
        events: [ev("assign", { name: "x", value: 10 }), ev("branch", { taken: true })],
      }),
    );
    assert.equal(parsed.events.length, 2);
  });

  it("still requires at least one structure at v0.2", () => {
    assert.throws(
      () =>
        parseTrace(
          JSON.stringify({
            version: "0.2",
            language: "python",
            algorithm: "scalar_only",
            metadata: { initial: {} },
            events: [],
          }),
        ),
      TraceValidationError,
    );
  });
});

describe("reducer: control-flow reconstruction", () => {
  const reduce = (events: unknown[], over?: Record<string, unknown>) =>
    reduceTrace(parseTrace(doc(events, over)) as TraceDocument);

  it("tracks open loops and the current iteration", () => {
    const frames = reduce([
      ev("loop.enter", { id: "L1", kind: "for", label: "i in range(3)" }),
      ev("loop.iteration", { id: "L1", n: 0 }),
      ev("loop.iteration", { id: "L1", n: 1 }),
      ev("loop.exit", { id: "L1", iterations: 2, reason: "normal" }),
    ]);
    assert.deepEqual(frames[0]!.execution?.loops, [
      { id: "L1", kind: "for", label: "i in range(3)", iteration: -1 },
    ]);
    assert.equal(frames[1]!.execution?.loops[0]?.iteration, 0);
    assert.equal(frames[2]!.execution?.loops[0]?.iteration, 1);
    assert.deepEqual(frames[3]!.execution?.loops, []);
  });

  it("nests loops outermost-first and unwinds them independently", () => {
    const frames = reduce([
      ev("loop.enter", { id: "outer" }),
      ev("loop.enter", { id: "inner" }),
      ev("loop.iteration", { id: "inner", n: 2 }),
      ev("loop.exit", { id: "inner" }),
    ]);
    assert.deepEqual(
      frames[2]!.execution?.loops.map((l) => [l.id, l.iteration]),
      [["outer", -1], ["inner", 2]],
    );
    assert.deepEqual(frames[3]!.execution?.loops.map((l) => l.id), ["outer"]);
  });

  it("records the observed branch outcome rather than a guess", () => {
    const frames = reduce([ev("branch", { taken: false, kind: "if", label: "n <= 1" })]);
    assert.deepEqual(frames[0]!.execution?.branch, {
      taken: false,
      kind: "if",
      label: "n <= 1",
    });
    assert.match(frames[0]!.description, /false/);
  });

  it("tracks lexical scopes separately from the call stack", () => {
    const frames = reduce([
      ev("call", { frame: "fact" }),
      ev("scope.enter", { id: "s1", kind: "function", name: "fact" }),
      ev("scope.enter", { id: "s2", kind: "block" }),
      ev("scope.exit", { id: "s2" }),
    ]);
    assert.deepEqual(frames[2]!.execution?.scopes.map((s) => s.id), ["s1", "s2"]);
    assert.deepEqual(frames[3]!.execution?.scopes.map((s) => s.id), ["s1"]);
    assert.deepEqual(frames[3]!.callStack, ["fact"]);
  });

  it("removes a binding on variable.delete", () => {
    const frames = reduce([
      ev("assign", { name: "x", value: 1 }),
      ev("variable.delete", { name: "x" }),
    ]);
    assert.equal(frames[0]!.variables.x, 1);
    assert.ok(!("x" in frames[1]!.variables));
  });

  it("treats variable.read as an observation with no state change", () => {
    const frames = reduce([
      ev("assign", { name: "x", value: 1 }),
      ev("variable.read", { name: "x", value: 1 }),
    ]);
    assert.deepEqual(frames[1]!.variables, frames[0]!.variables);
  });

  it("highlights an index.read without mutating the array", () => {
    const frames = reduce([ev("index.read", { i: 1, value: 2 })]);
    assert.deepEqual(frames[0]!.structures.array, [1, 2, 3]);
    assert.deepEqual(frames[0]!.highlights.indices, [1]);
  });

  it("does not let a semantic annotation move data", () => {
    // A semantic "swap" is a label. The producer must also emit the real swap;
    // otherwise the reducer would be inventing a transition it never observed.
    const frames = reduce([ev("semantic", { op: "swap", targets: [0, 2] })]);
    assert.deepEqual(frames[0]!.structures.array, [1, 2, 3]);
    assert.deepEqual(frames[0]!.highlights.indices, [0, 2]);
  });

  it("records a structured error and preserves the frames before it", () => {
    const frames = reduce([
      ev("assign", { name: "x", value: 1 }),
      ev("error", {
        kind: "runtime_error",
        name: "ZeroDivisionError",
        message: "division by zero",
        stack: ["main", "divide"],
      }),
    ]);
    assert.equal(frames.length, 2);
    assert.equal(frames[0]!.variables.x, 1);
    assert.equal(frames[1]!.execution?.status, "runtime_error");
    assert.equal(frames[1]!.execution?.error?.name, "ZeroDivisionError");
    assert.deepEqual(frames[1]!.callStack, ["main", "divide"]);
  });

  it("marks terminal status from program.end", () => {
    const frames = reduce([ev("program.start", {}), ev("program.end", { status: "success" })]);
    assert.equal(frames[0]!.execution?.status, undefined);
    assert.equal(frames[1]!.execution?.status, "success");
  });
});

describe("reducer: v0.2 documents are untouched by v0.3", () => {
  it("omits the execution block entirely when no v0.3 event occurs", () => {
    const frames = reduceTrace(
      parseTrace(
        doc([ev("write", { i: 0, value: 9 }), ev("compare", { i: 0, j: 1 })], {}, "0.2"),
      ) as TraceDocument,
    );
    for (const f of frames) {
      assert.equal(f.execution, undefined);
      assert.ok(!("execution" in f), "execution key must be absent, not undefined");
    }
  });
});
