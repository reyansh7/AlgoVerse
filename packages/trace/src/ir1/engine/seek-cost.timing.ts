/**
 * Seeking must cost the size of what is drawn, not the size of the recording times
 * the length of the list: a scrub over a 6,000-element array once spent ~15 ms a step
 * copying its element ids once per marker and once per identity operation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { recognize } from "../recognize";
import { IrStream } from "../stream";
import { Engine } from "./engine";

function scan(n: number): IrStream {
  const stream = new IrStream();
  const int = (v: number) => ({ t: "int", v });
  const at = (l: number) => ({ f: 1, l });
  const rows: Record<string, unknown>[] = [
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: n, items: Array.from({ length: n }, (_, i) => int(i % 7)) } },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>", fid: 1, line: 1 }, args: [] },
    { k: "var.set", fr: 1, scope: "local", name: "a", v: { t: "ref", oid: 1 }, loc: at(1) },
    { k: "line", fr: 1, loc: at(1) },
    { k: "var.set", fr: 1, scope: "local", name: "count", v: int(0), loc: at(1) },
  ];
  let count = 0;
  for (let i = 0; i < n; i++) {
    rows.push({ k: "line", fr: 1, loc: at(2) }, { k: "var.set", fr: 1, scope: "local", name: "i", v: int(i), loc: at(2) }, { k: "line", fr: 1, loc: at(3) });
    rows.push({ k: "branch", fr: 1, taken: i % 7 > 0, loc: at(3) });
    if (i % 7 > 0) rows.push({ k: "line", fr: 1, loc: at(4) }, { k: "var.set", fr: 1, scope: "local", name: "count", v: int(++count), loc: at(4) });
  }
  rows.push({ k: "frame.exit", fr: 1, how: "return" });
  stream.sources.set(1, { fid: 1, path: "scan.py", text: "count = 0\nfor i in range(len(a)):\n    if a[i] > a[0]:\n        count += 1\n", lang: "python" });
  stream.events = rows.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as never;
  return stream;
}

test("scrubbing a long scan over a large array stays cheap per step", () => {
  const stream = scan(6000);
  const engine = new Engine(stream, recognize(stream), {});
  const stride = Math.max(1, Math.floor(engine.steps.length / 300));
  const began = performance.now();
  for (let i = 0; i < engine.steps.length; i += stride) engine.sceneAt(i);
  const took = performance.now() - began;
  // 300 seeks measured ~100 ms; the copies they replaced cost ~870 ms. Headroom both ways for a slow runner.
  assert.ok(took < 500, `300 seeks took ${took.toFixed(0)} ms`);
});
