/** A write to an object's field says which field and what it now holds. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

test("a field write on a linked object names the field and the value", () => {
  let seq = 1;
  const ev = (rest: Record<string, unknown>) => ({ seq: seq, t: seq++, p: "reconstructed", ...rest }) as AvtraceLine;
  const str = (v: string) => ({ t: "str", v });
  const line = () => ev({ k: "line", fr: 1, lane: 0, loc: { f: 1, l: 1 } });
  const make = (oid: number, name: string) => [
    ev({ k: "obj.new", oid, gen: 1, type: { name: "Gear", kind: "object" }, snap: { kind: "object", attrs: {}, len: 0 } }),
    ev({ k: "var.set", fr: 1, scope: "local", name, v: { t: "ref", oid } }),
    ev({ k: "obj.mut", oid, op: "attr.set", path: [str("teeth")], v: { t: "int", v: oid * 4 } }),
    ev({ k: "obj.mut", oid, op: "attr.set", path: [str("turns")], v: { t: "int", v: 0 } }),
    ev({ k: "obj.mut", oid, op: "attr.set", path: [str("mesh")], v: { t: "none" } }),
  ];
  const lines: AvtraceLine[] = [
    ev({ k: "source", fid: 1, path: "g.py", sha256: "0", lang: "py", text: "a.turns = 7\n" }),
    ev({ k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 1 }, args: [] }),
    ...make(2, "a"),
    ...make(3, "b"),
    ev({ k: "obj.mut", oid: 2, op: "attr.set", path: [str("mesh")], v: { t: "ref", oid: 3 } }),
    line(),
    ev({ k: "obj.mut", oid: 2, op: "attr.set", path: [str("turns")], old: { t: "int", v: 0 }, v: { t: "int", v: 7 } }),
    line(),
    ev({ k: "frame.exit", fr: 1, how: "return" }),
  ];
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "fields", created: "2026-01-01T00:00:00Z",
    producer: { lang: "py", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  const sentences = new Engine(s, recognize(s), { done: true }).steps.map((st) => st.sentence);
  const joined = sentences.join(" | ");
  assert.ok(sentences.some((t) => /^Set .+\.turns to 7$/.test(t)), joined);
  assert.equal(sentences.includes("Set a value"), false, joined);
});
