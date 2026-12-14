import { test } from "node:test";
import assert from "node:assert/strict";
import { hiddenLabel, type ObjState } from "./replay.ts";
import { recognize } from "./recognize.ts";
import { analyse } from "./semantics.ts";
import { IrStream } from "./stream.ts";
import type { AvtraceLine } from "./types.ts";

const list = (count: number, trunc?: boolean): ObjState => ({
  oid: 1,
  type: { name: "list", kind: "list" },
  kind: "list",
  items: Array.from({ length: count }, (_, i) => ({ t: "int", v: i })),
  entries: [],
  trunc,
});

test("a fully recorded container counts what is not shown", () => {
  assert.equal(hiddenLabel(list(60), 60, 48), "+12");
  assert.equal(hiddenLabel(list(10), 10, 48), "");
});

test("a cut container never states a count it does not know", () => {
  assert.equal(hiddenLabel(list(1000, true), 1000, 48), "+ more");
  assert.equal(hiddenLabel(list(3, true), 3, 48), "+ more");
});
test("a list cut at the recording limit is not drawn as a chart of all of it", () => {
  const s = new IrStream();
  const line = (seq: number, rest: Record<string, unknown>) => ({ seq, t: seq, p: "observed", ...rest }) as AvtraceLine;
  const items = [1, 2, 3].map((v) => ({ t: "int", v }));
  [
    { seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "cut", created: "2026-01-01T00:00:00Z",
      producer: { lang: "python", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
      clock: { unit: "ns", kind: "monotonic" } } as unknown as AvtraceLine,
    line(1, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 3000, items, trunc: true } }),
    line(2, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] }),
    line(3, { k: "var.set", fr: 1, scope: "local", name: "xs", v: { t: "ref", oid: 1 } }),
    line(4, { k: "obj.mut", oid: 1, op: "set", path: [0], v: { t: "int", v: 7 }, old: { t: "int", v: 1 } }),
    line(5, { k: "frame.exit", fr: 1, how: "return" }),
    line(6, { k: "session.end", outcome: "return", complete: true, events: 6, dropped: 0 }),
  ].forEach((l) => s.push(l));

  assert.notEqual(analyse(s).scene, "array");
  assert.ok(!recognize(s).structures.some((found) => found.oids.includes(1)), "a cut list became a panel");
});
