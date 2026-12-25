/**
 * A drawing states facts about the run. Each test here is a class of drawing that
 * once stated something the recorded values did not.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { explainBranch, explainLoopLine } from "./recognize";
import { apply, emptyState } from "./replay";
import { layoutCallStack } from "./engine/layout";
import { interpolate } from "./engine/marks";
import { cursorTargets } from "./cursors";

function engineFor(name: string) {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
  return engineOf(analyse(stream))!;
}

/** The linked list of one step, by node value: where "start" sits and which arrows are drawn. */
function list(engine: ReturnType<typeof engineFor>, i: number) {
  const marks = engine.sceneAt(i).marks;
  const nodes = marks.filter((m) => m.kind === "rect" && m.id.startsWith("n:"));
  const label = new Map(nodes.map((m) => [m.id.slice(2), m.label!]));
  const head = marks.find((m) => m.id.startsWith("head:"));
  const start = head && nodes.find((m) => Math.abs(m.x + m.w / 2 - head.x) < 1 && m.y > head.y && m.y - head.y < 30)?.label;
  const edges = marks.filter((m) => m.kind === "edge" && m.id.startsWith("ne:")).map((m) => {
    const [a, b] = m.id.slice(3).split(">");
    return `${label.get(a)}>${label.get(b)}`;
  });
  return { start, edges: edges.sort() };
}

for (const [name, order] of [["dll-push-front", "prev is declared first"], ["dll-next-first", "next is declared first"]] as const) {
  test(`a doubly linked list is drawn the way the program walks it, whether ${order}`, () => {
    const engine = engineFor(name);
    assert.deepEqual(list(engine, engine.steps.length - 1), { start: "3", edges: ["3>2", "2>1"].sort() });
    // 1.next is never 2 and 2.next is never 3: no step may draw either.
    for (let i = 0; i < engine.steps.length; i++) {
      assert.ok(!list(engine, i).edges.some((e) => e === "1>2" || e === "2>3"), `step ${i}: ${list(engine, i).edges}`);
    }
  });
}

for (const [name, why] of [["dll-no-walk", "the program never walks it"], ["dll-both-ways", "the program walks it both ways"], ["dll-prev-walk", "the program walks it only by its back link"], ["dll-pre-walk", "the back link it walks is called pre"]] as const) {
  test(`a doubly linked list has no start and both links when ${why}`, () => {
    const engine = engineFor(name);
    assert.deepEqual(list(engine, engine.steps.length - 1), { start: undefined, edges: ["1>2", "2>1", "2>3", "3>2"] });
  });
}

test("a change chip never compares one call's local with another call's", () => {
  const engine = engineFor("frame-chips");
  const changes = engine.steps.flatMap((s) => (s.note?.changes ?? []).map((c) => ({ ...c, at: `${s.i} ${s.sentence}` })));
  const bare = (name: string) => name.replace(/ \(.*\)$/, "");
  // `row` is never assigned again inside a call, so it can only appear as new.
  for (const c of changes.filter((c) => bare(c.name) === "row")) assert.equal(c.prev, "—", `${c.at}: row ${c.prev} → ${c.next}`);
  // `c` is only ever incremented.
  for (const c of changes.filter((c) => bare(c.name) === "c" && c.prev !== "—")) {
    assert.equal(Number(c.next), Number(c.prev) + 1, `${c.at}: c ${c.prev} → ${c.next}`);
  }
  assert.ok(changes.some((c) => bare(c.name) === "c" && c.prev !== "—"), "the increment itself is still shown");
  for (const c of changes.filter((c) => bare(c.name) === "root")) {
    assert.ok((c.prev === "—" && c.next === "50") || (c.prev === "50" && c.next === "1"), `${c.at}: root ${c.prev} → ${c.next}`);
  }
});

// A run with no engine has nothing to draw at all, so no graph either.
const drawsGraph = (name: string) => engineFor(name)?.panels.some((p) => p.kind === "graph") ?? false;

// Rows of different lengths holding small numbers are common; only the program's use of them makes them neighbours.
for (const name of ["rows-queries-indexed", "rows-queries-unpacked", "rows-buckets", "rows-triangle"]) {
  test(`${name}: rows the program never uses as neighbour lists are not drawn as a graph`, () => {
    assert.equal(drawsGraph(name), false);
  });
}

for (const name of ["graph-dfs", "graph-bfs-set", "graph-built", "graph-weighted"]) {
  test(`${name}: neighbour lists are drawn as a graph`, () => {
    assert.equal(drawsGraph(name), true);
  });
}

