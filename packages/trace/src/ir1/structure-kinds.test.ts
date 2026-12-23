/**
 * One program, one kind of picture, whatever its input: a graph is a graph on a cycle, on two
 * vertices and with no edge at all, and data that only looks like one is never drawn as one.
 * Each program of fixtures/kinds is recorded on several inputs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { analyse } from "./semantics";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../fixtures/kinds");
const GRAPHS = ["bfs-lists", "dfs-dict", "union-find", "walk-default", "walk-get", "bfs-lists-cpp", "bfs-lists-java", "dfs-cpp"];
const LOOKALIKES = ["anagrams", "buckets-built", "people-named", "people-numbered", "rows-summed", "seats-printed", "anagrams-cpp"];

const runs = readdirSync(dir).filter((f) => f.endsWith(".avtrace")).map((file) => {
  const [program, input] = file.split(".");
  return { file, program, input };
});

test("every recorded program is in one of the two lists", () => {
  assert.deepEqual([...new Set(runs.map((r) => r.program))].sort(), [...GRAPHS, ...LOOKALIKES].sort());
});

for (const { file, program, input } of runs) {
  const graph = GRAPHS.includes(program);
  test(`${program} on the ${input} input ${graph ? "is drawn as a graph" : "is never drawn as a graph or a tree"}`, () => {
    const stream = new IrStream();
    assert.ok(stream.pushText(readFileSync(resolve(dir, file), "utf8")), stream.problems.join("; "));
    const a = analyse(stream);
    const linked = (a.recognition?.structures ?? []).map((s) => s.kind).filter((k) => k === "graph" || k === "tree");
    const panels = (a.engine?.panels ?? []).map((p) => p.kind).filter((k) => k === "graph" || k === "tree");
    assert.deepEqual(linked, graph ? ["graph"] : []);
    assert.deepEqual(panels, graph ? ["graph"] : []);
  });
}
