/**
 * What the engine claims about a structure must follow from the recorded values:
 * which end of a queue changed, and whether a list of pairs is a graph at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { Replay } from "./replay";
import { discoverCursors } from "./cursors";
import { cellText, exactTip, layoutList, nodeCaption } from "./engine/layout";
import type { Value } from "./types";

const fixtureText = (name: string) => readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8");
function analysed(name: string) {
  const stream = new IrStream();
  stream.pushText(fixtureText(name));
  return analyse(stream);
}
const sentences = (name: string) => analysed(name).steps.map((s) => s.sentence);

/** Node labels and edges ("a>b" when arrowed, "a-b" when not) of the graph on the last step. */
function graph(name: string): { nodes: string[]; edges: string[] } {
  const engine = engineOf(analysed(name))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  const label = new Map(marks.filter((m) => m.kind === "circle" && m.id.startsWith("g:")).map((m) => [m.id.replace(/^g:\d+:/, ""), m.label!]));
  const edges = marks.filter((m) => m.kind === "edge" && m.id.startsWith("ge:")).map((m) => {
    const [a, b] = m.id.replace(/^ge:\d+:/, "").split(/[~>]/);
    return `${label.get(a)}${m.arrow ? ">" : "-"}${label.get(b)}`;
  });
  return { nodes: [...label.values()].sort(), edges: edges.sort() };
}

test("a removal from the back of a deque is not narrated as a removal from the front", () => {
  const removals = sentences("deque").filter((s) => /^Dequeue/.test(s));
  // pollLast three times (lines 8), then pollFirst once.
  assert.deepEqual(removals, ["Dequeue 1 from the back", "Dequeue 2 from the back", "Dequeue 3 from the back", "Dequeue 5 from the front"], removals.join(" | "));
});

test("an edge list draws its own edges and no other node, without claiming a direction", () => {
  // A record `[u, v]` says two vertices are linked; nothing in it says v cannot reach u.
  assert.deepEqual(graph("edge-list-followed"), { nodes: ["1", "2", "3"], edges: ["1-2", "1-3", "2-3"] });
  const meta = engineOf(analysed("edge-list-followed"))!.graphMeta()!;
  assert.equal(meta.directed, false);
  assert.equal(meta.directionKnown, false);
  assert.ok(meta.uncertain!.some((u) => /edge list does not say/.test(u)), String(meta.uncertain));
});

// The same two programs without the walk: a parent table that is only filled is not a graph.
for (const name of ["edge-list", "edge-list-directed"]) {
  test(`${name}: a parent table that is only filled draws no graph`, () => assert.equal(analysed(name).graph, undefined));
}

test("an adjacency matrix draws an edge per non-zero cell, not the cell values as nodes", () => {
  assert.deepEqual(graph("adj-matrix"), { nodes: ["0", "1", "2"], edges: ["0-1", "1-2"] });
});

test("nodes outside the longest chain are drawn, not counted in a footnote", () => {
  const engine = engineOf(analysed("two-rings"))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  assert.equal(marks.filter((m) => m.id.startsWith("more:")).length, 0);
  const labels = marks.filter((m) => m.kind === "rect" && m.id.startsWith("n:")).map((m) => m.label);
  // Entry 2 sits alone on the second ring; 3 stays on the first.
  assert.ok(labels.includes("2") && labels.includes("3"), labels.join(","));
});

test("the adjacency a program builds is drawn, not the pair list it was built from", () => {
  assert.deepEqual(graph("built-beats-input"), { nodes: ["0", "1", "2", "3"], edges: ["0-1", "0-2", "1-2", "1-3"] });
});

test("an edge list that closes a cycle is still drawn without arrowheads: the records do not say which way a link runs", () => {
  assert.deepEqual(graph("edge-list-directed-followed"), { nodes: ["1", "2", "3", "4", "5"], edges: ["1-2", "1-4", "1-5", "2-3", "3-4"] });
});

test("a weighted tuple names its neighbour in one position, the same for every edge", () => {
  assert.deepEqual(graph("weighted-sink"), { nodes: ["1", "2", "3", "4"], edges: ["1>4", "2>1", "2>3", "3>4"] });
});