test("a negative value is drawn below the zero line, with a scale that does not move between steps", () => {
  const engine = engineFor("bars-signed");
  const zeroAt = new Set<number>();
  for (let i = 0; i < engine.steps.length; i++) {
    const marks = engine.sceneAt(i).marks;
    const bars = marks.filter((m) => m.kind === "bar");
    if (!bars.length) continue;
    const zero = marks.find((m) => m.id.startsWith("zero:"))!;
    assert.ok(zero, `step ${i} has no zero line`);
    zeroAt.add(Math.round(zero.y));
    for (const bar of bars) {
      const value = Number(bar.tip ?? bar.label);
      if (value < 0) assert.ok(Math.abs(bar.y - zero.y) < 1 && bar.h > 0, `step ${i}: ${value} should hang from zero`);
      if (value > 0) assert.ok(Math.abs(bar.y + bar.h - zero.y) < 1, `step ${i}: ${value} should stand on zero`);
      if (value < 0 && bar.label !== undefined) assert.ok(bar.labelY! > bar.y + bar.h, `step ${i}: the label of ${value} sits under its bar`);
    }
  }
  assert.equal(zeroAt.size, 1, `the zero line moved: ${[...zeroAt]}`);
});

/** Every pointer drawn over a whole run, with how many cells the list it sits under has. */
function pointers(name: string) {
  const engine = engineFor(name);
  const seen = new Set<string>();
  for (let i = 0; i < engine.steps.length; i++) {
    const marks = engine.sceneAt(i).marks;
    for (const m of marks.filter((x) => x.id.startsWith("cur:"))) {
      seen.add(`${m.id.slice(4)} under ${marks.filter((x) => x.panel === m.panel && x.kind === "rect").length}`);
    }
  }
  return seen;
}

test("a name that is only part of a bigger index gets no pointer", () => {
  const seen = pointers("cursor-coin");
  assert.ok(seen.has("total under 7"), `${[...seen]}`);
  assert.deepEqual([...seen].filter((s) => s.startsWith("coin under 7")), []);
});

test("a pointer sits only under a list its name indexes, including a list held in a field", () => {
  const seen = pointers("cursor-field");
  assert.deepEqual([...seen].sort(), ["offset under 3", "slot under 6"]);
});

test("the same name in two functions points only at the list that function indexes", () => {
  const engine = engineFor("cursor-two-functions");
  let checked = 0;
  for (let i = 0; i < engine.steps.length; i++) {
    const fn = engine.steps[i].note?.fn;
    if (fn !== "fill_first" && fn !== "fill_second") continue;
    const marks = engine.sceneAt(i).marks;
    for (const m of marks.filter((x) => x.id === "cur:i")) {
      const cells = marks.filter((x) => x.panel === m.panel && x.kind === "rect").length;
      assert.equal(cells, fn === "fill_first" ? 4 : 6, `step ${i} in ${fn}`);
      checked++;
    }
  }
  assert.ok(checked >= 8, `${checked} pointers seen`);
});

test("a hanging bar keeps its label under it while it moves between steps", () => {
  const engine = engineFor("bars-signed");
  let moving = 0;
  for (let i = 1; i < engine.steps.length; i++) {
    const a = engine.sceneAt(i - 1), b = engine.sceneAt(i);
    for (const t of [0.25, 0.75]) {
      for (const bar of interpolate(a, b, t).marks.filter((m) => m.kind === "bar")) {
        const from = a.marks.find((m) => m.id === bar.id), to = b.marks.find((m) => m.id === bar.id);
        if (!from || !to || (from.h === to.h && from.y === to.y)) continue;
        // The nearer scene's label is under its bar, so the frame's is too.
        if ((t < 0.5 ? from : to).labelY === undefined) continue;
        assert.ok(bar.labelY! > bar.y + bar.h, `step ${i} t=${t}: ${bar.id}`);
        moving++;
      }
    }
  }
  assert.ok(moving > 0, "no hanging bar moved");
});

test("a term of an index stays without a pointer when it is computed into a name first", () => {
  const seen = pointers("cursor-derived");
  assert.ok(seen.has("rest under 7") && seen.has("total under 7"), `${[...seen]}`);
  assert.deepEqual([...seen].filter((s) => s.startsWith("coin ")), []);
});

