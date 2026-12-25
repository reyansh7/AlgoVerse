/** Vertices of a drawn graph never cover one another, however small the panel. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutGraph, layoutGraphLayers } from "./engine/layout";

test("no two vertices overlap, linked or not", () => {
  const overlapping: string[] = [];
  for (const [w, h] of [[1000, 560], [600, 300], [480, 220], [1000, 180]])
    for (const n of [6, 12, 20, 30, 50])
      for (const linked of [0, 2, 3, 8]) {
        if (linked > n) continue;
        const keys = Array.from({ length: n }, (_, i) => String(i));
        const edges = Array.from({ length: Math.max(0, linked - 1) }, (_, i): [string, string] => [keys[i], keys[i + 1]]);
        const graph = { keys, labels: new Map(keys.map((k) => [k, k])), edges, pos: layoutGraphLayers(keys, edges), directed: false };
        type Args = Parameters<typeof layoutGraph>;
        const marks = layoutGraph({ panel: "p" } as Args[0], 1, graph as unknown as Args[2], new Map(), { x: 0, y: 0, w, h })
          .filter((m) => m.kind === "circle");
        assert.equal(marks.length, n);
        const hit = marks.some((a, i) => marks.slice(i + 1).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < a.w));
        if (hit) overlapping.push(`${w}x${h} n=${n} linked=${linked}`);
      }
  assert.deepEqual(overlapping, []);
});