test("a deque that only ever changes at one end is a stack, with that end on top", () => {
  const engine = engineOf(analysed("front-stack"))!;
  const kinds = (engine as unknown as { panels: { kind: string }[] }).panels.map((p) => p.kind);
  assert.ok(kinds.includes("stack") && !kinds.includes("queue"), kinds.join(","));
  const said = sentences("front-stack");
  assert.equal(said.filter((t) => /queue/i.test(t)).length, 0, said.join(" | "));
});

test("Java values are not narrated in Python spellings", () => {
  const said = sentences("java-returns").join(" | ");
  assert.doesNotMatch(said, /\b(None|True|False)\b/);
  assert.match(said, /even returned true/);
});

test("a plan cut at the step cap ends on the last recorded state, and says what it skipped", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/edge-list-directed.avtrace", import.meta.url), "utf8"));
  const engine = new Engine(stream, recognize(stream), { done: false, maxSteps: 6 });
  const last = engine.steps[engine.steps.length - 1];
  assert.match(last.sentence, /steps are not drawn/);
  const scene = engine.sceneAt(engine.steps.length - 1);
  // The pairs are a list of their own here; the parents are the second list.
  const parents = scene.panels.filter((p) => p.kind === "array").at(-1)!.id;
  const cells = scene.marks.filter((m) => m.kind === "rect" && m.panel === parents).map((m) => m.label);
  assert.deepEqual(cells, ["0", "4", "1", "2", "3", "1"]);
});

test("a tree whose children sit in a dict is drawn, edge by edge", () => {
  const engine = engineOf(analysed("trie-dict-children"));
  assert.ok(engine, "no structure scene");
  const marks = engine!.sceneAt(engine!.steps.length - 1).marks;
  // root, c-a-t, r, d-o
  assert.equal(marks.filter((m) => m.kind === "circle").length, 7);
  assert.equal(marks.filter((m) => m.kind === "edge").length, 6);
});

test("recognising many calls that bind arguments before their first line stays linear", () => {
  // Java records arguments between frame.enter and the first line.
  const rows: Record<string, unknown>[] = [];
  const add = (e: Record<string, unknown>) => rows.push({ seq: rows.length + 1, t: rows.length, p: "observed", lane: 0, ...e });
  for (let fr = 1; fr <= 4000; fr++) {
    add({ k: "frame.enter", fr, fn: { name: "f", fid: 1, line: 1 }, args: [] });
    add({ k: "var.set", fr, scope: "local", name: "x", v: { t: "int", v: fr } });
    add({ k: "line", fr, loc: { f: 1, l: 2 } });
    add({ k: "frame.exit", fr, how: "return" });
  }
  const stream = new IrStream();
  const head = readFileSync(new URL("../../fixtures/regress/trie-dict-children.avtrace", import.meta.url), "utf8").split("\n")[0];
  stream.pushText([head, ...rows.map((r) => JSON.stringify(r))].join("\n") + "\n");
  assert.equal(stream.events.length, rows.length);
  const t0 = performance.now();
  recognize(stream);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `recognize took ${ms.toFixed(0)} ms`);
});

test("a node the program unlinked and let go of is not drawn", () => {
  const rows: Record<string, unknown>[] = [];
  const add = (e: Record<string, unknown>) => rows.push({ seq: rows.length + 1, t: rows.length, p: "observed", lane: 0, ...e });
  const node = (oid: number, v: number) => add({ k: "obj.new", oid, gen: 1, type: { name: "Node", kind: "object" }, snap: { kind: "object", len: 2, attrs: { value: { t: "int", v }, next: { t: "none" } } } });
  add({ k: "frame.enter", fr: 1, fn: { name: "f", fid: 1, line: 1 }, args: [] });
  [1, 2, 3].forEach((v) => node(v, v));
  add({ k: "var.set", fr: 1, scope: "local", name: "head", v: { t: "ref", oid: 1 } });
  add({ k: "obj.mut", oid: 1, op: "attr.set", path: [{ t: "str", v: "next" }], v: { t: "ref", oid: 2 } });
  const stream = new IrStream();
  const head = readFileSync(new URL("../../fixtures/regress/trie-dict-children.avtrace", import.meta.url), "utf8").split("\n")[0];
  stream.pushText([head, ...rows.map((r) => JSON.stringify(r))].join("\n") + "\n");
  const replay = new Replay(stream.events);
  const state = replay.seek(rows.length);
  const marks = layoutList({ state, panel: "p", hl: new Map(), ids: new Map() } as never, [1, 2, 3], { x: 0, y: 0, w: 600, h: 300 }, ["next"]);
  assert.deepEqual(marks.filter((m) => m.kind === "rect").map((m) => m.label).sort(), ["1", "2"]);
});

