import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import type { IrEvent } from "./types";
import { assignsName, causalLoc } from "./attribution";
import { discoverCursors, cursorTargets } from "./cursors";

const SRC = [
  "class Solution {",
  "int jump(int[] nums) {",
  "int n = nums.length;",
  "int r = 0;",
  "int l = 0;",
  "int jump = 0;",
  "while (r < n - 1) {",
  "int farthest = 0;",
  "for (int i = l; i <= r; i++) {",
  "farthest = Math.max(i + nums[i], farthest);",
  "}",
  "l = r + 1;",
  "r = farthest;",
  "jump++;",
  "}",
  "return jump;",
  "}",
  "}",
].join("\n");
// 1-based: for = 9, max = 10, l = 12, r = 13. The test below uses the user's shape:
// observed stops land on the following line.

const lines = (text: string) => (loc?: { f: number; l: number }) => (loc ? text.split("\n")[loc.l - 1] ?? "" : "");

test("equality and comparisons are not treated as assignments", () => {
  assert.equal(assignsName("if (x == 1) {", "x"), false);
  assert.equal(assignsName("if (x != 1) {", "x"), false);
  assert.equal(assignsName("while (x <= 1) {", "x"), false);
  assert.equal(assignsName("x = 1;", "x"), true);
  assert.equal(assignsName("x += 1;", "x"), true);
});

test("a for-loop binding does not reuse an older initializer as the cause", () => {
  const text = "x = 0\nfor x in [1, 2]:\n  print(x)\n";
  const events: IrEvent[] = [
    { seq: 1, t: 1, p: "observed", k: "line", fr: 1, loc: { f: 1, l: 1 } },
    { seq: 2, t: 2, p: "observed", k: "var.set", fr: 1, scope: "local", name: "x", v: { t: "int", v: 0 }, loc: { f: 1, l: 1 } },
    { seq: 3, t: 3, p: "observed", k: "line", fr: 1, loc: { f: 1, l: 2 } },
    { seq: 4, t: 4, p: "observed", k: "var.set", fr: 1, scope: "local", name: "x", v: { t: "int", v: 1 }, loc: { f: 1, l: 2 } },
  ];
  assert.deepEqual(causalLoc(events, events[3], lines(text)), { f: 1, l: 2 });
});

test("a store observed on the next line is attributed to the statement that writes it", () => {
  const text = SRC;
  const ev = (seq: number, k: string, extra: Record<string, unknown>) =>
    ({ seq, t: seq, p: "observed", k, ...extra }) as IrEvent;
  const events = [
    ev(1, "frame.enter", { fr: 2, fn: { name: "jump" } }),
    ev(2, "line", { fr: 2, loc: { f: 1, l: 10 } }),
    ev(3, "var.set", { fr: 2, name: "farthest", v: { t: "int", v: 4 }, loc: { f: 1, l: 9 } }),
    ev(4, "line", { fr: 2, loc: { f: 1, l: 9 } }),
    ev(5, "line", { fr: 2, loc: { f: 1, l: 10 } }),
    ev(6, "var.set", { fr: 2, name: "l", v: { t: "int", v: 3 }, loc: { f: 1, l: 13 } }),
  ];
  assert.equal(assignsName("farthest = Math.max(i + nums[i], farthest);", "farthest"), true);
  assert.equal(assignsName("for (int i = l; i <= r; i++) {", "farthest"), false);
  assert.deepEqual(causalLoc(events, events[2], lines(text)), { f: 1, l: 10 });
  assert.deepEqual(causalLoc(events, events[5], lines(text)), { f: 1, l: 12 });
  const renamed = text.replace(/\bfarthest\b/g, "reach").replace(/\bl\b/g, "lo");
  const renamedEvents = events.map((e) => e.k === "var.set" && e.name === "farthest" ? { ...e, name: "reach" } : e.k === "var.set" && e.name === "l" ? { ...e, name: "lo" } : e);
  assert.deepEqual(causalLoc(renamedEvents, renamedEvents[2], lines(renamed)), { f: 1, l: 10 });
});

