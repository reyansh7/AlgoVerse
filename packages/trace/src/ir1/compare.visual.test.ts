/**
 * Indexed comparisons (string characters and list slots) become one step that
 * names both operands, the verdict, and the returned index. The cases here are
 * not the palindrome example: a mirrored scan, a run of mismatches, an empty
 * text, and a list of adjacent equals.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize, STR_CELL } from "./recognize";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

const SRC = [
  "def scan(text):",
  "    n = len(text)",
  "    i = 0",
  "    while i < n:",
  "        if text[i] == text[n - i - 1]:",
  "            return i",
  "        i = i + 1",
  "    return -1",
].join("\n");

function ev(seq: number, rest: Record<string, unknown>): AvtraceLine {
  return { seq, t: seq, p: "observed", ...rest } as AvtraceLine;
}

function stream(lines: AvtraceLine[]): IrStream {
  const s = new IrStream();
  const header: AvtraceLine = {
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "cmp", created: "2026-01-01T00:00:00Z",
    producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  };
  assert.ok(s.push(header));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return s;
}

function scan(text: string, branches: { i: number; n: number; taken: boolean }[], ret: number) {
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "scan.py", sha256: "0", lang: "python", text: SRC }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "scan", fid: 1, line: 1 }, args: [{ name: "text", v: { t: "str", v: text } }] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "text", v: { t: "str", v: text } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "n", v: { t: "int", v: text.length } }),
  ];
  for (const b of branches) {
    lines.push(ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: b.i } }));
    lines.push(ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 5 } }));
    lines.push(ev(seq++, { k: "branch", fr: 1, loc: { f: 1, l: 5 }, dir: b.taken ? "taken" : "not_taken", x: { py: { jump_if: true } } }));
  }
  lines.push(ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: ret }, loc: { f: 1, l: ret < 0 ? 8 : 6 } }));
  lines.push(ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }));
  return stream(lines);
}

function compares(eng: Engine) {
  return eng.steps.filter((s) => s.primitive === "compare");
}

function grid(source: string, stops: number[], lang = "java") {
  let seq = 1;
  const ref = (oid: number) => ({ t: "ref", oid });
  const int = (v: number) => ({ t: "int", v });
  const list = (oid: number, items: unknown[]) => ev(seq++, { k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items } });
  const lines = [
    ev(seq++, { k: "source", fid: 1, path: "scan", sha256: "0", lang, text: source }),
    list(2, [int(0), int(1)]), list(3, [int(1), int(1)]), list(1, [ref(2), ref(3)]),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "scan", fid: 1, line: 1 }, args: [{ name: "board", v: ref(1) }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "board", scope: "local", v: ref(1) }),
  ];
  for (const row of stops) {
    lines.push(ev(seq++, { k: "var.set", fr: 1, name: "row", scope: "local", v: int(row) }));
    lines.push(ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 1 } }));
  }
  const s = stream(lines);
  return new Engine(s, recognize(s));
}

test("one stop expands to reached predicates with exact locations, evidence and reversible cell movement", () => {
  const eng = grid("if (board[row][0] == 0\n || (row > 0 && board[row - 1][1] == 1)) {\n continue;\n}", [0, 1]);
  const steps = eng.steps.filter((s) => s.op?.decision);
  assert.deepEqual(steps.map((s) => [s.line, s.op?.targets[0].path, s.op?.decision?.effect]), [
    [1, [0, 0], "continue"], [1, [1, 0], "check next condition"], [2, [0, 1], "continue"],
  ]);
  assert.equal(steps[2].op?.decision?.confirmed, false);
  assert.deepEqual(steps[1].evidence, steps[2].evidence);
  const last = eng.sceneAt(steps[2].i);
  assert.ok(last.marks.some((m) => m.id === "m:1:0,1" && m.role === "match"));
  const prior = eng.sceneAt(steps[1].i);
  assert.ok(prior.marks.some((m) => m.id === "m:1:1,0" && m.role === "differ"));
  assert.notEqual(prior.marks.find((m) => m.id === "axis:1:col")?.x, last.marks.find((m) => m.id === "axis:1:col")?.x);
  assert.deepEqual(eng.sceneAt(steps[2].i), last);
});

test("a deciding scalar guard does not attach continue to an earlier cell compare", () => {
  // board[0][0] == 0 is false (cell holds 1); row > 0 decides continue but has no visual target.
  let seq = 1;
  const ref = (oid: number) => ({ t: "ref", oid });
  const int = (v: number) => ({ t: "int", v });
  const list = (oid: number, items: unknown[]) => ev(seq++, { k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items } });
  const source = "if (board[0][0] == 0 || row > 0) {\n continue;\n}";
  const lines = [
    ev(seq++, { k: "source", fid: 1, path: "scan", sha256: "0", lang: "java", text: source }),
    list(2, [int(1), int(1)]), list(3, [int(1), int(1)]), list(1, [ref(2), ref(3)]),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "scan", fid: 1, line: 1 }, args: [{ name: "board", v: ref(1) }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "board", scope: "local", v: ref(1) }),
    ev(seq++, { k: "var.set", fr: 1, name: "row", scope: "local", v: int(1) }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 1 } }),
  ];
  const s = stream(lines);
  const eng = new Engine(s, recognize(s));
  const steps = eng.steps.filter((st) => st.op?.decision);
  assert.ok(steps.length >= 1, `decisions=${steps.length}`);
  // Deciding predicate has no target: do not attach continue to the earlier cell compare.
  assert.equal(steps[0].op?.decision?.effect, "check next condition");
  assert.ok(steps.every((st) => st.op?.decision?.effect !== "continue"), steps.map((st) => st.op?.decision?.effect).join(","));
});

test("nested reads keep both indexes and unknown guards never claim the right operand", () => {
  for (const lang of ["python", "cpp", "java"]) {
    const eng = grid("value = board[row][1]", [1], lang);
    assert.equal(eng.steps.find((s) => s.op?.op === "read")?.sentence, "Read cell [1][1] = 1");
    const guarded = grid(lang === "python" ? "if unknown() and board[row][1] == 1:" : "if (unknown() && board[row][1] == 1) {", [1], lang);
    assert.equal(guarded.steps.some((s) => s.op?.op === "compare" || s.op?.op === "read"), false);
  }
});

test("a string-only comparison is the studio scene, not a generic cursor", () => {
  const s = scan("abba", [{ i: 0, n: 4, taken: true }], 0);
  const a = analyse(s);
  assert.equal(a.scene, "structures");
  assert.ok(a.steps.some((st) => "primitive" in st && st.primitive === "compare" && /true/.test(st.sentence)));
});

test("a mirrored character compare lights both indexes, the verdict, and the return", () => {
  const eng = new Engine(scan("abba", [{ i: 0, n: 4, taken: true }], 0), recognize(scan("abba", [{ i: 0, n: 4, taken: true }], 0)));
  const step = compares(eng).at(-1);
  assert.ok(step, "no compare step");
  assert.match(step.sentence, /text\[i\] == text\[n - i - 1\]/);
  assert.match(step.sentence, /'a' == 'a'/);
  assert.match(step.sentence, /true/);
  const keys = new Set(step.hl.map(([k]) => k));
  assert.ok(keys.has("s:0") && keys.has("s:3"), [...keys].join(","));
  assert.ok([...keys].some((k) => k.startsWith("cmp:0>3")));
  const scene = eng.sceneAt(step.i);
  const cells = scene.marks.filter((m) => m.id === "s:0" || m.id === "s:3");
  assert.equal(cells.length, 2);
  assert.ok(cells.every((m) => m.role === "match"));
  assert.ok(scene.marks.some((m) => m.kind === "edge" && m.role === "match" && m.id.includes("cmp:")));
  assert.ok(scene.marks.some((m) => m.label === "✓"));
  const ret = eng.steps.find((s) => s.label === "Return");
  assert.ok(ret && ret.sentence.includes("0"));
  const back = eng.sceneAt(ret.i).marks.find((m) => m.id === "s:0");
  assert.equal(back?.role, "current");
  assert.ok(eng.steps.every((s) => !s.op || s.op.targets.every((t) => t.oid !== STR_CELL || typeof t.path?.[0] === "number")));
});

test("mismatches stay differ-coloured and a later match is a separate step", () => {
  const eng = new Engine(
    scan("abca", [{ i: 0, n: 4, taken: true }, { i: 1, n: 4, taken: false }, { i: 2, n: 4, taken: false }], 0),
    recognize(scan("abca", [{ i: 0, n: 4, taken: true }, { i: 1, n: 4, taken: false }, { i: 2, n: 4, taken: false }], 0)),
  );
  // First pair is equal ('a'=='a'); the function would have returned. This trace still
  // records a later unequal pair so both verdicts have to be distinguishable.
  const steps = compares(eng);
  assert.ok(steps.length >= 2, `compares=${steps.length}`);
  const differ = steps.find((s) => s.sentence.includes("false"));
  const match = steps.find((s) => s.sentence.includes("'a' == 'a'"));
  assert.ok(differ && match);
  const bad = eng.sceneAt(differ.i);
  assert.ok(bad.marks.some((m) => m.role === "differ" && m.id.startsWith("s:")));
  assert.ok(bad.marks.some((m) => m.label === "✗"));
});

test("an empty string draws no comparison and does not invent an index", () => {
  const eng = new Engine(scan("", [], -1), recognize(scan("", [], -1)));
  assert.equal(compares(eng).length, 0);
  assert.ok(eng.steps.every((s) => s.hl.every(([k]) => !k.startsWith("s:"))));
});

test("a single character is compared with itself and returned", () => {
  const eng = new Engine(scan("a", [{ i: 0, n: 1, taken: true }], 0), recognize(scan("a", [{ i: 0, n: 1, taken: true }], 0)));
  const step = compares(eng).at(-1);
  assert.ok(step);
  assert.match(step.sentence, /'a' == 'a'/);
  const scene = eng.sceneAt(step.i);
  assert.equal(scene.marks.find((m) => m.id === "s:0")?.role, "match");
  assert.ok(scene.marks.some((m) => m.label === "✓"));
});

test("a C-like strict equality still compares both characters", () => {
  const src = "int scan(const std::string& s) {\n  int n = (int)s.size();\n  for (int i = 0; i < n; i++) {\n    if (s[i] === s[n - i - 1]) return i;\n  }\n  return -1;\n}\n";
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "scan.cpp", sha256: "0", lang: "cpp", text: src }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "scan", fid: 1, line: 1 }, args: [{ name: "s", v: { t: "str", v: "kayak" } }] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "s", v: { t: "str", v: "kayak" } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "n", v: { t: "int", v: 5 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "branch", fr: 1, loc: { f: 1, l: 4 }, dir: "taken", x: { py: { jump_if: true } } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 0 }, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const s = stream(lines);
  const eng = new Engine(s, recognize(s));
  const step = compares(eng).at(-1);
  assert.ok(step, "C-like compare was dropped");
  assert.match(step.sentence, /s\[i\] === s\[n - i - 1\]/);
  assert.match(step.sentence, /'k' == 'k'/);
  assert.ok(step.hl.some(([k]) => k === "s:0") && step.hl.some(([k]) => k === "s:4"));
});

test("a C++ or Java line with no branch event still compares both indexes", () => {
  const src = "bool pair(const std::string& s) {\n  int n = (int)s.size();\n  int i = 0;\n  if (s[i] == s[n - i - 1]) return true;\n  return false;\n}\n";
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "pair.cpp", sha256: "0", lang: "cpp", text: src }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "pair", fid: 1, line: 1 }, args: [{ name: "s", v: { t: "str", v: "abba" } }] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "s", v: { t: "str", v: "abba" } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "n", v: { t: "int", v: 4 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "bool", v: true }, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const s = stream(lines);
  const a = analyse(s);
  const step = a.steps.find((st) => "primitive" in st && st.primitive === "compare");
  assert.ok(step, "line-only compare was dropped");
  assert.match(step.sentence, /s\[i\] == s\[n - i - 1\]/);
  assert.match(step.sentence, /'a' == 'a'/);
  assert.match(step.sentence, /true/);
});

test("a Java charAt comparison uses the recorded string", () => {
  const src = "class P {\n  static int hit(String s) {\n    int n = s.length();\n    int i = 0;\n    if (s.charAt(i) == s.charAt(n - i - 1)) return i;\n    return -1;\n  }\n}\n";
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "P.java", sha256: "0", lang: "java", text: src }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "hit", fid: 1, line: 2 }, args: [{ name: "s", v: { t: "str", v: "kayak" } }] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "s", v: { t: "str", v: "kayak" } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "n", v: { t: "int", v: 5 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 5 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const s = stream(lines);
  const eng = new Engine(s, recognize(s));
  const step = compares(eng).at(-1);
  assert.ok(step, "charAt compare was dropped");
  assert.match(step.sentence, /charAt/);
  assert.match(step.sentence, /'k' == 'k'/);
  assert.ok(step.hl.some(([k]) => k === "s:0") && step.hl.some(([k]) => k === "s:4"));
});

test("adjacent list slots are compared as a pair, not as two lone reads", () => {
  const src = ["def adjacent(xs):", "    i = 0", "    if xs[i] == xs[i + 1]:", "        return i", "    return -1"].join("\n");
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "adj.py", sha256: "0", lang: "python", text: src }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [{ t: "int", v: 4 }, { t: "int", v: 4 }, { t: "int", v: 9 }] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "adjacent", fid: 1, line: 1 }, args: [{ name: "xs", v: { t: "ref", oid: 1 } }] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "xs", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 3 } }),
    ev(seq++, { k: "branch", fr: 1, loc: { f: 1, l: 3 }, dir: "taken", x: { py: { jump_if: true } } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 0 }, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const s = stream(lines);
  const eng = new Engine(s, recognize(s));
  const step = compares(eng).at(-1);
  assert.ok(step, "no list compare");
  assert.match(step.sentence, /xs\[i\] == xs\[i \+ 1\]/);
  assert.match(step.sentence, /true/);
  const reads = eng.steps.filter((s) => s.primitive === "read" && s.line === 3);
  assert.equal(reads.length, 0, "the comparison was split into bare reads");
  const scene = eng.sceneAt(step.i);
  assert.ok(scene.marks.some((m) => m.kind === "edge" && m.role === "match"));
  assert.ok(scene.marks.filter((m) => m.role === "match" && m.kind === "rect").length >= 2);
});

test("a false and does not read or compare the operand that did not run", () => {
  const src = ["def gate(nums, i, ok):", "    if ok and nums[i] == 1:", "        return i", "    return -1"].join("\n");
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "gate.py", sha256: "0", lang: "python", text: src }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [{ t: "int", v: 1 }, { t: "int", v: 2 }, { t: "int", v: 3 }] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "gate", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "nums", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "ok", v: { t: "bool", v: false } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "branch", fr: 1, loc: { f: 1, l: 2 }, dir: "not_taken", x: { py: { jump_if: true } } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: -1 }, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const eng = new Engine(stream(lines), recognize(stream(lines)));
  const text = eng.steps.map((s) => s.sentence).join(" | ");
  assert.equal(eng.steps.some((s) => s.primitive === "compare" || s.primitive === "read"), false, text);
});

test("an and whose first operand holds still compares the operand that ran", () => {
  const src = ["def gate(nums, i, ok):", "    if ok and nums[i] == 1:", "        return i", "    return -1"].join("\n");
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "gate.py", sha256: "0", lang: "python", text: src }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3, items: [{ t: "int", v: 1 }, { t: "int", v: 2 }, { t: "int", v: 3 }] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "gate", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "nums", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "ok", v: { t: "bool", v: true } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "branch", fr: 1, loc: { f: 1, l: 2 }, dir: "taken", x: { py: { jump_if: true } } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: 0 }, loc: { f: 1, l: 3 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const eng = new Engine(stream(lines), recognize(stream(lines)));
  const step = compares(eng).at(-1);
  assert.ok(step, eng.steps.map((s) => s.sentence).join(" | "));
  assert.match(step.sentence, /nums\[i\] == 1/);
  assert.match(step.sentence, /true/);
});

test("a c-style and does not reconstruct the comparison after a false operand", () => {
  const src = ["int gate(int *nums, int i, int ok) {", "  if (ok && nums[i] == 1) return i;", "  return -1;", "}"].join("\n");
  let seq = 1;
  const lines: AvtraceLine[] = [
    ev(seq++, { k: "source", fid: 1, path: "gate.cpp", sha256: "0", lang: "cpp", text: src }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "vector", kind: "list" }, snap: { kind: "list", len: 3, items: [{ t: "int", v: 1 }, { t: "int", v: 2 }, { t: "int", v: 3 }] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "gate", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "nums", v: { t: "ref", oid: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "i", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "var.set", fr: 1, scope: "local", name: "ok", v: { t: "int", v: 0 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "frame.exit", fr: 1, how: "return", v: { t: "int", v: -1 }, loc: { f: 1, l: 3 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ];
  const eng = new Engine(stream(lines), recognize(stream(lines)));
  const text = eng.steps.map((s) => s.sentence).join(" | ");
  assert.equal(eng.steps.some((s) => s.primitive === "compare" || (s.primitive === "read" && s.line === 2)), false, text);
});
