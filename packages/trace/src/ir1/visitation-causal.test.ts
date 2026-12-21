/**
 * A vertex is visited when the walk itself marked it: a frame that had taken a vertex (called with it, or
 * removed it from a work list) wrote it or a neighbour, or the mark was made as the vertex was queued.
 * A table of data about the vertices, written after the graph was built or while it was being built, is
 * not a walk. The programs are generic; the expectations are what each program does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { interpretGraph } from "./engine/graphModel";

function visitedIn(name: string): { visited: string[]; labels: Map<string, string> } {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), `../../fixtures/regress/${name}.avtrace`);
  const stream = new IrStream();
  assert.ok(stream.pushText(readFileSync(file, "utf8")), stream.problems.join("; "));
  const a = analyse(stream);
  const engine = engineOf(a)!;
  assert.ok(a.graph, `${name}: a graph is recognised`);
  const labels = new Map(a.graph.nodes.map((n) => [n.key, n.label]));
  const visited = new Set<string>();
  for (let i = 0; i < engine.steps.length; i++) {
    for (const m of engine.sceneAt(i).marks) {
      if (m.kind === "circle" && m.id.startsWith("g:") && m.role === "visited") visited.add(labels.get(m.id.split(":").slice(2).join(":")) ?? m.id);
    }
  }
  return { visited: [...visited].sort(), labels };
}

test("flags about the vertices, written after the graph was built, are not a walk", () => {
  // BFS from 0 reaches 0, 1, 2, 3. `cats` raises flags for 2 and 4 after the graph exists, with no walk
  // behind them: 4 is not reachable and must never read as visited.
  const { visited } = visitedIn("causal-unrelated-flags");
  assert.deepEqual(visited, ["0", "1", "2", "3"]);
});

test("a walk made while the graph is still being built is a walk, and a table written after it is not", () => {
  // dfs(0) runs when only 0-1 exists; rows grow afterwards, and `weight[3] = 1` is data.
  const { visited } = visitedIn("causal-interleaved");
  assert.deepEqual(visited, ["0", "1"]);
});

test("a graph is directed or not for the whole run: a half-written row does not change its ids", () => {
  const rows = (edges: [string, string][]) => ({ keys: ["i:1", "i:2"], labels: new Map([["i:1", "1"], ["i:2", "2"]]), edges: edges as [string, string][] });
  // Mid-run only 1>2 is written, the run ends with both ends written: undirected, the id is 1|2 throughout.
  const whole = interpretGraph(rows([["i:1", "i:2"], ["i:2", "i:1"]]), "rows");
  assert.equal(whole.directed, false);
  const mid = interpretGraph(rows([["i:1", "i:2"]]), "rows", whole);
  assert.equal(mid.directed, false);
  assert.deepEqual(mid.edges.map((e) => e.id), ["i:1|i:2"]);
  // And a directed run stays directed where, for a moment, both ends are written.
  const directed = interpretGraph(rows([["i:1", "i:2"]]), "rows");
  assert.equal(directed.directed, true);
  const both = interpretGraph(rows([["i:1", "i:2"], ["i:2", "i:1"]]), "rows", directed);
  assert.equal(both.directed, true);
  assert.deepEqual(both.edges.map((e) => e.id).sort(), ["i:1>i:2", "i:2>i:1"]);
});

test("vertices with no edge are a graph when a walk takes them from a work list; empty buckets are not", () => {
  const read = (name: string) => {
    const file = resolve(dirname(fileURLToPath(import.meta.url)), `../../fixtures/regress/${name}.avtrace`);
    const stream = new IrStream();
    assert.ok(stream.pushText(readFileSync(file, "utf8")), stream.problems.join("; "));
    return analyse(stream).graph;
  };
  const alone = read("graph-no-edges");
  assert.ok(alone, "n empty rows, a table written per vertex, and a work list emptied of vertex numbers");
  assert.deepEqual(alone.nodes.map((n) => n.label), ["0", "1", "2"]);
  assert.deepEqual(alone.logical, []);
  assert.ok(alone.uncertain?.some((u) => u.includes("no edge")), "it says that no edge is written");
  assert.equal(read("empty-buckets"), undefined, "rows that stay empty with no walk are not a graph");
});

test("a weighted directed multigraph is read as the program wrote it: ends, direction, repeats, weights, a loop, an isolated vertex", () => {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../fixtures/regress/graph-weighted-multi.avtrace");
  const stream = new IrStream();
  assert.ok(stream.pushText(readFileSync(file, "utf8")), stream.problems.join("; "));
  const graph = analyse(stream).graph!;
  assert.equal(graph.directed, true);
  assert.deepEqual(graph.nodes.map((n) => n.label), ["0", "1", "2", "3", "4"], "vertex 4 has no edge and is kept; vertex 0 has one");
  const want = [["0", "1", 2, ["4", "7"]], ["1", "2", 1, ["3"]], ["2", "2", 1, ["9"]], ["3", "0", 1, ["1"]]];
  const label = new Map(graph.nodes.map((n) => [n.key, n.label]));
  assert.deepEqual((graph.logical ?? []).map((e) => [label.get(e.a), label.get(e.b), e.times, e.weights]), want);
});