test("two possible writers between stops leave the observed line unchanged", () => {
  const text = "x = 0;\na = 1;\na = 2;\ny = a;\n";
  const line = (seq: number, l: number): IrEvent =>
    ({ seq, t: seq, p: "observed", k: "line", fr: 1, loc: { f: 1, l } }) as IrEvent;
  const store = { seq: 2, t: 2, p: "observed", k: "var.set", fr: 1, name: "a", v: { t: "int", v: 2 }, loc: { f: 1, l: 4 } } as IrEvent;
  const events = [line(1, 1), store];
  assert.deepEqual(causalLoc(events, store, lines(text)), { f: 1, l: 4 });
});

test("a read-only numeric argument uses Engine array panel, and an unchanged max is still a step", () => {
  const text = [
    "class S {",
    "int run(int[] nums) {",
    "int far = 0;",
    "for (int i = lo; i <= hi; i++) {",
    "far = Math.max(i + nums[i], far);",
    "}",
    "lo = hi + 1;",
    "hi = far;",
    "return far;",
    "}",
    "}",
  ].join("\n");
  const int = (v: number) => ({ t: "int" as const, v });
  const ref = { t: "ref" as const, oid: 1 };
  const events: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "int[]", kind: "list" }, snap: { kind: "list", len: 5, items: [2, 3, 1, 1, 4].map(int) } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 1 }, args: [] },
    { k: "frame.enter", fr: 2, lane: 0, fn: { name: "run", fid: 1, line: 2 }, args: [{ name: "nums", v: ref }] },
    { k: "var.set", fr: 2, scope: "local", name: "nums", v: ref, loc: { f: 1, l: 2 } },
    { k: "var.set", fr: 2, scope: "local", name: "far", v: int(4), loc: { f: 1, l: 3 } },
    { k: "var.set", fr: 2, scope: "local", name: "lo", v: int(1), loc: { f: 1, l: 3 } },
    { k: "var.set", fr: 2, scope: "local", name: "hi", v: int(2), loc: { f: 1, l: 3 } },
    { k: "var.set", fr: 2, scope: "local", name: "i", v: int(2), loc: { f: 1, l: 5 } },
    { k: "line", fr: 2, loc: { f: 1, l: 5 } },
    { k: "line", fr: 2, loc: { f: 1, l: 7 } }, // the max statement finished
    { k: "var.set", fr: 2, scope: "local", name: "lo", v: int(3), loc: { f: 1, l: 8 } },
  ];
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "S.java", text });
  stream.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed" as const, ...e }) as IrEvent);
  stream.header = {
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "t", created: "2026-01-01T00:00:00Z",
    producer: { lang: "java", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  };
  stream.sources.set(1, { fid: 1, path: "S.java", text, lang: "java" });
  const a = analyse(stream);
  assert.equal(a.scene, "structures");
  assert.ok(a.engine?.panels.some((p) => p.kind === "array"));
  const keep = a.steps.find((s) => /far stays 4/.test(s.sentence));
  assert.ok(keep, a.steps.map((s) => `${s.line ?? "-"} ${s.sentence}`).join("\n"));
  assert.equal(keep!.line, 5);
  const moved = a.steps.find((s) => /lo changes from 1 to 3|lo = hi \+ 1/.test(s.sentence));
  assert.ok(moved, a.steps.map((s) => `${s.line ?? "-"} ${s.sentence}`).join("\n"));
  assert.equal(moved!.line, 7);
});

test("loop bounds of a subscripted iterator are cursors on that sequence", () => {
  const text = "for (int i = lo; i <= hi; i++) {\n  far = Math.max(i + nums[i], far);\n}\n";
  const set = (name: string, v: number, seq: number) =>
    ({ seq, k: "var.set", t: 0, p: "observed", fr: 1, scope: "local", name, v: { t: "int", v } }) satisfies IrEvent;
  const zero = { t: "int" as const, v: 0 };
  const list = { seq: 1, k: "obj.new", t: 0, p: "observed", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 5, items: [zero, zero, zero, zero, zero] } } satisfies IrEvent;
  const names = discoverCursors([
    list, set("i", 0, 2), set("i", 2, 3), set("lo", 0, 4), set("lo", 1, 5), set("hi", 2, 6), set("hi", 4, 7), set("far", 4, 8),
  ], [{ text }]);
  assert.ok(names.includes("i") && names.includes("lo") && names.includes("hi"));
  assert.ok(!names.includes("far"));
  assert.deepEqual([...(cursorTargets([{ text }]).get("lo") ?? [])], ["nums"]);
});

