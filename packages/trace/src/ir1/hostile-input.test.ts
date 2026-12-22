import test from "node:test";
import assert from "node:assert/strict";
import { IrStream } from "./stream";
import { discoverWindows, inclusiveWindows, walkedFields } from "./cursors";
import { recordsAreEdges, rowsAreNeighbours, rowsAreWalked } from "./graph-evidence";
import { IndexTreeEvidence } from "./index-tree";
import { ScopeTracker } from "./engine/scope";
import { apply, emptyState } from "./replay";

const header = { seq: 0, k: "session", p: "observed", schema: "algoverse.ir", version: "1.0", session: "s", clock: { unit: "ns", kind: "monotonic" }, producer: { lang: "python", runtime: "x", adapter: "t", adapter_version: "0", backend: "x", capabilities: [] }, requires: [], options: {}, limits: {}, entry: "m.py" };

test("a line that is not a JSON object fails the stream with a reason instead of throwing", () => {
  for (const bad of ["null", "7", "[1,2]", '"text"']) {
    const stream = new IrStream();
    stream.pushText(`${JSON.stringify(header)}\n${bad}\n`);
    assert.ok(stream.problems.some((p) => /not a JSON object/.test(p)), `a stream with the line ${bad} reports a problem`);
  }
});

test("a session header whose version is not text fails the stream with a reason instead of throwing", () => {
  const stream = new IrStream();
  stream.pushText(`${JSON.stringify({ ...header, version: 1 })}\n`);
  assert.ok(stream.problems.some((p) => /version/.test(p)));
});

test("loop-header discovery stays fast on a hostile source of repeated loop openers", () => {
  const text = "for(a=".repeat(20_000);
  const started = Date.now();
  discoverWindows([{ text }]);
  inclusiveWindows([{ text }]);
  assert.ok(Date.now() - started < 2000, "a recording's source text cannot make the cursor search take more than a moment");
});

const quick = (what: string, ms: number, run: () => void) => {
  const started = Date.now();
  run();
  assert.ok(Date.now() - started < ms, `${what} took ${Date.now() - started} ms`);
};

test("a recorded name is text in a graph pattern, never part of the pattern", () => {
  const lines = ["for v in adj[u]:", "    seen[v] = seen[u]", "a".repeat(28) + "?"];
  for (const name of ["(", "[", "a)|(b", "(?:\\w+\\s?)+!"]) {
    quick(`the name ${name}`, 1000, () => {
      const names = new Set([name]);
      rowsAreNeighbours(names, lines, new Set()); rowsAreWalked(names, lines); recordsAreEdges(names, lines, new Set());
    });
  }
  // An honest name still finds its evidence, with a `$` in it too.
  assert.equal(rowsAreNeighbours(new Set(["adj"]), lines, new Set()), true);
  assert.equal(rowsAreNeighbours(new Set(["this$0"]), ["for v in this$0[u]:", "    seen[v] = seen[u]"], new Set()), true);
});

test("graph evidence stays fast on long and repetitive source", () => {
  const hostile = [
    "for([a".repeat(5_000),
    "for" + " ".repeat(20_000) + "x",
    "for a," + "b".repeat(5_000) + " for a," + "b".repeat(5_000),
    ...Array.from({ length: 2_000 }, (_, i) => `for a${i},b${i} in edges: x, y = edges[0]`),
  ];
  quick("graph evidence", 4000, () => {
    const names = new Set(["edges"]);
    rowsAreNeighbours(names, hostile, new Set(["f"])); rowsAreWalked(names, hostile); recordsAreEdges(names, hostile, new Set(["f"]));
  });
});

test("the cursor searches stay fast on long lines and deep nesting", () => {
  quick("a long member chain", 1000, () => walkedFields(["a.".repeat(20_000) + "a"]));
  quick("spaces inside a subscript", 2000, () => discoverWindows([{ text: "a[" + " ".repeat(100_000) + "!]" }]));
  assert.doesNotThrow(() => discoverWindows([{ text: "i = " + "min(".repeat(20_000) + "j" + ")".repeat(20_000) + "\nwhile lo < hi:\n    a[i]" }]));
});

test("a very deep stack is grouped by its outer calls, not copied whole into every step", () => {
  const scopes = new ScopeTracker(() => undefined, () => []);
  const state = emptyState();
  for (let fr = 1; fr <= 20_000; fr++) state.frames.push({ fr, name: "f", locals: {} } as never);
  quick("200 steps of a 20,000 frame stack", 2000, () => {
    for (let i = 0; i < 200; i++) assert.ok(scopes.path(state, 20_000).length <= 64);
  });
  assert.equal(scopes.path(state, 20_000)[0].key, "c1");
});

test("index-tree evidence does not compare every pair of thousands of calls", () => {
  const evidence = new IndexTreeEvidence(() => ({ text: "t[k] = t[a] + t[b]", hash: true }));
  const int = (name: string, v: number) => ({ name, v: { t: "int", v } });
  const state = emptyState();
  state.objects.set(9, { oid: 9, type: { name: "list", kind: "list" }, kind: "list", items: new Array(16).fill({ t: "int", v: 0 }), entries: [] } as never);
  const names: Record<string, number> = { k: 1, a: 2, b: 3 };
  evidence.enter({ k: "frame.enter", fr: 1, fn: { name: "f", line: 1 }, args: [int("node", 1), int("lo", 0), int("hi", 7)] } as never, undefined);
  for (let fr = 2; fr < 4002; fr++) evidence.enter({ k: "frame.enter", fr, fn: { name: "f", line: 1 }, args: [int("node", 2 + (fr % 2)), int("lo", 0), int("hi", 3)] } as never, 1);
  quick("500 combines", 2000, () => {
    for (let i = 0; i < 500; i++) evidence.line({ k: "line", seq: i, fr: 1, loc: { f: 1, l: 1 } } as never, state, (n) => (n === "t" ? { oid: 9 } : { num: names[n] }));
  });
});

test("a list length the recording merely claims does not open ten million slots", () => {
  const state = emptyState();
  apply(state, { seq: 1, k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 10_000_000, items: [] } } as never);
  apply(state, { seq: 2, k: "obj.mut", oid: 1, op: "set", path: [9_999_999], v: { t: "int", v: 1 } } as never);
  assert.equal(state.objects.get(1)!.items.length, 0);
});

test("the limits do not drop evidence from a program with many functions", () => {
  const calls = new Set([...Array.from({ length: 200 }, (_, i) => `helper${i}`), "count"]);
  assert.equal(rowsAreNeighbours(new Set(["adj"]), ["def count(u):", "    for v in adj[u]:", "        count(v)"], calls), true);
  assert.equal(recordsAreEdges(new Set(["edges"]), ["for a, b in edges:", "    parent[find(a)] = find(b)"], new Set([...calls, "find"])), true);
  // A call that is not one of the program's own functions is still no evidence.
  assert.equal(rowsAreNeighbours(new Set(["adj"]), ["for v in adj[u]:", "    print(v)"], calls), false);
});