test("a counter that only shares its name with another function's index gets no pointer", () => {
  const engine = engineFor("cursor-counter");
  let checked = 0;
  for (let i = 0; i < engine.steps.length; i++) {
    const fn = engine.steps[i].note?.fn;
    const marks = engine.sceneAt(i).marks.filter((m) => m.id === "cur:i");
    if (fn === "count") assert.deepEqual(marks.map((m) => m.label), [], `step ${i}`);
    else checked += marks.length;
  }
  assert.ok(checked >= 5, `${checked} pointers seen in mark()`);
});

test("a pass counter that only shortens a loop bound gets no pointer", () => {
  const seen = pointers("cursor-passes");
  assert.ok(seen.has("j under 5"), `${[...seen]}`);
  assert.deepEqual([...seen].filter((s) => !s.startsWith("j ")), []);
});

/** Everything a run says and labels: sentences, change chips and marks. */
function words(name: string) {
  const engine = engineFor(name);
  const out: string[] = [];
  for (let i = 0; i < engine.steps.length; i++) {
    out.push(engine.steps[i].sentence);
    for (const m of engine.sceneAt(i).marks) out.push(...[m.label, m.sub].filter((x): x is string => x !== undefined));
    out.push(JSON.stringify(engine.steps[i].note ?? ""));
  }
  return out;
}

test("an object that is not a node of a structure is named by its type, not by its first number", () => {
  const said = words("names-owner");
  assert.deepEqual(said.filter((s) => /(?<![\w.])8\.(tree|size)\b/.test(s)), []);
  assert.ok(said.some((s) => s.includes("RangeSum")), "the object is never named");
});

test("two objects of one type keep what tells them apart, after the type", () => {
  const said = words("names-accounts");
  assert.ok(said.some((s) => s.includes('Account "amy"')) && said.some((s) => s.includes('Account "bob"')), said.filter((s) => /amy|bob/.test(s)).slice(0, 6).join(" | "));
});

test("a map entry that holds a node says it is a node, not a second copy of the key", () => {
  const engine = engineFor("names-nodes");
  const values = new Set<string>();
  for (let i = 0; i < engine.steps.length; i++) for (const m of engine.sceneAt(i).marks) if (m.id.startsWith("mv:")) values.add(m.label!);
  assert.deepEqual([...values].sort(), ["node 1", "node 3", "node 4"]);
});

test("reads and writes name the list the code names, and say which slots were read", () => {
  const engine = engineFor("names-lists");
  const said = engine.steps.map((s) => s.sentence);
  for (const expected of ["Read self.tree[6] = 2 and self.tree[7] = 6", "Set self.tree[3] to 8", "Set self.lazy[3] to 1", "Set cells[0] to 5"]) {
    assert.ok(said.includes(expected), `${expected} — got ${said.join(" | ")}`);
  }
  assert.deepEqual(said.filter((s) => /\bslot \d/.test(s)), []);
});

test("a list held in a field is titled with it, and a list passed down keeps the caller's name", () => {
  const engine = engineFor("names-lists");
  const titles = engine.sceneAt(engine.steps.length - 1).panels.map((p) => p.title).sort();
  assert.deepEqual(titles, ["List · book.lazy", "List · book.tree", "List · scores"]);
});

test("each call and return of the program's own functions is a step, without a call-stack panel too", () => {
  const engine = engineFor("calls-search");
  assert.ok(!engine.panels.some((p) => p.kind === "callstack"), "this run has no call-stack panel");
  const said = engine.steps.map((s) => s.sentence);
  const calls = said.filter((s) => /^(Call |find returns|Return from)/.test(s));
  assert.deepEqual(calls, ["Call find(values=[…], target=7)", "find returns 3", "Call find(values=[…], target=4)", "find returns -1", "Call mark(values=[…], i=3)", "Return from mark"]);
  assert.deepEqual(said.filter((s) => s.includes("<module>")), []);
});

test("a constructor's return says what was built, not that it returned nothing", () => {
  const said = engineFor("names-nodes").steps.map((s) => s.sentence);
  assert.ok(said.includes("Node 3 is ready"), said.join(" | "));
  assert.deepEqual(said.filter((s) => s.includes("__init__")), []);
});

