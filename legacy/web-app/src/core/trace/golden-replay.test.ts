/**
 * Determinism goldens: reduceTrace → frameToExecutionState → planAnimation.
 * Update with UPDATE_GOLDENS=1 when a change is intentional.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrace, reduceTrace, type TraceDocument } from "@/core/trace";
import { frameToExecutionState } from "@/engine/state";
import { diffStates } from "@/core/animation/diff";
import { planAnimation } from "@/core/animation/orchestrator";

// legacy/web-app/src/core/trace -> repository root (the app was archived two levels deeper)
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../../../");
const fixturesDir = join(root, "packages/trace/fixtures");
const goldensDir = join(root, "packages/trace/conformance/goldens/replay");

export function replaySnapshot(doc: TraceDocument) {
  const frames = reduceTrace(doc);
  return frames.map((frame, i) => {
    const curr = frameToExecutionState(frame);
    const prev = i > 0 ? frameToExecutionState(frames[i - 1] ?? null) : null;
    const plan = planAnimation(diffStates(prev, curr!));
    return {
      step: curr!.step,
      operation: curr!.operation,
      array: curr!.structures.array ?? null,
      heap: curr!.structures.heap ?? null,
      queue: curr!.structures.queue ?? null,
      graphNodes: curr!.structures.graph?.nodes.map((n) => n.id) ?? null,
      highlights: curr!.highlights,
      callStack: curr!.callStack,
      plan: {
        phases: plan.phases.map((p) => p.id),
        swap: plan.swap,
        pulseIndices: plan.pulseIndices,
        emphasizeOperation: plan.emphasizeOperation,
      },
    };
  });
}

describe("golden replay pipeline", () => {
  const files = readdirSync(fixturesDir).filter((f) => f.endsWith(".trace.json"));
  assert.ok(files.length >= 5, "expected core fixtures including heap/search/sort/bfs");

  for (const file of files) {
    it(`matches committed golden for ${file}`, () => {
      const doc = parseTrace(readFileSync(join(fixturesDir, file), "utf8"));
      const actual = replaySnapshot(doc);
      const goldenPath = join(goldensDir, file.replace(/\.trace\.json$/, ".replay.json"));
      if (process.env.UPDATE_GOLDENS === "1") {
        mkdirSync(goldensDir, { recursive: true });
        writeFileSync(goldenPath, `${JSON.stringify(actual, null, 2)}\n`);
        return;
      }
      const expected = JSON.parse(readFileSync(goldenPath, "utf8"));
      assert.deepEqual(actual, expected);
    });
  }
});