function listMarks(links: [number, number][], alsoHeld: number[] = []) {
  const rows: Record<string, unknown>[] = [];
  const add = (e: Record<string, unknown>) => rows.push({ seq: rows.length + 1, t: rows.length, p: "observed", lane: 0, ...e });
  add({ k: "frame.enter", fr: 1, fn: { name: "f", fid: 1, line: 1 }, args: [] });
  [1, 2, 3].forEach((v) => add({ k: "obj.new", oid: v, gen: 1, type: { name: "Node", kind: "object" }, snap: { kind: "object", len: 2, attrs: { value: { t: "int", v }, next: { t: "none" } } } }));
  for (const oid of [1, ...alsoHeld]) add({ k: "var.set", fr: 1, scope: "local", name: `head${oid}`, v: { t: "ref", oid } });
  for (const [from, to] of links) add({ k: "obj.mut", oid: from, op: "attr.set", path: [{ t: "str", v: "next" }], v: { t: "ref", oid: to } });
  const stream = new IrStream();
  const head = readFileSync(new URL("../../fixtures/regress/trie-dict-children.avtrace", import.meta.url), "utf8").split("\n")[0];
  stream.pushText([head, ...rows.map((r) => JSON.stringify(r))].join("\n") + "\n");
  const state = new Replay(stream.events).seek(rows.length);
  return layoutList({ state, panel: "p", hl: new Map(), ids: new Map() } as never, [1, 2, 3], { x: 0, y: 0, w: 600, h: 300 }, ["next"]);
}

const arrows = (marks: ReturnType<typeof listMarks>) =>
  marks.filter((m) => m.kind === "edge" && m.arrow).map((m) => (m.logical ?? m.id).slice(3)).sort();

test("a list that links back to an earlier node draws that link", () => {
  assert.deepEqual(arrows(listMarks([[1, 2], [2, 3], [3, 2]])), ["1>2", "2>3", "3>2"]);
  assert.deepEqual(arrows(listMarks([[1, 2], [2, 3], [3, 1]])), ["1>2", "2>3", "3>1"]);
  assert.deepEqual(arrows(listMarks([[1, 2], [2, 3], [3, 3]])), ["1>2", "2>3", "3>3"]);
  // two lists that join: the second one's link into the first is recorded too
  assert.deepEqual(arrows(listMarks([[1, 2], [3, 2]], [3])), ["1>2", "3>2"]);
  // a node nothing refers to any more has left the list, and so has its link
  assert.deepEqual(arrows(listMarks([[1, 2], [3, 2]])), ["1>2"]);
});

test("a back link is routed clear of the nodes it passes", () => {
  const marks = listMarks([[1, 2], [2, 3], [3, 1]]);
  const boxes = marks.filter((m) => m.kind === "rect");
  const back = marks.filter((m) => m.logical === "ne:3>1");
  assert.equal(back.length, 3);
  assert.equal(back.filter((m) => m.arrow).length, 1, "one arrowhead, at the target");
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  const across = back.find((m) => m.y === m.y2)!;
  assert.ok(across.y > bottom, `the long piece at ${across.y} runs under boxes ending at ${bottom}`);
  assert.ok(across.y < 300, "inside the card");
});

test("a program that exits is not told as one that threw", () => {
  const said = sentences("java-system-exit");
  assert.equal(said.filter((t) => /exception|unwind|raised/i.test(t)).length, 0, said.join(" | "));
  assert.ok(said.some((t) => /exited with status 3/.test(t)), said.join(" | "));
});

test("an input record of node ids is not numbered as a visit order", () => {
  const engine = engineOf(analysed("weighted-sink"))!;
  for (let i = 0; i < engine.steps.length; i++) {
    const numbered = engine.sceneAt(i).marks.filter((m) => m.id.startsWith("go:"));
    assert.equal(numbered.length, 0, `step ${i}: ${numbered.map((m) => m.id + "=" + m.label).join(" ")}`);
  }
});

test("tree nodes that hold no value are not all labelled with their type", () => {
  const engine = engineOf(analysed("trie-dict-children"))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  assert.deepEqual([...new Set(marks.filter((m) => m.kind === "circle").map((m) => m.label))], [""]);
});

