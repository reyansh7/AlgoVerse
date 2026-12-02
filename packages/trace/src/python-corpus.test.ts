/**
 * The cross-language gate: traces recorded from real instrumented Python.
 *
 * Every other test in this package feeds the reducer documents this package
 * wrote. These are the ones the Python SDK actually produced by running
 * ordinary programs — the only evidence that the two halves agree.
 *
 * The assertions are uniform by design. Nothing here may look at a document's
 * `algorithm` field: the whole claim under test is that one reducer handles
 * sorting, graphs, trees and DP without knowing which is which. A per-program
 * expectation table would quietly repeal that claim.
 *
 * Regenerate the corpus with: python scripts/gen-corpus-traces.py
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrace, reduceTrace, TraceReplay } from "./index";
import type { TraceDocument } from "./schema";

const corpusDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../conformance/python",
);

const corpus = existsSync(corpusDir)
  ? readdirSync(corpusDir)
      .filter((f) => f.endsWith(".trace.json"))
      .sort()
      .map((f) => ({
        name: f,
        raw: readFileSync(join(corpusDir, f), "utf8"),
      }))
  : [];

describe("Python corpus — the TS side accepts what Python emits", () => {
  it("has a corpus to check", () => {
    assert.ok(
      corpus.length >= 10,
      `expected the recorded Python corpus in ${corpusDir}; ` +
        "run: python scripts/gen-corpus-traces.py",
    );
  });

  for (const { name, raw } of corpus) {
    describe(name, () => {
      const doc = parseTrace(raw) as TraceDocument;

      it("parses as a v0.3 document", () => {
        assert.equal(doc.version, "0.3");
        assert.ok(doc.events.length > 0);
      });

      it("reduces to exactly one frame per event", () => {
        const frames = reduceTrace(doc);
        assert.equal(frames.length, doc.events.length);
      });

      it("replays identically to eager reduction", () => {
        const eager = reduceTrace(doc);
        const replay = new TraceReplay(doc, { checkpointInterval: 3 });
        assert.equal(replay.length, eager.length);
        for (let i = 0; i < eager.length; i++) {
          assert.deepEqual(replay.frameAt(i), eager[i], `frame ${i}`);
        }
      });

      it("seeks backwards to the same frames it produced forwards", () => {
        const eager = reduceTrace(doc);
        const replay = new TraceReplay(doc, { checkpointInterval: 3 });
        for (let i = eager.length - 1; i >= 0; i--) {
          assert.deepEqual(replay.frameAt(i), eager[i], `frame ${i}`);
        }
      });

      it("closes every loop and scope it opened", () => {
        const final = reduceTrace(doc).at(-1)!;
        // A leaked loop or scope means the reducer lost a pairing, which would
        // show up in the player as a call stack that never unwinds.
        assert.deepEqual(final.execution?.loops ?? [], []);
        assert.deepEqual(final.execution?.scopes ?? [], []);
      });

      it("never regresses the step counter", () => {
        const frames = reduceTrace(doc);
        for (let i = 1; i < frames.length; i++) {
          assert.ok(
            frames[i].step >= frames[i - 1].step,
            `step went backwards at frame ${i}`,
          );
        }
      });

      it("keeps every frame JSON-serializable", () => {
        // The player persists frames; a non-serializable value would only
        // surface at save time in the browser.
        const frames = reduceTrace(doc);
        assert.doesNotThrow(() => JSON.stringify(frames));
      });
    });
  }
});

describe("Python corpus — control flow actually survives the round trip", () => {
  it("records observed branch outcomes, not assumed ones", () => {
    // Somewhere in a corpus this size both outcomes must occur; if every
    // branch were `true` the instrumentation would be recording the source,
    // not the run.
    const outcomes = new Set<boolean>();
    for (const { raw } of corpus) {
      const doc = parseTrace(raw) as TraceDocument;
      for (const event of doc.events) {
        if (event.type === "branch") {
          outcomes.add(Boolean((event.data as { taken?: boolean }).taken));
        }
      }
    }
    assert.deepEqual([...outcomes].sort(), [false, true]);
  });

  it("gives every control-flow event a source line", () => {
    const controlFlow = new Set([
      "branch",
      "loop.enter",
      "loop.iteration",
      "loop.exit",
      "break",
      "continue",
      "scope.enter",
      "scope.exit",
    ]);
    for (const { name, raw } of corpus) {
      const doc = parseTrace(raw) as TraceDocument;
      for (const event of doc.events) {
        if (controlFlow.has(event.type)) {
          assert.equal(
            typeof event.line,
            "number",
            `${name}: ${event.type} has no line`,
          );
        }
      }
    }
  });

  it("tracks loop depth greater than one somewhere in the corpus", () => {
    // Nested loops are where a naive reducer flattens state; prove at least
    // one document exercises that path.
    let maxDepth = 0;
    for (const { raw } of corpus) {
      const doc = parseTrace(raw) as TraceDocument;
      for (const frame of reduceTrace(doc)) {
        maxDepth = Math.max(maxDepth, frame.execution?.loops?.length ?? 0);
      }
    }
    assert.ok(maxDepth >= 2, `deepest loop nesting seen was ${maxDepth}`);
  });

  it("tracks recursive scope depth somewhere in the corpus", () => {
    let maxDepth = 0;
    for (const { raw } of corpus) {
      const doc = parseTrace(raw) as TraceDocument;
      for (const frame of reduceTrace(doc)) {
        maxDepth = Math.max(maxDepth, frame.execution?.scopes?.length ?? 0);
      }
    }
    assert.ok(maxDepth >= 2, `deepest scope nesting seen was ${maxDepth}`);
  });
});
