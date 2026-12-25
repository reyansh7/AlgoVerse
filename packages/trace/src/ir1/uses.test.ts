/**
 * What a container or a node is follows what the program does with it, on every input.
 * The recordings in fixtures/uses are small programs run on inputs that differ in shape.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { analyse, engineOf } from "./semantics";
import { IrStream } from "./stream";

const DIR = new URL("../../fixtures/uses/", import.meta.url);

function analysed(file: string) {
  const s = new IrStream();
  s.pushText(readFileSync(new URL(file, DIR), "utf8"));
  return analyse(s);
}
const inputsOf = (program: string) => readdirSync(DIR).filter((f) => f.startsWith(`${program}.`)).sort();
const kinds = (file: string) => (analysed(file).recognition?.structures ?? []).map((s) => s.kind);

function always(program: string, what: string, holds: (found: string[]) => boolean) {
  assert.ok(inputsOf(program).length >= 2, program);
  for (const file of inputsOf(program)) {
    test(`${file}: ${what}`, () => {
      const found = kinds(file);
      assert.ok(holds(found), found.join(" "));
    });
  }
}
const only = (kind: string, ...never: string[]) => (found: string[]) => found.includes(kind) && never.every((k) => !found.includes(k));

// L-22: a stack is a stack however deep this input took it, and a queue is a queue.
always("brackets-py", "a list appended to and popped is a stack", only("stack", "queue"));
always("stack-java", "a deque pushed and popped is a stack", only("stack", "queue"));
always("queue-java", "a deque offered to and polled is a queue", only("queue", "stack"));
always("window-java", "a deque taken from at both ends is not a stack", only("queue", "stack"));
// L-21: the source says both fields hold nodes, so a chain of them is a tree and not a linked list.
always("chain-tree", "nodes with two child fields are a tree", only("tree", "linked_list"));
always("chain-list", "nodes with one link are a linked list", only("linked_list", "tree"));
// L-43: a row replaced or cleared whole is not a heap operation.
always("dp-rows", "rows of a table computation are not a heap", (found) => !found.includes("heap"));

// L-31: in a parent forest a pointer is written beside its node, clear of every node.
test("parent-forest: no pointer is written over a node", () => {
  const engine = engineOf(analysed("parent-forest.chain.avtrace"))!;
  let pointers = 0;
  for (let i = 0; i < engine.steps.length; i++) {
    const marks = engine.sceneAt(i).marks;
    const nodes = marks.filter((m) => m.kind === "circle");
    for (const m of marks) {
      if (m.kind !== "text" || !(m.id.startsWith("cur:") || m.id.startsWith("iter:")) || !nodes.some((n) => n.panel === m.panel)) continue;
      pointers++;
      const width = (m.label ?? "").length * 6.5;
      const left = m.anchor === "start" ? m.x : m.anchor === "end" ? m.x - width : m.x - width / 2;
      for (const n of nodes) {
        const over = n.panel === m.panel && left < n.x + n.w - 1 && left + width > n.x + 1 && m.y - 9 < n.y + n.h - 1 && m.y > n.y + 1;
        assert.ok(!over, `step ${i}: "${m.label}" at ${m.x},${m.y} covers node ${n.label}`);
      }
    }
  }
  assert.ok(pointers > 0, "the forest shows no pointer at all");
});

// L-31: circles above boxes are one table drawn twice, and the panel says so.
test("parent-forest: the panel says what its circles are", () => {
  const engine = engineOf(analysed("parent-forest.chain.avtrace"))!;
  const scene = engine.sceneAt(engine.steps.length - 1);
  const forest = scene.panels.find((p) => p.title.startsWith("References"))!;
  assert.equal(forest.note, "circles: the list below, drawn as links");
});

const sentences = (file: string) => engineOf(analysed(file))!.steps.map((s) => s.sentence);

// L-18: a bracket in a string literal does not swallow the statements after it.
test("a segment tree whose leaves test for '(' is still drawn as a tree", () => {
  for (const file of inputsOf("segment-closure")) {
    const panels = engineOf(analysed(file))!.panels;
    assert.ok(panels.some((p) => p.title === "Tree in a list"), `${file}: ${panels.map((p) => p.title).join()}`);
  }
});

// L-33
test("a list that is only read whole is still shown", () => {
  const lists = (analysed("unread-list.one.avtrace").recognition?.structures ?? []).filter((s) => s.kind === "array").flatMap((s) => s.oids);
  assert.equal(lists.length, 2, "the list written and the list only summed");
});

// L-24
test("a write names its list however deep the call that made it", () => {
  const writes = sentences("deep-fill.one.avtrace").filter((s) => /^Set /.test(s));
  assert.ok(writes.length >= 7, writes.join(" | "));
  assert.deepEqual(writes.filter((s) => /\bslot\b/.test(s)), []);
});
test("a write of several cells at once names its list", () => {
  const all = sentences("sorted-row.one.avtrace");
  assert.ok(all.includes("Set the items of values"), all.join(" | "));
  assert.ok(!all.includes("Set a value"), all.join(" | "));
});

// L-47: a run that returned but was not all recorded says so at its end.
test("a returned run with a partial recording ends by saying so", () => {
  const whole = readFileSync(new URL("unread-list.one.avtrace", DIR), "utf8");
  const s = new IrStream();
  s.pushText(whole.replace('"complete":true', '"complete":false'));
  const steps = analyse(s).steps;
  assert.equal(steps.at(-1)!.sentence, "The program returned. Not all of this run was recorded.");
  assert.equal(steps.at(-1)!.tone, "gap");
  assert.ok(!sentences("unread-list.one.avtrace").includes("The program returned. Not all of this run was recorded."));
});

// A limit noted after the last line, while the calls are still returning, does not say how the run
// ended: the run's last step still has to.
test("a run whose last record is a passing limit still ends by saying the program returned", () => {
  const rows = readFileSync(new URL("unread-list.one.avtrace", DIR), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
  const at = rows.map((r) => r.k).lastIndexOf("frame.exit");
  rows.splice(at, 0, { seq: rows[at].seq, k: "gap", p: "observed", lane: 0, reason: "unsupported", scope: "values", detail: "a value was not observed" });
  rows.slice(1).forEach((r, i) => { r.seq = rows[0].seq + 1 + i; });
  rows.at(-1).complete = false;
  const s = new IrStream();
  s.pushText(rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  assert.deepEqual(s.problems, []);
  const steps = analyse(s).steps;
  assert.equal(steps.at(-2)!.sentence, "Recording note: a value was not observed");
  assert.equal(steps.at(-1)!.sentence, "The program returned. Not all of this run was recorded.");
});

// One thing missed is not recording that stopped: the step says what the gap says.
test("a value missed once is described, wherever it falls in the run", () => {
  const rows = readFileSync(new URL("unread-list.one.avtrace", DIR), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
  const detail = "line 4 changes x more than once; it is recorded as one step";
  const end = rows.pop();
  rows.push({ seq: 0, k: "gap", p: "observed", lane: 0, reason: "unsupported", scope: "values", detail }, { ...end, complete: false });
  rows.slice(1).forEach((r, i) => { r.seq = rows[0].seq + 1 + i; });
  const s = new IrStream();
  s.pushText(rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  assert.deepEqual(s.problems, []);
  const said = analyse(s).steps.map((x) => x.sentence);
  assert.ok(said.includes(`Recording note: ${detail}`), said.slice(-3).join(" | "));
  assert.ok(!said.some((x) => /^Recording stopped|no longer recorded/.test(x)), said.slice(-3).join(" | "));
});

// A recording can be opened from anywhere: what its gap says must not take the page over.
test("a gap's words are cut to a readable length in the step", () => {
  const rows = readFileSync(new URL("unread-list.one.avtrace", DIR), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
  const end = rows.pop();
  rows.push({ seq: 0, k: "gap", p: "observed", lane: 0, reason: "unsupported", scope: "values", detail: "x".repeat(100_000) }, { ...end, complete: false });
  rows.slice(1).forEach((r, i) => { r.seq = rows[0].seq + 1 + i; });
  const s = new IrStream();
  s.pushText(rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const note = analyse(s).steps.map((x) => x.sentence).find((x) => x.startsWith("Recording note: "))!;
  assert.ok(note.length <= 260 && note.endsWith("…"), `${note.length}`);
});

test("a call stack with nothing left in it does not stay tall", () => {
  const engine = engineOf(analysed("segment-closure.mixed.avtrace"))!;
  const stack = (i: number) => engine.sceneAt(i).panels.find((p) => p.kind === "callstack" && !p.hidden)!;
  const deepest = Math.max(...engine.steps.map((_, i) => stack(i)?.h ?? 0));
  const last = stack(engine.steps.length - 1);
  assert.ok(last.h <= 56 && deepest > 200, `${last.h} at the end, ${deepest} at most`);
});

// L-37: a limit that leaves source unread is said, not silent.
test("a source line past the analysis limit is disclosed", () => {
  const whole = readFileSync(new URL("unread-list.one.avtrace", DIR), "utf8");
  const s = new IrStream();
  s.pushText(whole.replace("def main():", `def main():  # ${"x".repeat(2100)}`));
  assert.match((analyse(s).limits ?? []).join(" "), /longer than 2000 characters/);
});

// A table of parents is written like any lookup table. Only the run says which it is (maps by
// default; a graph, tree or forest needs a step along the table, or a root search that read it).
const drawnAs = (file: string) => {
  const a = analysed(file);
  return { graph: (a.recognition?.structures ?? []).some((s) => s.kind === "graph"), references: engineOf(a)!.panels.some((p) => p.title === "References") };
};
function links(program: string, what: string, expected: { graph: boolean; references?: boolean }) {
  const files = readdirSync(DIR).filter((f) => f.startsWith(`links-${program}.`)).sort();
  assert.ok(files.length, program);
  for (const file of files) {
    test(`${file}: ${what}`, () => {
      const found = drawnAs(file);
      assert.equal(found.graph, expected.graph, "graph");
      if (expected.references !== undefined) assert.equal(found.references, expected.references, "References");
    });
  }
}
for (const lang of ["py", "cpp", "java"]) {
  links(`followed-${lang}`, "a parent table filled and then climbed is links", { graph: true, references: true });
  links(`filled-${lang}`, "a parent table that is only filled is not", { graph: false, references: false });
  links(`lookup-${lang}`, "a table looked up, even twice over, is not", { graph: false, references: false });
  links(`mapped-ends-${lang}`, "ends put through a function that never reads the table are not roots", { graph: false, references: false });
  links(`unrun-hop-${lang}`, "a step that is written and never run proves nothing", { graph: false, references: false });
  links(`union-loop-${lang}`, "a union-find is links, whether or not a root was ever more than a step away", { graph: true });
  links(`search-tree-${lang}`, "a parent tree built over neighbour lists stays a graph", { graph: true });
}
links("renamed-followed-py", "the verdict does not turn on names", { graph: true, references: true });
links("renamed-filled-py", "the verdict does not turn on names", { graph: false, references: false });
links("union-recursive-py", "a recursive find is a union-find", { graph: true });
links("climbed-py", "a function that calls itself with the entry steps along the table", { graph: true });
links("climbed-cpp", "a function that calls itself with the entry steps along the table", { graph: true });
links("other-followed-py", "another table being climbed says nothing about this one", { graph: false });

// The same rule for what else only the source could otherwise decide.
test("a call that would take from the other end, and never ran, leaves a stack a stack", () => {
  const found = kinds("links-unrun-end-py.one.avtrace");
  assert.ok(found.includes("stack") && !found.includes("queue"), found.join(" "));
});
test("a node field nothing that ran ever read does not make a list a tree", () => {
  const found = kinds("links-unrun-child-py.one.avtrace");
  assert.ok(found.includes("linked_list") && !found.includes("tree"), found.join(" "));
});
links("union-object-py", "a union-find held by an object is links, and its forest is followed", { graph: true, references: true });
links("union-object-java", "a union-find held by an object is links, and its forest is followed", { graph: true, references: true });
links("same-name-py", "a table climbed elsewhere under the same name proves nothing about this one", { graph: false });
links("unrun-relax-py", "a relaxation that never runs proves nothing", { graph: false });
links("unrun-append-py", "neighbour lists that are never appended to prove nothing", { graph: false });

test("two deques that share a name are each what their own calls make them", () => {
  const found = kinds("two-deques-java.one.avtrace");
  assert.ok(found.includes("stack") && found.includes("queue"), found.join(" "));
});

test("a call written only in a comment says nothing about which ends are used", () => {
  const found = kinds("commented-call-py.one.avtrace");
  assert.ok(found.includes("stack") && !found.includes("queue"), found.join(" "));
});

test("a back link set only by a function that never ran does not make a list a tree", () => {
  const found = kinds("unused-back-link-py.one.avtrace");
  assert.ok(found.includes("linked_list") && !found.includes("tree"), found.join(" "));
});

test("positions grouped by value with setdefault are a map, not a graph, whatever the values", () => {
  const found = kinds("grouping-py.one.avtrace");
  assert.ok(found.includes("map") && !found.includes("graph"), found.join(" "));
});

test("after the program returns, one list drawn for two of a name says it is the latest of them", () => {
  const engine = engineOf(analysed("same-name-py.one.avtrace"))!;
  const titles = engine.sceneAt(engine.steps.length - 1).panels.filter((p) => !p.hidden && p.kind !== "callstack").map((p) => p.title);
  assert.ok(titles.some((t) => /out · latest of 2/.test(t)), titles.join(", "));
});

test("a setdefault that appends each end of an edge to the other builds a graph", () => {
  const found = kinds("mirrored-py.one.avtrace");
  assert.ok(found.includes("graph"), found.join(" "));
});

test("a pinned earlier list of a name is not called the latest of them", () => {
  const engine = engineOf(analysed("same-name-py.one.avtrace"))!;
  const at = engine.steps.length - 1;
  const lists = () => engine.sceneAt(at).panels.filter((p) => p.kind !== "callstack");
  const earlier = lists().find((p) => p.hidden)!;
  assert.ok(earlier, "one list of the name stands for both");
  engine.setPinned([earlier.id]);
  const titles = lists().filter((p) => !p.hidden).map((p) => p.title);
  assert.equal(titles.filter((t) => /latest of 2/.test(t)).length, 1, titles.join(", "));
});