test("a list of numbers that are not flags does not mark graph nodes visited", () => {
  const engine = engineOf(analysed("edge-list-directed-followed"))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  assert.ok(marks.some((m) => m.id.startsWith("g:")), "no graph to judge");
  assert.deepEqual(marks.filter((m) => m.id.startsWith("g:") && m.role === "visited").map((m) => m.label), []);
});

test("a graph's own neighbour rows are not drawn a second time as lists", () => {
  const engine = engineOf(analysed("graph-returned"))!;
  const panels = (engine as unknown as { panels: { kind: string }[] }).panels;
  assert.deepEqual(panels.map((p) => p.kind), ["graph"]);
});

test("a doubly linked list stays a list after evicted nodes keep stale pointers", () => {
  const engine = engineOf(analysed("lru-evictions"))!;
  const kinds = (engine as unknown as { panels: { kind: string }[] }).panels.map((p) => p.kind);
  assert.ok(kinds.includes("linked_list") && !kinds.includes("tree"), kinds.join());
});

test("a doubly linked list never walked is drawn with both links, without the nodes the program dropped", () => {
  const engine = engineOf(analysed("lru-evictions"))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  const boxes = marks.filter((m) => m.id.startsWith("n:")).sort((a, b) => a.y - b.y || a.x - b.x);
  assert.deepEqual(boxes.map((m) => m.label), ["0", "4", "3", "0"]);
  // lru.py never traverses its list, so nothing says which field leads forward.
  const edges = marks.filter((m) => m.id.startsWith("ne:")).map((m) => m.id.slice(3).split(">").map((oid) => `n:${oid}`));
  assert.deepEqual(edges, boxes.slice(0, -1).flatMap((m, i) => [[m.id, boxes[i + 1].id], [boxes[i + 1].id, m.id]]));
  assert.equal(marks.filter((m) => m.id.startsWith("head:")).length, 0);
});

test("an analysis is complete only when the recording says it is", () => {
  const text = fixtureText("graph-returned");
  const truncated = text.replace('"complete":true', '"complete":false');
  assert.notEqual(truncated, text);
  const stream = new IrStream();
  stream.pushText(truncated);
  assert.equal(stream.ended, true);
  assert.equal(analyse(stream).complete, false);
});

test("graph metadata names the nodes and edges that are drawn", () => {
  for (const name of ["edge-list-directed-followed", "weighted-sink", "graph-returned"]) {
    const a = analysed(name);
    const engine = engineOf(a)!;
    const marks = engine.sceneAt(engine.steps.length - 1).marks;
    const drawn = (p: string) => marks.filter((m) => m.id.startsWith(p)).map((m) => m.id.split(":").slice(2).join(":")).sort();
    assert.deepEqual(a.graph!.nodes.map((n) => n.key).sort(), drawn("g:"), name);
    assert.deepEqual(a.graph!.edges.map(([x, y]) => [x, y].sort().join("~")).sort(), drawn("ge:").map((e) => e.split(/[>~]/).sort().join("~")).sort(), name);
  }
});

const runAs = (lang: string, ...events: object[]) => {
  const stream = new IrStream();
  const header = { seq: 0, k: "session", p: "observed", schema: "algoverse.ir", version: "1.0", session: "s", clock: { unit: "ns", kind: "monotonic" }, producer: { lang, runtime: "x", adapter: "t", adapter_version: "0", backend: "x", capabilities: [] }, requires: [], options: {}, limits: {}, entry: "m.py" };
  stream.pushText([header, ...events].map((e, i) => JSON.stringify({ p: "observed", t: i, lane: 0, ...e, seq: i })).join("\n") + "\n");
  return stream;
};
const run = (...events: object[]) => runAs("python", ...events);
const int = (v: number) => ({ t: "int", v });
const to = (oid: number) => ({ t: "ref", oid });
const listNew = (oid: number, items: object[]) => ({ k: "obj.new", oid, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items } });