test("repeated updates of one variable stay separate steps", () => {
  const text = "count = 0;\ncount++;\n";
  const int = (v: number) => ({ t: "int" as const, v });
  const ref = { t: "ref" as const, oid: 1 };
  const events: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "int[]", kind: "list" }, snap: { kind: "list", len: 3, items: [1, 2, 3].map(int) } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 1 }, args: [] },
    { k: "frame.enter", fr: 2, lane: 0, fn: { name: "solve", fid: 1, line: 1 }, args: [{ name: "a", v: ref }] },
    { k: "var.set", fr: 2, scope: "local", name: "a", v: ref, loc: { f: 1, l: 1 } },
    { k: "var.set", fr: 2, scope: "local", name: "count", v: int(0), loc: { f: 1, l: 1 } },
  ];
  for (let n = 1; n <= 6; n++) events.push({ k: "var.set", fr: 2, scope: "local", name: "count", v: int(n), loc: { f: 1, l: 2 } });
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, path: "t.cpp", text });
  stream.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed" as const, ...e }) as IrEvent);
  const a = analyse(stream);
  const counts = a.steps.filter((s) => /^count changes from/.test(s.sentence));
  assert.equal(counts.length, 6, a.steps.map((s) => s.sentence).join(" | "));
  assert.deepEqual(counts.map((s) => [s.sentence, s.line]), [0, 1, 2, 3, 4, 5].map((n) => [`count changes from ${n} to ${n + 1}`, 2]));
  assert.ok(counts.every((s) => !s.sentence.includes("count = 1, count")));
  assert.ok(a.steps.every((s) => !/edge/i.test(s.sentence) && s.label !== "Inspect edge"));
});

test("a store on a continuation line belongs to the statement's first line", () => {
  const source = ["", "if (ready)", "  total = f(1)", "      + g(4);", "count = 1;"];
  const lineAt = (loc: { l: number } | undefined) => source[loc?.l ?? 0] ?? "";
  const store = (l: number) => ({ seq: 1, k: "var.set", t: 0, p: "observed", fr: 1, name: "total", v: { t: "int", v: 5 }, loc: { f: 1, l } }) as IrEvent;
  assert.equal(causalLoc([store(3)], store(3), lineAt, 0, true)?.l, 2, "the sum starts on its own line, not on the if");
  assert.equal(causalLoc([store(4)], store(4), lineAt, 0, true)?.l, 4);
  for (const [above, line] of [["use(p);", "*p = 5;"], ["y = 1  # sum (", "x = 2"], ["a = 1; /* note */", "b = 2;"]]) {
    const two = ["", above, line];
    assert.equal(causalLoc([store(2)], store(2), (l) => two[l?.l ?? 0] ?? "", 0, true)?.l, 2, line);
  }
});

test("a producer that locates stores on the statement that ran is not second-guessed", () => {
  const set = (seq: number, v: number, l: number) =>
    ({ seq, k: "var.set", t: 0, p: "observed", fr: 1, name: "t", v: { t: "int", v }, loc: { f: 1, l } }) as IrEvent;
  const line = (seq: number, l: number) => ({ seq, k: "line", t: 0, p: "observed", fr: 1, loc: { f: 1, l } }) as IrEvent;
  const source = ["", "t = 1", "while c:", "    t = 0"];
  const lineAt = (loc: { l: number } | undefined) => source[loc?.l ?? 0] ?? "";
  // A block's local re-declared with the value it had last time round.
  const again = set(3, 0, 3);
  const events = [set(1, 0, 3), line(2, 1), again];
  assert.equal(causalLoc(events, again, lineAt, 2)?.l, 1, "an unmarked recording still gets the delayed-stop repair");
  assert.equal(causalLoc(events, again, lineAt, 2, true)?.l, 3);
});
