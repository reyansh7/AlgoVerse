/**
 * Golden bubble_sort.trace.json round-trip + reduce tests.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  parseTrace,
  serializeTrace,
  reduceTrace,
  TracePlayer,
  TraceRecorder,
  validateTrace,
  TraceValidationError,
} from "./index";

const __dirname = dirname(fileURLToPath(import.meta.url));
const goldenPath = join(__dirname, "../fixtures/bubble.trace.json");

describe("@algoverse/trace", () => {
  it("parses and validates the golden bubble trace", () => {
    const json = readFileSync(goldenPath, "utf8");
    const doc = parseTrace(json);
    assert.equal(doc.version, "0.1");
    assert.equal(doc.algorithm, "bubble_sort");
    assert.equal(doc.language, "python");
    assert.ok(doc.events.length > 0);
    assert.deepEqual(doc.metadata.initial.array, [5, 1, 4, 2]);
  });

  it("round-trips serialize → parse", () => {
    const json = readFileSync(goldenPath, "utf8");
    const doc = parseTrace(json);
    const again = parseTrace(serializeTrace(doc));
    assert.equal(again.events.length, doc.events.length);
    assert.equal(again.algorithm, doc.algorithm);
  });

  it("reduces to one frame per event with a sorted final array", () => {
    const doc = parseTrace(readFileSync(goldenPath, "utf8"));
    const frames = reduceTrace(doc);
    assert.equal(frames.length, doc.events.length);

    const last = frames[frames.length - 1];
    assert.deepEqual(last.structures.array, [1, 2, 4, 5]);
    assert.equal(last.operation, "return");
    assert.deepEqual(last.variables.result, [1, 2, 4, 5]);
  });

  it("TracePlayer seeks and steps", () => {
    const doc = parseTrace(readFileSync(goldenPath, "utf8"));
    const player = new TracePlayer();
    player.load(doc);
    assert.equal(player.length, doc.events.length);
    assert.equal(player.index, 0);

    player.next();
    assert.equal(player.index, 1);
    player.seek(player.length - 1);
    assert.deepEqual(player.currentFrame?.structures.array, [1, 2, 4, 5]);
    player.previous();
    assert.equal(player.index, player.length - 2);
  });

  it("TraceRecorder builds a valid minimal sort trace via metadata.initial", () => {
    const r = new TraceRecorder({
      algorithm: "demo_sort",
      language: "typescript",
      metadata: { initial: { array: [3, 1] } },
    });
    r.assign("array", [3, 1]);
    r.compare(0, 1, { values: [3, 1] });
    r.swap(0, 1);
    r.assign("array", [1, 3]);
    r.return("demo_sort", { value: [1, 3] });
    const doc = validateTrace(r.toDocument());
    const frames = reduceTrace(doc);
    assert.deepEqual(frames[0].structures.array, [3, 1]);
    assert.deepEqual(frames[frames.length - 1].structures.array, [1, 3]);
    assert.deepEqual(frames[frames.length - 1].variables.array, [1, 3]);
  });

  it("rejects traces without metadata.initial bootstrap with a fix hint", () => {
    assert.throws(
      () =>
        validateTrace({
          version: "0.1",
          language: "python",
          algorithm: "x",
          events: [{ type: "line", timestamp: 1, data: { line: 1 } }],
        }),
      (err: unknown) =>
        err instanceof TraceValidationError &&
        err.path === "metadata.initial" &&
        err.message.includes("metadata.initial.array"),
    );
  });

  it("rejects assign-only array seeding (assign does not bootstrap structures)", () => {
    assert.throws(
      () =>
        validateTrace({
          version: "0.1",
          language: "python",
          algorithm: "x",
          events: [
            {
              type: "assign",
              timestamp: 1,
              data: { name: "array", value: [1, 2] },
            },
          ],
        }),
      TraceValidationError,
    );
  });

  it("assign never mutates structures.array", () => {
    const doc = validateTrace({
      version: "0.1",
      language: "typescript",
      algorithm: "demo",
      metadata: { initial: { array: [1, 2] } },
      events: [
        {
          type: "assign",
          timestamp: 1,
          data: { name: "array", value: [9, 9] },
        },
      ],
    });
    const frames = reduceTrace(doc);
    assert.deepEqual(frames[0].structures.array, [1, 2]);
    assert.deepEqual(frames[0].variables.array, [9, 9]);
  });

  it("swap mutates structures but not variables", () => {
    const doc = validateTrace({
      version: "0.1",
      language: "typescript",
      algorithm: "demo",
      metadata: { initial: { array: [2, 1] } },
      events: [
        { type: "assign", timestamp: 1, data: { name: "array", value: [2, 1] } },
        { type: "swap", timestamp: 2, data: { i: 0, j: 1 } },
      ],
    });
    const frames = reduceTrace(doc);
    const afterSwap = frames[1];
    assert.deepEqual(afterSwap.structures.array, [1, 2]);
    assert.deepEqual(afterSwap.variables.array, [2, 1]);
  });

  it("swap/write keep dual dense vectors (array + heap) synchronized", () => {
    const doc = validateTrace({
      version: "0.2",
      language: "python",
      algorithm: "demo",
      metadata: {
        initial: { array: [2, 1, 3], heap: [2, 1, 3] },
        presentation: {
          primaryStructure: "heap",
          views: ["heap", "array", "output"],
        },
      },
      events: [
        { type: "swap", timestamp: 1, data: { i: 0, j: 1 } },
        { type: "write", timestamp: 2, data: { i: 2, value: 9 } },
        {
          type: "return",
          timestamp: 3,
          data: { frame: "demo", value: [1, 2, 9] },
        },
      ],
    });
    const frames = reduceTrace(doc);
    assert.deepEqual(frames[0].structures.array, [1, 2, 3]);
    assert.deepEqual(frames[0].structures.heap, [1, 2, 3]);
    assert.deepEqual(frames[1].structures.array, [1, 2, 9]);
    assert.deepEqual(frames[1].structures.heap, [1, 2, 9]);
    assert.deepEqual(frames[2].structures.output, [1, 2, 9]);
  });

  it("write mutates structures.array while assign does not", () => {
    const r = new TraceRecorder({
      algorithm: "demo",
      metadata: { initial: { array: [0, 0, 0] } },
    });
    r.assign("array", [9, 9, 9]);
    r.write(1, 7);
    const doc = validateTrace(r.toDocument());
    const frames = reduceTrace(doc);
    assert.deepEqual(frames[0].structures.array, [0, 0, 0]);
    assert.deepEqual(frames[0].variables.array, [9, 9, 9]);
    assert.deepEqual(frames[1].structures.array, [0, 7, 0]);
    assert.equal(frames[1].highlights.indexKinds?.[1], "write");
  });

  it("compare kinds override default dual-comparing highlights", () => {
    const doc = validateTrace({
      version: "0.1",
      language: "typescript",
      algorithm: "selection_sort",
      metadata: { initial: { array: [5, 4] } },
      events: [
        {
          type: "compare",
          timestamp: 1,
          data: {
            i: 1,
            j: 0,
            values: [4, 5],
            kinds: { "1": "comparing", "0": "minimum" },
          },
        },
      ],
    });
    const frames = reduceTrace(doc);
    assert.equal(frames[0].highlights.indexKinds?.[1], "comparing");
    assert.equal(frames[0].highlights.indexKinds?.[0], "minimum");
  });

  it("accepts Trace IR v0.2 graph + tree fixtures", () => {
    const graphPath = join(__dirname, "../fixtures/graph-bfs.trace.json");
    const treePath = join(__dirname, "../fixtures/tree-insert.trace.json");
    const graph = validateTrace(JSON.parse(readFileSync(graphPath, "utf8")));
    const tree = validateTrace(JSON.parse(readFileSync(treePath, "utf8")));
    assert.equal(graph.version, "0.2");
    assert.equal(tree.version, "0.2");
    const gFrames = reduceTrace(graph);
    const tFrames = reduceTrace(tree);
    assert.ok(gFrames.length >= 3);
    assert.ok(gFrames.some((f) => f.focus?.entity === "A"));
    assert.ok(tFrames.at(-1)?.structures.tree?.nodes.some((n) => n.id === "n2"));
  });

  it("v0.2 struct and focus events update frames", () => {
    const r = new TraceRecorder({
      algorithm: "queue_demo",
      version: "0.2",
      metadata: { initial: { queue: [] } },
    });
    r.struct("queue", [1, 2]);
    r.focus({ index: 0, structure: "queue" });
    const frames = reduceTrace(validateTrace(r.toDocument()));
    assert.deepEqual(frames[0].structures.queue, [1, 2]);
    assert.equal(frames[1].focus?.index, 0);
  });

  it("preserves source.locations through parse/serialize", () => {
    const raw = {
      version: "0.2",
      language: "python",
      algorithm: "loc_demo",
      source: {
        path: "demo.py",
        code: "x = 1",
        locations: [{ path: "demo.py", line: 1, column: 0, endLine: 1, endColumn: 5 }],
      },
      metadata: { initial: { array: [1] } },
      events: [{ type: "assign", timestamp: 1, data: { name: "x", value: 1 } }],
    };
    const doc = validateTrace(raw);
    assert.equal(doc.source?.locations?.[0]?.line, 1);
    const again = parseTrace(serializeTrace(doc));
    assert.deepEqual(again.source?.locations, doc.source?.locations);
  });
});