test("only a flag the program raised marks a graph node visited", () => {
  // graph {0:[1], 1:[0]}; an input pair [0, 1], a distance list [1, 0], a flag list the run raises at 1
  const dict = { k: "obj.new", oid: 1, type: { name: "dict", kind: "dict" }, snap: { kind: "dict", len: 2, entries: [[int(0), to(2)], [int(1), to(3)]] } };
  // The run takes vertex 1 off a work list (pop) and raises the flag in that same call: evidence of a walk.
  const stream = run(listNew(2, [int(1)]), listNew(3, [int(0)]), dict, listNew(4, [int(0), int(1)]), listNew(5, [int(7), int(0)]), listNew(6, [int(0), int(0)]),
    listNew(7, [int(1)]),
    { k: "frame.enter", fr: 1, fn: { name: "walk", qualname: "walk", fid: 1, line: 1 }, args: [] },
    { k: "obj.mut", fr: 1, oid: 7, op: "pop", path: [0], old: int(1) },
    { k: "obj.mut", fr: 1, oid: 6, op: "set", path: [1], v: int(1), old: int(0) });
  assert.deepEqual([stream.problems, stream.events.length], [[], 10]);
  const state = new Replay(stream.events).seek(stream.events.length);
  const engine = new Engine(stream, recognize(stream), { done: true, graphOid: 1 });
  const { roles } = (engine as unknown as { graphRoles(s: unknown, step: unknown, g: unknown): { roles: Map<string, string> } })
    .graphRoles(state, { hl: [] }, { oid: 1, keys: ["i:0", "i:1"], edges: [] });
  assert.deepEqual([...roles], [["i:1", "visited"]]);
});

test("a cell shows a string's text, so a narrow cell still shows the value", () => {
  const state = new Replay([]).seek(0);
  const str = (v: string) => ({ t: "str" as const, v, len: v.length });
  assert.equal(cellText(state, str("5"), 4), "5");
  assert.equal(cellText(state, str("."), 4), ".");
  assert.equal(cellText(state, str("path"), 10), "path");
  assert.equal(cellText(state, str(""), 4), '""');
  assert.equal(cellText(state, str(" "), 4), '" "');
  assert.equal(cellText(state, int(5) as never, 4), "5");
});

test("writing an element is not narrated as reading it", () => {
  const said = sentences("java-writes");
  assert.deepEqual(said.filter((s) => /^Read slot/.test(s)), []);
  assert.ok(said.some((s) => /^Read cell \[1\]\[1\]/.test(s)), "the value that is read is still read");
});

test("a return with no value is a complete sentence", () => {
  const said = sentences("java-writes");
  assert.deepEqual(said.filter((s) => /\breturns$/.test(s)), []);
  assert.ok(said.includes("Return from place"), said.filter((s) => /place/.test(s)).join(" | "));
});

test("putting a node into a node's child map is narrated as a link", () => {
  const said = sentences("trie-dict-children");
  const links = said.filter((s) => /^Link Node\.kids\["."\] → Node$/.test(s));
  assert.equal(links.length, 6, said.slice(0, 20).join(" | "));
});

test("records stored inside a graph or a queue are not drawn as arrays of their own", () => {
  const panels = (engineOf(analysed("java-adjacency-records")) as unknown as { panels: { kind: string }[] }).panels;
  assert.ok(panels.some((p) => p.kind === "graph"));
  assert.ok(panels.filter((p) => p.kind === "array").length <= 1, panels.map((p) => p.kind).join());
});

test("a deep graph in a wide panel is laid out sideways, with room between nodes", () => {
  const engine = engineOf(analysed("java-adjacency-records"))!;
  const nodes = engine.sceneAt(engine.steps.length - 1).marks.filter((m) => m.id.startsWith("g:"));
  const spread = (k: "x" | "y") => Math.max(...nodes.map((m) => m[k])) - Math.min(...nodes.map((m) => m[k]));
  assert.ok(spread("x") > spread("y"), `x ${spread("x")} y ${spread("y")}`);
  for (const a of nodes) for (const b of nodes) {
    if (a.id >= b.id) continue;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.w * 1.4, `${a.id} crowds ${b.id}`);
  }
});

test("a keyed tree node without a value is not named after its type", () => {
  const engine = engineOf(analysed("trie-words"))!;
  const labels = engine.sceneAt(engine.steps.length - 1).marks.filter((m) => m.kind === "circle").map((m) => m.label);
  assert.deepEqual(labels.filter((l) => l === "TrieNode"), []);
  assert.equal(labels.filter((l) => l).length, 3, "the three stored words stay");
});

