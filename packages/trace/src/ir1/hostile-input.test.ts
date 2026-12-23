import test from "node:test";
import { causalLoc } from "./attribution";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { boundsIndex, cursorTargets, discoverCursors, discoverWindows, inclusiveWindows, walkedFields } from "./cursors";
import { Program, recordsAreEdges, rowsAreNeighbours, rowsAreWalked } from "./graph-evidence";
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
      const program = new Program([{ lines }], new Set());
      rowsAreNeighbours(names, program); rowsAreWalked(names, program); recordsAreEdges(names, program);
    });
  }
  // An honest name still finds its evidence, with a `$` in it too.
  assert.equal(rowsAreNeighbours(new Set(["adj"]), new Program([{ lines }], new Set())), true);
  assert.equal(rowsAreNeighbours(new Set(["this$0"]), new Program([{ lines: ["for v in this$0[u]:", "    seen[v] = seen[u]"] }], new Set())), true);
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
    const program = new Program([{ lines: hostile }], new Set(["f"]));
    rowsAreNeighbours(names, program); rowsAreWalked(names, program); recordsAreEdges(names, program);
  });
});

test("one name worked out many times and stored many times does not multiply", () => {
  const source = [
    "for a, b in edges:",
    ...Array.from({ length: 2_500 }, (_, i) => `    v = t[a${i}] + 1`),
    ...Array.from({ length: 2_500 }, (_, i) => `    t[b${i}] = v`),
    ...Array.from({ length: 2_000 }, (_, i) => `    m[a][b${i}] = m[b${i}][a]`),
  ];
  quick("linked names", 4000, () => {
    const program = new Program([{ lines: source }], new Set());
    for (let i = 0; i < 40; i++) recordsAreEdges(new Set(["edges", `other${i}`]), program);
  });
});

test("loop headers stay fast on long names and deep nesting", () => {
  const source = [
    ...Array.from({ length: 300 }, () => "for (auto " + "x".repeat(1_500) + " : y) {"),
    ...Array.from({ length: 2_000 }, (_, i) => " ".repeat(Math.min(i, 1_000)) + `for i${i} in q[i${i}]:`),
  ];
  quick("loop scopes", 2000, () => rowsAreNeighbours(new Set(["q"]), new Program([{ lines: source }], new Set())));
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
  assert.equal(rowsAreNeighbours(new Set(["adj"]), new Program([{ lines: ["def count(u):", "    for v in adj[u]:", "        count(v)"] }], calls)), true);
  assert.equal(recordsAreEdges(new Set(["edges"]), new Program([{ lines: ["for a, b in edges:", "    parent[find(a)] = find(b)"] }], new Set([...calls, "find"]))), true);
  // A call that is not one of the program's own functions is still no evidence.
  assert.equal(rowsAreNeighbours(new Set(["adj"]), new Program([{ lines: ["for v in adj[u]:", "    print(v)"] }], calls)), false);
});

