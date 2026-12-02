import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnimationPlan } from "@algoverse/core";
import { timelineFromPlan } from "./fromPlan";

function plan(overrides: Partial<AnimationPlan>): AnimationPlan {
  return {
    phases: [
      { id: "highlight", weight: 0.5 },
      { id: "action", weight: 0.3 },
      { id: "settle", weight: 0.2 },
    ],
    pulseIndices: [],
    pulseNodes: [],
    pulseEdges: [],
    swap: null,
    createIds: [],
    deleteIds: [],
    structureKeysChanged: [],
    focus: null,
    emphasizeOperation: "",
    highlightOnly: true,
    ...overrides,
  };
}

test("swap emits coordinated identity-preserving x tracks on both bars", () => {
  const spec = timelineFromPlan(plan({ swap: [1, 3], highlightOnly: false }));
  const moves = spec.tracks.filter((t) => t.property === "x");
  assert.equal(moves.length, 2);
  const a = moves.find((t) => t.target === "bar-1")!;
  const b = moves.find((t) => t.target === "bar-3")!;
  assert.ok(a && b);
  // Identity-preserving exchange: bar-1 travels to slot 3 and vice versa.
  assert.equal(a.from, 1);
  assert.equal(a.to, 3);
  assert.equal(b.from, 3);
  assert.equal(b.to, 1);
  assert.equal(a.phase, "action");
});

test("pulse indices produce emphasis up in highlight and release in settle", () => {
  const spec = timelineFromPlan(plan({ pulseIndices: [2] }));
  const up = spec.tracks.filter(
    (t) => t.target === "bar-2" && t.property === "scale" && t.phase === "highlight",
  );
  const down = spec.tracks.filter(
    (t) => t.target === "bar-2" && t.property === "scale" && t.phase === "settle",
  );
  assert.equal(up.length, 1);
  assert.equal(down.length, 1);
  assert.ok(Number(up[0].to) > 1);
  assert.equal(down[0].from, up[0].to);
  assert.equal(down[0].to, 1);
});

test("create entities enter with opacity and scale; delete entities exit", () => {
  const spec = timelineFromPlan(
    plan({
      createIds: ["n-a"],
      deleteIds: ["n-b"],
      highlightOnly: false,
    }),
  );
  const create = spec.tracks.filter((t) => t.target === "n-a");
  assert.ok(create.some((t) => t.property === "opacity" && Number(t.from) === 0 && Number(t.to) === 1));
  assert.ok(create.some((t) => t.property === "scale"));
  const del = spec.tracks.filter((t) => t.target === "n-b");
  assert.ok(del.some((t) => t.property === "opacity" && Number(t.from) === 1 && Number(t.to) === 0));
});

test("focus without swap emphasizes exactly one target", () => {
  const spec = timelineFromPlan(plan({ focus: { index: 4 } }));
  const focused = spec.tracks.filter((t) => t.target === "bar-4");
  assert.ok(focused.length >= 2);
});

test("focus does not double-emphasize during a swap step", () => {
  const spec = timelineFromPlan(plan({ swap: [0, 1], focus: { index: 0 }, highlightOnly: false }));
  const xTracks = spec.tracks.filter((t) => t.property === "x");
  assert.equal(xTracks.length, 2);
  // No extra scale tracks for the focus target beyond any pulses (none here).
  assert.equal(spec.tracks.filter((t) => t.target === "bar-0" && t.property === "scale").length, 0);
});

test("empty plan yields empty track list with fallback duration", () => {
  const spec = timelineFromPlan(plan({}), 0.5);
  assert.equal(spec.tracks.length, 0);
  assert.equal(spec.duration, 0.5);
});

test("tracks are deterministic and time-sane", () => {
  const p = plan({
    swap: [0, 2],
    pulseIndices: [1],
    createIds: ["n-x"],
    deleteIds: ["n-y"],
    focus: { entity: "n-z" },
    highlightOnly: false,
  });
  const s1 = timelineFromPlan(p);
  const s2 = timelineFromPlan(p);
  assert.deepEqual(s1, s2);
  for (const t of s1.tracks) {
    assert.ok(Number.isFinite(t.duration) && t.duration > 0, "positive duration");
    assert.ok(Number.isFinite(t.delay) && t.delay >= 0, "non-negative delay");
    assert.ok(t.delay + t.duration <= 0.65 + 1e-9, "within step budget");
  }
});
