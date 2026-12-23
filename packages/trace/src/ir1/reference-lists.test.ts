/** A list is drawn as links only when the program follows it, not when its small values happen to line up. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { engineOf, analyse } from "./semantics";
import { IrStream } from "./stream";

/** A list whose slot 0 holds 0, and a name whose successive values are 3, list[3], list[list[3]]. */
function titles(line: string, name: string): string[] {
  const s = new IrStream();
  s.push(JSON.stringify({ seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", producer: { lang: "python" } }));
  const items = [0, 0, 1, 1].map((v) => ({ t: "int", v }));
  const events: Record<string, unknown>[] = [
    { k: "source", fid: 1, path: "main.py", sha256: "0".repeat(64), lang: "python", text: `${line}\n` },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>" } },
    { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", items, len: 4 } },
    { k: "var.set", fr: 1, scope: "local", name: "table", v: { t: "ref", oid: 1 } },
    ...[3, 1, 0].map((v) => ({ k: "var.set", fr: 1, scope: "local", name, v: { t: "int", v }, loc: { f: 1, l: 1 } })),
    { k: "obj.mut", oid: 1, op: "set", path: [2], v: { t: "int", v: 1 }, old: { t: "int", v: 1 }, loc: { f: 1, l: 1 } },
  ];
  events.forEach((e, i) => s.push(JSON.stringify({ seq: i + 1, t: i + 1, p: "observed", ...e })));
  const engine = engineOf(analyse(s)) as unknown as { panels: { title: string; kind: string }[] };
  return engine.panels.filter((p) => p.kind === "array").map((p) => p.title);
}

for (const [line, name] of [
  ["x = table[x]", "x"],
  ["x = table[table[x]]", "x"],
  ["slow, fast = table[slow], table[table[fast]]", "fast"],
  ["x = table.get(x)", "x"],
  ["up = table[x]; x = up", "x"],
] as const) {
  test(`followed by ${line}: drawn as references`, () => {
    assert.deepEqual(titles(line, name), ["References"]);
  });
}

for (const line of ["mid = (lo + hi) // 2", "count[mid] = count[lo] + count[hi]", "mid = sizes[lo] + sizes[hi]"]) {
  test(`values that line up under ${line} are a coincidence, not links`, () => {
    assert.ok(!titles(line, "mid").includes("References"));
  });
}