test("a row of a table is drawn in the table, not again as a list of its own", () => {
  const engine = engineOf(analysed("lcs-table"))!;
  const kinds = (engine as unknown as { panels: { kind: string }[] }).panels.map((p) => p.kind);
  assert.ok(kinds.includes("matrix"), kinds.join(","));
  assert.equal(kinds.filter((k) => k === "array").length, 0, kinds.join(","));
});

test("a list of positions that the program follows is drawn as a forest; one only written is not", () => {
  const refs = (name: string) => (engineOf(analysed(name))! as unknown as { panels: { kind: string; links?: boolean; oids: number[] }[] }).panels.filter((p) => p.links);
  assert.equal(refs("parent-list").length, 1, "the parent list is followed (x = parent[x]) and has roots");
  assert.equal(refs("board-list").length, 0, "queens' board holds columns that nothing follows");
});

test("a flag table that is also cleared is not read as visiting anything", () => {
  const said = sentences("reset-flag-grid");
  assert.ok(!said.some((s) => /Visit a node/.test(s)), said.filter((s) => /Visit/.test(s)).join("|"));
  assert.ok(said.some((s) => /true|false/i.test(s) || /cell|slot/i.test(s)), "the writes are still narrated");
});

test("a list filled while the graph was built is not numbered as a visit order", () => {
  const engine = engineOf(analysed("construction-then-walk"))!;
  const withOrder = engine.steps.map((_, i) => engine.sceneAt(i).marks.some((m) => m.id.startsWith("go:")));
  const first = withOrder.indexOf(true);
  assert.ok(first > 0, "the walk's order is shown at some step");
  // Edge insertions all happen before the first step that numbers anything.
  const builtBy = engine.steps.findIndex((s) => /visited|Visit|Push|Pop/i.test(s.sentence ?? ""));
  assert.ok(builtBy < 0 || first >= builtBy, `numbers appeared at step ${first}, before the walk began at ${builtBy}`);
  const final = engine.sceneAt(engine.steps.length - 1).marks.filter((m) => m.id.startsWith("go:")).map((m) => m.label);
  assert.deepEqual(final.sort(), ["1", "2", "3", "4"], "only the 4-entry visit order is numbered");
});

test("a directed graph with a two-cycle keeps both arrows, and the API agrees with the drawing", () => {
  const drawn = graph("directed-two-cycle");
  assert.deepEqual(drawn.edges.sort(), ["0>2", "1>3", "2>0", "2>1"]);
  const meta = engineOf(analysed("directed-two-cycle"))!.graphMeta()!;
  assert.equal(meta.directed, true);
  assert.equal(meta.edges.length, drawn.edges.length);
});

test("slot 0 of a table filled from 1 is padding, not a vertex", () => {
  const drawn = graph("one-indexed-adjacency");
  assert.deepEqual(drawn.nodes, ["1", "2", "3", "4"]);
  assert.deepEqual(drawn.edges.sort(), ["1-2", "2-3", "3-4"]);
});

test("the locals of a helper that was called again and again are not panels once its calls have returned", () => {
  // A C++ word search: each of ~100 dfs calls makes its own dr and dc arrays.
  const engine = engineOf(analysed("cpp-trie-search"))!;
  const shown = (i: number) => engine.sceneAt(i).panels.filter((p) => !p.hidden).map((p) => p.title);
  assert.ok(engine.panels.filter((p) => /^List/.test(p.title)).length > 10, "the run does make many such lists");
  const last = shown(engine.steps.length - 1);
  assert.ok(last.length <= 6, `${last.length} panels at the end: ${last.join(", ")}`);
  assert.ok(last.some((t) => /found/.test(t)), "the answer list is still drawn");
});

test("a board of real values is drawn full size beside the flag tables that serve it, and none of it is a visit", () => {
  const a = analysed("java-board-and-flag-tables");
  assert.ok(!a.steps.some((s) => /Visit a node/.test(s.sentence)), "boolean table writes are not visits");
  const engine = engineOf(a)!;
  for (const i of [40, Math.floor(engine.steps.length / 2), engine.steps.length - 1]) {
    const panel = engine.sceneAt(i).panels.find((p) => /board/.test(p.title) && !p.hidden);
    assert.ok(panel && panel.h > 100, `board panel at step ${i}: ${JSON.stringify(panel)}`);
  }
});

