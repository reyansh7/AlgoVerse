/**
 * A producer that snapshots a whole dict at every mutation (JDI does for a HashMap)
 * must read the same as one that reports the key: one entry added, overwritten
 * or removed between two snapshots is that operation, not "the dict is replaced".
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IrStream } from "./stream";
import { semanticFingerprint } from "./semanticParity";
import type { AvtraceLine } from "./types";

const int = (v: number) => ({ t: "int" as const, v });
const entry = (k: number, v: number) => [int(k), int(v)];

function dictRun(snaps: ReturnType<typeof entry>[][], source: string): IrStream {
  let seq = 1;
  const ev = (rest: Record<string, unknown>) => ({ seq: seq++, t: seq, p: "observed", ...rest }) as AvtraceLine;
  const s = new IrStream();
  const lines: AvtraceLine[] = [
    { seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "d", created: "2026-01-01T00:00:00Z",
      producer: { lang: "java", runtime: "test", adapter: "test", adapter_version: "0", backend: "jdi" },
      clock: { unit: "ns", kind: "monotonic" } } as AvtraceLine,
    ev({ k: "source", fid: 1, path: "M.java", sha256: "0", lang: "java", text: source }),
    ev({ k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 1 }, args: [] }),
    ev({ k: "obj.new", oid: 1, gen: 1, type: { name: "java.util.HashMap", kind: "dict" }, snap: { kind: "dict", entries: [], len: 0 } }),
    ev({ k: "var.set", fr: 1, name: "m", scope: "local", v: { t: "ref", oid: 1 }, loc: { f: 1, l: 1 } }),
  ];
  snaps.forEach((entries, i) =>
    lines.push(ev({ k: "obj.mut", fr: 1, oid: 1, op: "replace", p: "reconstructed", loc: { f: 1, l: 2 + i },
      snap: { kind: "dict", entries, len: entries.length } })));
  lines.push(ev({ k: "session.end", outcome: "return", complete: true, events: seq, dropped: 0, exit_code: 0 }));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return s;
}

const SRC = "m.put(1, 1);\nm.put(2, 1);\nm.put(2, 2);\nm.remove(1);\n";

test("a whole-dict snapshot that adds, overwrites or removes one entry reads as that operation", () => {
  const fp = semanticFingerprint(dictRun([
    [entry(1, 1)],
    [entry(1, 1), entry(2, 1)],
    [entry(1, 1), entry(2, 2)],
    [entry(2, 2)],
  ], SRC));
  const ops = fp.ops.filter((o) => /^(insert|write|delete):/.test(o));
  assert.deepEqual(ops, ["insert:[1]", "insert:[2]", "write:[2]", "delete:[1]"]);
});

test("a snapshot that changes several entries at once stays a whole-dict replace", () => {
  const fp = semanticFingerprint(dictRun([[entry(1, 1), entry(2, 1)]], "m.putAll(other);\n"));
  assert.ok(!fp.ops.some((o) => o.startsWith("insert:[")), fp.ops.join(","));
});

test("an overwritten key keeps the value it replaced, so a lowered estimate still reads as one", () => {
  const fp = semanticFingerprint(dictRun([
    [entry(1, 9)],
    [entry(1, 4)],
  ], "m.put(1, 9);\nm.put(1, 4);\n"));
  assert.ok(!fp.ops.some((o) => o.startsWith("visit:")), fp.ops.join(","));
  assert.ok(fp.ops.some((o) => o === "insert:[1]") && fp.ops.some((o) => o === "write:[1]"), fp.ops.join(","));
});

test("emptying a one-entry map is not read as removing that key", () => {
  const fp = semanticFingerprint(dictRun([[entry(1, 1)], []], "m.put(1, 1);\nm.clear();\n"));
  assert.ok(!fp.ops.includes("delete:[1]"), fp.ops.join(","));
});