test("a class statement running is not told as a call", () => {
  const said = engineFor("names-nodes").steps.map((s) => s.sentence);
  assert.deepEqual(said.filter((s) => /^(Call (Node|Recent)\(|Return from (Node|Recent)$)/.test(s)), []);
});

test("only a constructor builds: a helper it calls, and a method on an unnamed object, are calls", () => {
  const owner = engineFor("names-owner").steps.map((s) => s.sentence);
  assert.equal(owner.filter((s) => s === "RangeSum is ready").length, 1, owner.filter((s) => /ready|add/.test(s)).join(" | "));
  assert.equal(owner.filter((s) => s.startsWith("Call add(")).length, 9);
  const unbound = engineFor("calls-unbound").steps.map((s) => s.sentence);
  assert.ok(unbound.some((s) => s.startsWith("Call rotate(")), unbound.join(" | "));
  assert.deepEqual(unbound.filter((s) => s.endsWith("is ready")), []);
});

test("a return value is told on one step, not on every step until the next return", () => {
  for (const name of ["itree-recursive", "java-returns", "trie-words"]) {
    const stream = new IrStream();
    stream.pushText(readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
    const engine = engineOf(analyse(stream))!;
    const returns = stream.events.filter((e) => e.k === "frame.exit" && e.how === "return" && e.v && e.v.t !== "none").map((e) => e.seq);
    let after = -1;
    for (const step of engine.steps) {
      if (step.note?.result) assert.ok(returns.some((s) => s > after && s <= step.seq), `${name}: step ${step.i + 1} "${step.sentence}" repeats "${step.note.result}"`);
      if (step.note?.result) after = step.seq;
    }
  }
});

test("a link says which field changed, so a back pointer is not read as a forward one", () => {
  const sentences = engineFor("dll-push-front").steps.filter((s) => s.label === "Link").map((s) => s.sentence);
  assert.ok(sentences.length > 0, "the premise: the program links nodes");
  for (const s of sentences) assert.match(s, /^Link node [^ ]+\.\w+ → node /);
  assert.ok(new Set(sentences.map((s) => /\.(\w+) →/.exec(s)![1])).size === 2, `both directions appear: ${sentences.join(" / ")}`);
});

test("a recursive call's frame says which node it is on", () => {
  const engine = engineFor("tree-nine-nodes");
  const subs = engine.steps.flatMap((s) => engine.sceneAt(s.i).marks.filter((m) => m.id.startsWith("f:") && m.label === "place").map((m) => m.sub ?? ""));
  assert.ok(subs.length > 0, "the premise: place recurses with the call stack drawn");
  assert.ok(subs.some((s) => /(^| )\w+=node \d+/.test(s)), [...new Set(subs)].slice(0, 8).join(" | "));
  assert.ok(!subs.some((s) => /self=/.test(s)), "the object a method was called on is not an argument");
});

test("a key inserted empty and filled on the same line is one insert, with both events behind it", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/map-store-cpp.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const mapOf = (e: (typeof stream.events)[number]) => (e.k === "obj.mut" && e.op === "replace" && e.snap?.kind === "dict" ? e : undefined);
  const empty = stream.events.filter((e) => mapOf(e)?.snap?.entries?.some(([, v]) => v.t === "none")).map((e) => e.seq);
  assert.equal(empty.length, 3, "the premise: the debugger stopped with the new key still empty, three times");
  for (const seq of empty) {
    const told = engine.steps.filter((s) => s.evidence.includes(seq));
    assert.equal(told.length, 1, `event ${seq} is behind ${told.length} steps`);
    assert.match(told[0].sentence, /^Insert \d = /);
    assert.doesNotMatch(told[0].sentence, /= (None|null)$/);
    assert.ok(told[0].seq > seq, "the step shows the value, so it stands at the second stop");
  }
  const said = engine.steps.map((s) => s.sentence);
  assert.ok(!said.some((s) => /from (None|null) to/.test(s)), said.filter((s) => /from (None|null)/.test(s)).join(" / "));
});

test("a branch says which values the test compared", () => {
  const int = (v: number) => ({ t: "int" as const, v });
  const state = { seq: 0, objects: new Map(), done: false, frames: [{ fr: 1, name: "f", locals: { r: int(0), row: int(1), more: { t: "bool" as const, v: true } } }] };
  assert.equal(explainLoopLine("for (int r = 0; r < row; r++)", state, 1), "r < row is true (0 < 1), so the loop continues");
  assert.equal(explainBranch("if (row - 1 >= r + 2)", false, state, 1), "row - 1 >= r + 2 is false (0 >= 2), so this branch is skipped");
  // Nothing to add when the sentence already says it, or there is no comparison.
  assert.equal(explainBranch("if 1 < 2:", true, state, 1), "1 < 2 is true, so this branch runs");
  assert.equal(explainBranch("if more:", true, state, 1), "more is true, so this branch runs");
});

test("a structure that exists but holds nothing yet says so instead of showing a blank box", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/graph-grown.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  let graphs = 0;
  for (let i = 0; i < engine.steps.length; i++) {
    const scene = engine.sceneAt(i);
    for (const panel of scene.panels.filter((p) => !p.hidden)) {
      if (panel.kind === "graph") graphs++;
      assert.ok(scene.marks.some((m) => m.panel === panel.id), `step ${i} (${engine.steps[i].sentence}): ${panel.title} is blank`);
    }
  }
  assert.ok(graphs > 0, "the premise: the rows are drawn as a graph");
});