test("an edge list is a graph when the program records the parents it finds with whole-vector writes (C++ parent array)", () => {
  // D19: `parent[e[1]] = e[0]` arrives as a `replace` of the whole vector, not an element `set`.
  assert.deepEqual(graph("cpp-parent-edges"), { nodes: ["1", "2", "3", "4", "5"], edges: ["1-2", "1-3", "2-3", "3-4", "4-5"] });
});

test("a pair of node ids assigned in one go is a candidate, not the order the graph was visited in", () => {
  const engine = engineOf(analysed("cpp-parent-edges"))!;
  const marks = engine.sceneAt(engine.steps.length - 1).marks;
  const painted = marks.filter((m) => m.kind === "circle" && m.id.startsWith("g:") && (m as { role?: string }).role === "path");
  assert.equal(painted.length, 0, "cand1/cand2 are two node ids written at once; neither is a traversal trail");
});

test("a write names the list it changed, also when a C++ vector reports it as one whole-list replace", () => {
  const edge = sentences("edge-list");
  assert.ok(edge.includes("Set parent[2] to 1"), edge.join(" | "));
  const cpp = sentences("cpp-parent-edges");
  assert.ok(cpp.some((x) => /^Set parent\[\d\] to \d$/.test(x)), cpp.join(" | "));
});

test("an exact integer is never rounded to an exponent: digits when they fit, the limit it equals when they do not", () => {
  const state = { seq: 0, objects: new Map(), frames: [], done: false } as never;
  assert.equal(cellText(state, { t: "int", v: 2147483647 }, 12), "2147483647");
  assert.equal(cellText(state, { t: "int", v: 2147483647 }, 8), "INT_MAX");
  assert.equal(cellText(state, { t: "int", v: -2147483648 }, 8), "INT_MIN");
  assert.equal(cellText(state, { t: "int", v: 123456789 }, 5), "1.23e8", "no named limit: the existing short form stays");
});

test("a second declarator on the same line is not part of the first one's right-hand side (a distance is not an index)", () => {
  const s = new IrStream();
  s.pushText(readFileSync(new URL("../../fixtures/regress/java-adjacency-records.avtrace", import.meta.url), "utf8"));
  const cursors = discoverCursors(s.events, s.sources.values());
  assert.ok(!cursors.includes("d"), `d is a distance, not an index: ${cursors.join(",")}`);
  assert.ok(cursors.includes("u") && cursors.includes("v"), cursors.join(","));
});

test("a cell whose label is a shortened form of the value carries the exact value as its tip", () => {
  const state = { seq: 0, objects: new Map(), frames: [], done: false } as never;
  assert.equal(exactTip(state, { t: "int", v: 123456789 }, cellText(state, { t: "int", v: 123456789 }, 5)), "123456789");
  assert.equal(exactTip(state, { t: "int", v: 7 }, "7"), undefined, "nothing to add when the label is the value");
});

test("a node whose only text is empty is drawn blank, not captioned with two quote marks", () => {
  const state = { seq: 0, objects: new Map(), frames: [], done: false } as never;
  const node = (entries: [Value, Value][]) => ({ kind: "object", type: { name: "TrieNode" }, entries, items: [] }) as never;
  assert.equal(nodeCaption(state, node([[{ t: "str", v: "word" }, { t: "str", v: "" }]])), "");
  assert.equal(nodeCaption(state, node([[{ t: "str", v: "word" }, { t: "str", v: "tea" }]])), "\"tea\"");
});

test("narration never prints a collection placeholder as if it were a value", () => {
  for (const name of ["edge-list", "cpp-parent-edges", "trie-words", "lru-evictions", "two-rings"]) {
    const bad = sentences(name).filter((x) => /= (\{…\}|\[…\])/.test(x));
    assert.deepEqual(bad.slice(0, 3), [], name);
  }
});

test("a second declarator is not part of the first one's right-hand side", () => {
  const src = (text: string) => [{ text }] as never;
  // `v`'s indexing reaches `e` and nothing of the second declarator.
  const stats = (name: string, ...v: number[]) => v.map((n, i) => ({ seq: i, t: 0, p: "observed", k: "var.set", scope: "local", fr: 1, name, v: { t: "int", v: n } }));
  const java = discoverCursors([...stats("v", 1, 2, 3), ...stats("d", 1, 2, 3)] as never, src("int v = e[0], d = z + 1;\nx[v] = 1;"));
  assert.ok(!java.includes("d"), java.join(","));
});

