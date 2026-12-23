/**
 * One decorated entry must keep every user callee on the same timeline.
 * The program is the read-only subarray count: two calls, no list writes.
 * Steps come from Engine (structures + array panel), not the deleted M2 array planner.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";

const here = dirname(fileURLToPath(import.meta.url));
const path = join(here, "..", "..", "..", "..", "studio", ".fixtures", "window-calls.avtrace");

test("two helper calls stay on one Engine array timeline with their own returns", () => {
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")), s.problems.join("; "));
  const a = analyse(s);
  assert.equal(a.scene, "structures");
  assert.ok(a.engine?.panels.some((p) => p.kind === "array"), JSON.stringify(a.engine?.panels));
  assert.ok(a.steps.length > 12, `steps=${a.steps.length}`);
  // Two atMost invocations: head/tail/total/result reset to 0 twice.
  const resets = a.steps.filter((st) => st.sentence === "head is 0");
  assert.ok(resets.length >= 2, `expected two atMost entries, got ${resets.length}`);
  // Peak result of first call is 14; second call ends at 10 before outer return 4.
  assert.ok(a.steps.some((st) => /result changes from .* to 14/.test(st.sentence)), a.steps.map((st) => st.sentence).join(" | "));
  assert.ok(a.steps.some((st) => /result changes from .* to 10/.test(st.sentence)));
  assert.match(a.steps[a.steps.length - 1].sentence, /returned 4|returns 4/);
  const named = new Set(a.steps.flatMap((st) => ("note" in st ? st.note?.changes.map((c) => c.name) : undefined) ?? []));
  for (const name of ["head", "tail", "total", "result"]) assert.ok(named.has(name), `missing ${name}`);
  const eng = engineOf(a)!;
  assert.ok(eng.cursors.includes("head") && eng.cursors.includes("tail"), `cursors=${eng.cursors}`);
  const lines = new Set(a.steps.map((st) => st.line).filter((n): n is number => n !== undefined));
  const src = [...s.sources.values()][0]?.text ?? "";
  const atMostLine = src.split(/\n/).findIndex((l) => l.includes("def atMost")) + 1;
  assert.ok(atMostLine > 1);
  assert.ok([...lines].some((n) => n >= atMostLine), "a step must land in the helper");
});