test("a recording whose source is long runs of the same few characters still opens", () => {
  const events = readFileSync(new URL("../../fixtures/regress/buckets.avtrace", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  // Each run, in each place a loop header can hold one.
  const runs = [" ", "(", "[", "x,", "for ", "\t ", "#", "'", "/*", '"""'];
  const hostile = runs.flatMap((run) => {
    const long = run.repeat(Math.ceil(1_500 / run.length));
    return [`for${long}inx`, `for x${long}y`, `for x in${long}y:`, `for (${long}`, `for (auto x${long}: y)`, `${long}for`];
  });
  const source = events.find((e) => e.k === "source");
  for (const lang of ["python", "cpp"]) {
    const stream = new IrStream();
    const text = `${source.text}\n${[...Array.from({ length: 260 }, () => `for${" ".repeat(1_500)}inx`), ...hostile].join("\n")}`;
    stream.pushText(events.map((e) => JSON.stringify(e === source ? { ...source, lang, text } : e)).join("\n") + "\n");
    quick(`analysis of a ${lang} recording of ${Math.round(text.length / 1000)} KB`, 4000, () => assert.ok(analyse(stream)));
  }
});

// Each shape costs its square to a pattern that retries from every character, or that has
// optional blanks side by side.
const SLOW_SHAPES: [string, string][] = [
  ["one long word", "x".repeat(50_000)],
  ["a long string literal", `seq = "${"ACGT".repeat(12_500)}"`],
  ["blanks after charAt(", `s.charAt(${" ".repeat(50_000)}`],
  ["blanks after while in a comment", `# while${" ".repeat(50_000)}done`],
  ["newlines after while", `while${"\n".repeat(60_000)}done`],
  ["many lines of one long word", Array.from({ length: 1_000 }, () => "y".repeat(400)).join("\n")],
];
for (const [what, text] of SLOW_SHAPES) {
  test(`the pointer searches stay fast on ${what}`, () => {
    const sources = [{ text }];
    quick(what, 2000, () => {
      discoverCursors([], sources);
      cursorTargets(sources);
      cursorTargets(sources, true);
      discoverWindows(sources);
      inclusiveWindows(sources);
      boundsIndex(text, "a", "lo", "hi");
    });
  });
  test(`a recording whose source holds ${what} is analysed and drawn quickly`, () => {
    const events = readFileSync(new URL("../../fixtures/regress/buckets.avtrace", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const source = events.find((e) => e.k === "source");
    const stream = new IrStream();
    stream.pushText(events.map((e) => JSON.stringify(e === source ? { ...source, text: `${source.text}\n${text}` } : e)).join("\n") + "\n");
    quick(what, 4000, () => assert.ok(engineOf(analyse(stream))));
  });
}

// A subscript that never closes: a pattern that runs on to the end of the text from each one costs its square.
for (const [what, line] of [["a copy from a subscript", "a=e["], ["a row", "for v in e["], ["a row put on a work list", "s.extend(e["]]) {
  test(`graph evidence stays fast on ${what} that never closes, line after line`, () => {
    const program = new Program([{ lines: Array.from({ length: 20_000 }, () => line) }], new Set(["f"]));
    // Four sets of names, so the source is read four times over: seconds apart, broken or not.
    quick(what, 2500, () => {
      for (let i = 0; i < 4; i++) {
        const names = new Set(["e", `other${i}`]);
        recordsAreEdges(names, program);
        rowsAreNeighbours(names, program);
        rowsAreWalked(names, program);
      }
    });
  });
}

test("a thousand lists under the same name are one question about the source", () => {
  const lines = [...Array.from({ length: 64 }, (_, i) => `v${i} = g[u]`), ...Array.from({ length: 1_500 }, (_, i) => `t${i} = ${i} + u`)];
  const program = new Program([{ lines }], new Set(["f"]));
  quick("1000 lists named g", 1000, () => {
    for (let i = 0; i < 1_000; i++) assert.equal(rowsAreNeighbours(new Set(["g"]), program), false);
  });
});

test("lists under thousands of different names do not each cost a reading of the source", () => {
  const lines = [...Array.from({ length: 64 }, (_, i) => `v${i} = g[u]`), ...Array.from({ length: 1_500 }, (_, i) => `t${i} = ${i} + u`)];
  const program = new Program([{ lines }], new Set(["f"]));
  quick("2000 differently named lists", 4000, () => {
    for (let i = 0; i < 2_000; i++) assert.equal(rowsAreNeighbours(new Set(["g", `alias${i}`]), program), false);
  });
});

test("a wall of decorator lines is not walked again for every frame", () => {
  const events = readFileSync(new URL("../../fixtures/regress/buckets.avtrace", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const source = events.find((e) => e.k === "source");
  const enter = events.find((e) => e.k === "frame.enter");
  const frames = Array.from({ length: 2_000 }, (_, i) => ({ ...enter, fr: 1_000 + i, parent: undefined, fn: { ...enter.fn, fid: source.fid, line: 1 }, args: [] }));
  const end = events.findIndex((e) => e.k === "session.end");
  const all = [...events.slice(0, end), ...frames, ...events.slice(end)].map((e, seq) => ({ ...e, seq }));
  const stream = new IrStream();
  stream.pushText(all.map((e) => JSON.stringify(e.k === "source" ? { ...e, text: "@\n".repeat(200_000) } : e)).join("\n") + "\n");
  quick("2000 frames under 200,000 decorator lines", 4000, () => assert.ok(engineOf(analyse(stream))));
});

test("a window search over thousands of copied bounds stays fast", () => {
  const text = ["while lo <= hi:", ...Array.from({ length: 5_000 }, (_, i) => `n${i} = lo`), ...Array.from({ length: 5_000 }, () => "x[z]")].join("\n");
  quick("5000 copied bounds", 1000, () => assert.equal(boundsIndex(text, "x", "lo", "hi"), false));
});

// A recording's field types are not checked: a line can arrive as text, and a header can be any length.
for (const [what, text, line] of [
  ["line numbers given as text", "@\n".repeat(200_000), (i: number) => String(5_000 + i)],
  ["a header line of a million blanks", " ".repeat(1_000_000), () => 1],
] as const) {
  test(`frames with ${what} are drawn quickly`, () => {
    const events = readFileSync(new URL("../../fixtures/regress/buckets.avtrace", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const source = events.find((e) => e.k === "source");
    const enter = events.find((e) => e.k === "frame.enter");
    const frames = Array.from({ length: 2_000 }, (_, i) => ({ ...enter, fr: 1_000 + i, parent: undefined, fn: { ...enter.fn, fid: source.fid, line: line(i) }, args: [] }));
    const end = events.findIndex((e) => e.k === "session.end");
    const all = [...events.slice(0, end), ...frames, ...events.slice(end)].map((e, seq) => ({ ...e, seq }));
    const stream = new IrStream();
    stream.pushText(all.map((e) => JSON.stringify(e.k === "source" ? { ...e, text } : e)).join("\n") + "\n");
    quick(what, 4000, () => assert.ok(engineOf(analyse(stream))));
  });
}

// Patterns read the line each event is on, so one line's cost is paid once per event.
const LINE_SHAPES: [string, string][] = [
  ["a long run of blanks", " ".repeat(4_000)],
  ["a long word", "x".repeat(20_000)],
  ["words and blank runs", `x${" ".repeat(250)}`.repeat(20)],
  ["open brackets", "a[".repeat(5_000)],
  ["open calls", "f(".repeat(5_000)],
  ["a chain of members", "a.".repeat(5_000)],
  ["a list of names", "a, ".repeat(5_000)],
  ["comparisons", "a < ".repeat(5_000)],
];
for (const [what, shape] of LINE_SHAPES) {
  test(`a recording whose every line is ${what} is analysed and drawn quickly`, () => {
    const events = readFileSync(new URL("../../fixtures/regress/buckets.avtrace", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const all = events.flatMap((e) => (e.k === "line" ? Array.from({ length: 10 }, () => e) : [e])).map((e, seq) => ({ ...e, seq }));
    const stream = new IrStream();
    stream.pushText(all.map((e) => JSON.stringify(e.k === "source" ? { ...e, text: Array.from({ length: e.text.split("\n").length }, () => shape).join("\n") } : e)).join("\n") + "\n");
    quick(what, 5000, () => assert.ok(engineOf(analyse(stream))));
  });
}

/** A recording of `events` stops on the first line of `text`, with one list called `a` in hand. */
function stopsOn(text: string, events: number): IrStream {
  const stops = Array.from({ length: events }, () => ({ k: "line", fr: 1, lane: 0, loc: { f: 1, l: 1 } }));
  const all = [
    { k: "source", fid: 1, path: "m.py", sha256: "0", lang: "python", text },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>", fid: 1, line: 1 }, args: [] },
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 1, items: [{ t: "int", v: 0 }] } },
    { k: "var.set", fr: 1, name: "a", scope: "local", v: { t: "ref", oid: 1 } },
    ...stops,
    { k: "session.end", outcome: "return", complete: true, events: 0, dropped: 0 },
  ];
  const stream = new IrStream();
  stream.pushText([header, ...all.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e }))].map((e) => JSON.stringify(e)).join("\n") + "\n");
  return stream;
}

// Lines that the shapes above do not make: each needs a keyword, or brackets that close.
const RUN = " ".repeat(256);
const PARSED_LINES: [string, string, number][] = [
  ["a for header with no colon", `for${RUN}x${RUN}in${RUN}${"x".repeat(1_200)}`, 1],
  ["a return with if and no else", `return if${RUN}x${`${RUN}x`.repeat(5)}`, 200],
  ["subscripts nested hundreds deep", `${"a[".repeat(650)}0${"]".repeat(650)}`, 30],
];
for (const [what, line, events] of PARSED_LINES) {
  test(`a recording that stops on ${what} is analysed quickly`, () => {
    const stream = stopsOn(line, events);
    quick(what, 3000, () => assert.ok(analyse(stream)));
  });
}

test("finding where a statement starts does not walk the file again for every write", () => {
  const lines = Array.from({ length: 100_000 }, () => "a,");
  const write = { seq: 1, k: "var.set", loc: { f: 1, l: lines.length }, name: "a", fr: 1 } as never;
  const events = [write];
  quick("1000 writes under 100,000 open lines", 2000, () => {
    for (let i = 0; i < 1_000; i++) causalLoc(events, write, (at) => lines[at!.l - 1], 0, true);
  });
  // Too far up to say where it starts: the line the debugger stopped on is kept.
  assert.deepEqual(causalLoc(events, write, (at) => lines[at!.l - 1], 0, true), { f: 1, l: lines.length });
});

test("a split statement still starts where it starts, comments and all", () => {
  const lines = ["done = 1;", "total = first + /* why, */", "    second + // and", "    third;"];
  const write = { seq: 1, k: "var.set", loc: { f: 1, l: 4 }, name: "total", fr: 1 } as never;
  assert.deepEqual(causalLoc([write], write, (at) => lines[at!.l - 1], 0, true), { f: 1, l: 2 });
});