test("a cut word keeps its full text in the tooltip; a word shown whole has none", () => {
  const state = {} as never;
  const word = { t: "str" as const, v: "internationalisation" };
  assert.equal(exactTip(state, word, "internati…"), "internationalisation");
  assert.equal(exactTip(state, word, "internationalisation"), undefined);
});

test("a data array filled while the graph is built is not a record of which vertices were visited", () => {
  // `cats[u] = 1` for every edge read, between the adjacency appends: 0/1 flags indexed by vertex.
  const engine = engineOf(analysed("flags-while-building"))!;
  const firstWalk = engine.steps.findIndex((s) => /^Call dfs/.test(s.sentence));
  assert.ok(firstWalk > 10, "the walk starts after the graph is built");
  for (let i = 0; i < firstWalk; i++) {
    const painted = engine.sceneAt(i).marks.filter((m) => m.kind === "circle" && m.id.startsWith("g:") && m.role === "visited");
    assert.equal(painted.length, 0, `step ${i} (${engine.steps[i].sentence}) paints ${painted.map((m) => m.label)} as visited`);
  }
  const end = engine.sceneAt(engine.steps.length - 1).marks.filter((m) => m.kind === "circle" && m.id.startsWith("g:") && m.role === "visited");
  assert.equal(end.length, 5, "the walk itself still marks what it visited");
});

test("a whole-list replace that changes one slot is that slot being written, as it is in the other languages", () => {
  // A C++ vector is published whole after each line: [0,0,0] then [1,0,0] is `v[0] = 1`.
  const stream = runAs("cpp",
    listNew(1, [int(0), int(0), int(0)]),
    { k: "frame.enter", fr: 1, fn: { name: "f", qualname: "f", fid: 1, line: 1 }, args: [] },
    { k: "obj.mut", fr: 1, oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [int(1), int(0), int(0)] } },
    { k: "obj.mut", fr: 1, oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [int(1), int(0), int(0)] } },
    { k: "obj.mut", fr: 1, oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [int(1), int(2), int(0)] } },
  );
  assert.deepEqual(stream.problems, []);
  const writes = recognize(stream).ops.filter((o) => o.op === "write" || o.op === "cell_update");
  assert.deepEqual(writes.map((o) => o.targets?.[0]?.path?.map((p) => (p as { v?: number }).v ?? p)), [[0], [1]], "two writes: slot 0 then slot 1; the unchanged republish is nothing");
});

test("a Python list that is replaced whole is not read as a one-slot write, and an identical replace is still an operation", () => {
  const events = [
    listNew(1, [int(0), int(0), int(0)]),
    { k: "frame.enter", fr: 1, fn: { name: "f", qualname: "f", fid: 1, line: 1 }, args: [] },
    { k: "obj.mut", fr: 1, oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [int(0), int(0), int(0)] } },
    { k: "obj.mut", fr: 1, oid: 1, op: "replace", snap: { kind: "list", len: 3, items: [int(0), int(5), int(0)] } },
  ];
  const ops = recognize(runAs("python", ...events)).ops;
  assert.equal(ops.filter((o) => o.op === "cell_update").length, 0, "only a C or C++ recording publishes vectors whole; Python's replace is its own operation");
  assert.ok(ops.length >= 2, "both replaces stay visible as operations");
});

// A read names the container it read, also when two variables lead to it or the lookup records no key.
test("a dict lookup says which dict", () => {
  const all = sentences("unnamed-lookup").join(" | ");
  assert.ok(/Read from freq/.test(all), all);
  assert.ok(!/Read a value/.test(all), all);
});

test("a slot of a list reached through two names says which field it is", () => {
  const all = sentences("unnamed-branch").join(" | ");
  assert.ok(/Read ch\[\d\]|Read [A-Za-z_]+\.ch\[\d\]/.test(all), all);
  assert.ok(!/\bslot \d/.test(all), all);
});

test("after the program returns, structures with one name are drawn once", () => {
  const engine = engineOf(analysed("returned-arrays"))!;
  const marks = engine.sceneAt(engine.steps.length - 1);
  const titles = marks.panels.filter((p) => !p.hidden && p.title.startsWith("List")).map((p) => p.title);
  assert.ok(titles.length > 0);
  assert.equal(new Set(titles).size, titles.length, titles.join(", "));
});

