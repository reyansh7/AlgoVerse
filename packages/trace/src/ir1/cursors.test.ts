import test from "node:test";
import assert from "node:assert/strict";
import { cursorTargets, discoverCursors, discoverWindows } from "./cursors";
import type { IrEvent } from "./types";

const set = (seq: number, name: string, n: number) =>
  ({ seq, k: "var.set", t: 0, p: "observed", lane: 0, fr: 1, scope: "local", name, v: { t: "int", v: n } }) as unknown as IrEvent;
const list = (seq: number, n: number) =>
  ({ seq, k: "obj.new", t: 0, p: "observed", oid: 1, gen: 1, type: { name: "list" }, snap: { kind: "list", items: Array.from({ length: n }, () => ({ t: "int", v: 0 })) } }) as unknown as IrEvent;

const SRC = [
  "def f(xs, want):",
  "    lo, hi = 0, len(xs) - 1",
  "    while lo <= hi:",
  "        mid = (lo + hi) // 2",
  "        if xs[mid] == want: return mid",
  "        lo = mid + 1",
  "    total = 0",
  "    return total",
].join("\n");

test("cursors: bounds that feed a subscript variable are cursors, accumulators are not (evidence, not names)", () => {
  const ev = [list(1, 10), set(2, "lo", 0), set(3, "hi", 9), set(4, "mid", 4), set(5, "lo", 5), set(6, "mid", 7), set(9, "hi", 6), set(7, "total", 3), set(8, "total", 6)];
  const got = discoverCursors(ev, [{ text: SRC }]);
  assert.deepEqual(new Set(got), new Set(["lo", "hi", "mid"]));
  assert.ok(!got.includes("total"));
});

test("cursors: renaming every variable changes nothing but the captions", () => {
  const renamed = SRC.replace(/\blo\b/g, "q1").replace(/\bhi\b/g, "q2").replace(/\bmid\b/g, "q3");
  const ev = [list(1, 10), set(2, "q1", 0), set(3, "q2", 9), set(4, "q3", 4), set(5, "q1", 5), set(6, "q3", 7), set(7, "q2", 6)];
  assert.deepEqual(new Set(discoverCursors(ev, [{ text: renamed }])), new Set(["q1", "q2", "q3"]));
});

test("cursor targets: a cursor addresses only the sequence it subscripts (left[i] is not a[k])", () => {
  const src = "while i < len(left):\n    a[k] = left[i]\n    k += 1\n    i += 1\n";
  const t = cursorTargets([{ text: src }]);
  assert.deepEqual([...(t.get("i") ?? [])], ["left"]);
  assert.deepEqual([...(t.get("k") ?? [])], ["a"]);
});

test("cursors: a one-shot iterator of sources is fully consumed (regression: derivation pass saw nothing)", () => {
  const ev = [list(1, 10), set(2, "lo", 0), set(3, "hi", 9), set(4, "mid", 4), set(5, "lo", 5), set(6, "hi", 6)];
  const it = new Map([[1, { text: SRC }]]).values();
  assert.ok(discoverCursors(ev, it).includes("hi"));
});


test("windows: slice and while lo<=hi pairs are discovered from source evidence", () => {
  assert.deepEqual(discoverWindows([{ text: "while lo <= hi:\n    mid = (lo + hi) // 2\n" }]), [["lo", "hi"]]);
  assert.deepEqual(discoverWindows([{ text: "while left < right:\n    pass\n" }]), [["left", "right"]]);
  assert.deepEqual(discoverWindows([{ text: "s = t[left:right]\n" }]), [["left", "right"]]);
  assert.deepEqual(discoverWindows([{ text: "t.substring(i, j)\n" }]), [["i", "j"]]);
  assert.deepEqual(discoverWindows([{ text: "print(a[k])\n" }]), []);
  // Jump-style for-loop window: both ends must be bare identifiers.
  assert.deepEqual(discoverWindows([{ text: "for (int i = l; i <= r; i++) {\n  farthest = Math.max(i + nums[i], farthest);\n}\n" }]), [["l", "r"]]);
  assert.deepEqual(discoverWindows([{ text: "for (int i = 0; i < n; i++) {}\n" }]), []);
  assert.deepEqual(discoverWindows([{ text: "for i in range(lo, hi):\n  pass\n" }]), [["lo", "hi"]]);
});

test("a bound that never moved is a cursor when the source can move it from an index", () => {
  const set = (name: string, v: number) => ({ k: "var.set", name, v: { t: "int", v } }) as never;
  const list = { k: "obj.new", snap: { items: [1, 2, 3, 4, 5] } } as never;
  const text = "lo, hi = 0, 4\nwhile lo <= hi:\n    m = (lo + hi) // 2\n    if a[m] < t:\n        lo = m + 1\n    else:\n        hi = m - 1\n";
  const events = [list, set("lo", 0), set("hi", 4), set("m", 2), set("lo", 3), set("m", 3)];
  assert.deepEqual(discoverCursors(events, [{ text }]).sort(), ["hi", "lo", "m"]);
  assert.deepEqual(discoverCursors([list, set("k", 2)], [{ text: "k = 2\nprint(a[k])\n" }]), []);
});