test("a pointer goes under the list of the object whose method is running, not its twin's", () => {
  for (const name of ["two-rows", "two-rows-java"]) {
    const stream = new IrStream();
    stream.pushText(readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
    const engine = engineOf(analyse(stream))!;
    const written = new Map(stream.events.flatMap((e) => (e.k === "obj.mut" && typeof e.path?.[0] === "number" ? [[e.seq, e.oid] as const] : [])));
    const lists = new Set<number>(), placed = new Set<number>();
    for (let i = 0; i < engine.steps.length; i++) {
      const oid = engine.steps[i].evidence.map((q) => written.get(q)).find((x) => x !== undefined);
      if (oid === undefined) continue;
      lists.add(oid);
      const cursor = engine.sceneAt(i).marks.find((m) => m.id === "cur:i");
      if (!cursor) continue;
      placed.add(oid);
      assert.equal(engine.panels.find((p) => p.id === cursor.panel)!.oids[0], oid, `${name} step ${i} (${engine.steps[i].sentence}): i is under the other list`);
    }
    assert.equal(lists.size, 2, `${name}: the premise, two lists are written`);
    assert.equal(placed.size, 2, `${name}: i is shown under each in turn`);
  }
});

test("a generator that yields keeps its variables, and its caller's are the ones changing meanwhile", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/yields.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const changes = engine.steps.flatMap((s) => s.note?.changes ?? []);
  const said = changes.map((c) => `${c.name}: ${c.prev} → ${c.next}`).join(" | ");
  assert.equal(changes.filter((c) => c.name === "total" && c.prev === "—").length, 1, `total is new once: ${said}`);
  assert.equal(changes.filter((c) => c.name === "v").length, 3, `v changes with each value it is given: ${said}`);
});

