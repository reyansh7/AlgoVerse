/** A record of a known kind that lacks what analysis reads is refused, not dereferenced. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import { checkEvents } from "./validate";

const HEADER = {
  seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "s", created: "2026-01-01T00:00:00Z",
  producer: { lang: "python", runtime: "3", adapter: "a", adapter_version: "1", backend: "b" }, clock: { unit: "ns", kind: "monotonic" },
};
const LIST = { name: "list", kind: "list" };
const GOOD = [
  { k: "source", fid: 1, path: "main.py", sha256: "0".repeat(64), lang: "python", text: "a = [1]\n" },
  { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>" } },
  { k: "obj.new", oid: 1, gen: 1, type: LIST, snap: { kind: "list", items: [{ t: "int", v: 1 }], len: 1 } },
  { k: "var.set", fr: 1, scope: "local", name: "a", v: { t: "ref", oid: 1 }, loc: { f: 1, l: 1 } },
];
const BAD: [string, Record<string, unknown>][] = [
  ["snap", { k: "obj.new", oid: 2, gen: 1, type: LIST }],
  ["snap", { k: "obj.new", oid: 2, gen: 1, type: LIST, snap: { kind: "list", items: [null], len: 1 } }],
  ["snap", { k: "obj.new", oid: 2, gen: 1, type: LIST, snap: { kind: "dict", entries: [[{ t: "int", v: 1 }]], len: 1 } }],
  ["type", { k: "obj.new", oid: 2, gen: 1, snap: { kind: "list", items: [], len: 0 } }],
  ["type", { k: "obj.new", lane: 0, oid: 2, type: "list", items: [] }], // the shape of the QA probe
  ["v", { k: "var.set", fr: 1, scope: "local", name: "x" }],
  ["v", { k: "obj.mut", oid: 1, op: "append" }],
  ["perm", { k: "obj.mut", oid: 1, op: "reorder", perm: 3 }],
  ["fn", { k: "frame.enter", fr: 2, lane: 0 }],
  ["args", { k: "frame.enter", fr: 2, lane: 0, fn: { name: "f" }, args: [null] }],
  ["args", { k: "call.native", fr: 1, fn: "heapq.heappush", args: 1 }],
  ["l", { k: "compare", fr: 1, loc: { f: 1, l: 1 }, op: "<", result: true }],
  ["exc", { k: "exc.raise", fr: 1 }],
  ["loc", { k: "line", fr: 1 }],
  ["loc", { k: "var.del", scope: "local", name: "a", loc: null }],
  ["text", { k: "source", fid: 2, path: "b.py", sha256: "0".repeat(64), lang: "python", text: 5 }],
];
const END = { k: "session.end", outcome: "return", complete: true, events: 0, dropped: 0 };

function streamOf(events: Record<string, unknown>[]): IrStream {
  const s = new IrStream();
  s.push(JSON.stringify(HEADER));
  events.forEach((e, i) => s.push(JSON.stringify({ seq: i + 1, t: i + 1, p: "observed", ...e })));
  return s;
}

for (const [i, [field, record]] of BAD.entries()) {
  test(`malformed record ${i} (${String(record.k)}, ${field}): analysis reports it and stops before it`, () => {
    const s = streamOf([...GOOD, record, END]);
    const a = analyse(s);
    assert.equal(s.events.length, GOOD.length);
    assert.equal(s.corrupt, true);
    assert.equal(s.ended, false, "a cut recording must not keep its end record");
    assert.equal(s.complete, false);
    assert.match(a.problems.join("\n"), new RegExp(`seq ${GOOD.length + 1}: a ${String(record.k)} record has a missing or unreadable "${field}"`));
  });
}

test("recognition and the engine check too, for callers that do not analyse", () => {
  const rec = recognize(streamOf([...GOOD, BAD[0][1], END]));
  const s = streamOf([...GOOD, BAD[4][1], END]);
  assert.doesNotThrow(() => new Engine(s, rec));
  assert.equal(s.events.length, GOOD.length);
});

test("a stream that grows is checked from where the last check stopped", () => {
  const s = streamOf(GOOD);
  checkEvents(s);
  assert.equal(s.corrupt, false);
  s.push(JSON.stringify({ seq: GOOD.length + 1, t: 9, p: "observed", ...BAD[4][1] }));
  checkEvents(s);
  assert.equal(s.events.length, GOOD.length);
  assert.equal(s.push(JSON.stringify({ seq: GOOD.length + 1, t: 10, p: "observed", ...END })), false);
});

test("unknown kinds and unknown fields are left alone", () => {
  const s = streamOf([...GOOD, { k: "x-anything", v: 3 }, { k: "later.kind" }, { k: "var.del", fr: 1, scope: "local", name: "a", more: null }, END]);
  checkEvents(s);
  assert.equal(s.corrupt, false);
  assert.equal(s.events.length, GOOD.length + 4);
});