test("buckets and query lists are drawn as lists, not as a graph", () => {
  for (const name of ["buckets", "range-queries"]) {
    const stream = new IrStream();
    stream.pushText(readFileSync(new URL(`../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
    const kinds = engineOf(analyse(stream))!.panels.map((p) => p.kind);
    assert.ok(kinds.length > 0 && !kinds.includes("graph"), `${name}: ${kinds.join(", ")}`);
  }
});

test("a class statement is not reported as a call that returned something", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/class-cell.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const said = engine.steps.map((s) => s.sentence);
  assert.ok(!said.some((t) => /\bStack return/.test(t)), said.join(" | "));
  const results = [...engine.steps.map((s) => s.note?.result ?? ""), ...engine.steps.flatMap((s) => s.scope?.map((c) => (c.kind === "call" ? c.result ?? "" : "")) ?? [])];
  assert.ok(!results.some((r) => /cell|\bStack return/.test(r)), results.filter(Boolean).join(" | "));
});

test("a pointer goes under a list it subscripts itself, not another object's list of the same name", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/other-row.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const written = new Map(stream.events.flatMap((e) => (e.k === "obj.mut" && typeof e.path?.[0] === "number" ? [[e.seq, e.oid] as const] : [])));
  const placed = new Set<number>();
  for (let i = 0; i < engine.steps.length; i++) {
    const oid = engine.steps[i].evidence.map((q) => written.get(q)).find((x) => x !== undefined);
    const cursor = oid === undefined ? undefined : engine.sceneAt(i).marks.find((m) => m.id === "cur:i");
    if (!cursor) continue;
    const under = engine.panels.find((p) => p.id === cursor.panel)!.oids[0];
    // `other.cells[3 - i]` is not subscripted by i; `other.cells[i]` in the log's method is.
    const sentence = engine.steps[i].sentence;
    assert.ok(under === oid || sentence.includes("lines"), `step ${i} (${sentence}): i is under another list`);
    placed.add(oid!);
  }
  assert.ok(placed.size >= 1, "the premise: i is shown");
});

test("a generator resumed inside another function is the frame running while it runs", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("../../fixtures/regress/passed-gen.avtrace", import.meta.url), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const changes = engine.steps.flatMap((s) => s.note?.changes ?? []);
  const said = changes.map((c) => `${c.name}: ${c.prev} → ${c.next}`).join(" | ");
  // Its own names change while it runs, with `take` below it.
  assert.equal(changes.filter((c) => c.name === "v").length, 3, said);
  assert.equal(changes.filter((c) => c.name === "i").length, 3, said);
  // `next(g)` is called from take's line: the call is shown there, not on the generator's.
  const source = [...stream.sources.values()][0].text!.split("\n");
  const calls = engine.steps.filter((s) => /^Call numbers\b/.test(s.sentence));
  for (const s of calls) assert.match(source[s.line! - 1] ?? "", /next\(g\)/, `${s.sentence} on line ${s.line}`);
});

test("a pointer under a tree node is never written over the list under the tree", () => {
  const dir = new URL("../../fixtures/regress/", import.meta.url);
  let pointers = 0;
  const wrong: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".avtrace"))) {
    const stream = new IrStream();
    stream.pushText(readFileSync(new URL(file, dir), "utf8"));
    const engine = engineOf(analyse(stream));
    if (!engine?.panels.some((p) => p.tree)) continue;
    for (let i = 0; i < engine.steps.length; i++) {
      const marks = engine.sceneAt(i).marks;
      const row = marks.filter((m) => m.id.endsWith("#row"));
      for (const c of marks.filter((m) => m.id.startsWith("cur:"))) {
        if (!row.length) continue;
        pointers++;
        // A pointer is centred on x, with its baseline at y.
        if (row.some((r) => r.panel === c.panel && Math.abs(c.x - (r.x + r.w / 2)) < r.w / 2 + 16 && c.y > r.y && c.y - (c.fs ?? 12) < r.y + r.h)) wrong.push(`${file} step ${i}: ${c.id}`);
      }
    }
  }
  assert.ok(pointers > 0, "the premise: a tree with a list under it has a pointer");
  assert.deepEqual(wrong.slice(0, 5), []);
});

test("a call's name and its arguments share a narrow row without running into each other", () => {
  const state = emptyState();
  for (const [fr, name] of [[1, "circular_query"], [2, "a_function_name_longer_than_the_whole_row_it_is_in"]] as const) {
    apply(state, { seq: fr, k: "frame.enter", fr, fn: { fid: 1, name, qualname: name, line: 1 }, args: [{ name: "left", v: { t: "int", v: 600 } }, { name: "right", v: { t: "int", v: 100 } }] } as never);
  }
  const rows = layoutCallStack({ state, ids: new Map(), hl: new Map(), panel: "callstack" }, { x: 0, y: 0, w: 150, h: 200 }).filter((m) => m.kind === "rect");
  assert.equal(rows.length, 2);
  // The row's type is monospaced: a character is about 0.6 of its size wide, with 10 units clear at each end.
  for (const m of rows) assert.ok(20 + 0.6 * ((m.label ?? "").length * m.fs! + (m.sub ?? "").length * Math.max(10, m.fs! - 2)) <= m.w, `${m.label} | ${m.sub} in ${m.w}`);
  // What is cut is still there to read.
  assert.match(rows[1].tip ?? "", /circular_query\(left=600, right=100\)/);
});

test("a comparison written without spaces does not hide the list the far side indexes", () => {
  const targets = cursorTargets([{ text: "if a[k]>a[best]:\n    node->cells[k] = 1" }], true);
  assert.deepEqual([...(targets.get("best") ?? [])], ["a"]);
  assert.ok(targets.get("k")?.has("node->cells"), [...(targets.get("k") ?? [])].join());
});

test("an argument cut from a call's row is still quoted as it was", () => {
  const state = emptyState();
  apply(state, { seq: 1, k: "frame.enter", fr: 1, fn: { fid: 1, name: "a_rather_long_name", qualname: "a_rather_long_name", line: 1 }, args: [{ name: "s", v: { t: "str", v: "a b" } }] } as never);
  const [row] = layoutCallStack({ state, ids: new Map(), hl: new Map(), panel: "callstack" }, { x: 0, y: 0, w: 150, h: 200 });
  assert.match(row.tip ?? "", /\(s=.a b.\)$/);
});
