/** Narration must claim only what the recording shows; each case is a recorded program that once said more. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyse, analyseGeneric } from "./semantics";
import { Engine } from "./engine/engine";
import { recognize } from "./recognize";
import { IrStream } from "./stream";

type Step = { sentence?: string; label?: string; line?: number };

const lines = (name: string) =>
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), `../../fixtures/regress/${name}.avtrace`), "utf8").trim().split("\n");
function load(rows: string[]): IrStream {
  const stream = new IrStream();
  assert.ok(stream.pushText(rows.join("\n") + "\n"), stream.problems.join("; "));
  return stream;
}
const said = (steps: Step[]) => steps.map((s) => s.sentence ?? "");

test("a copy is not claimed from a slot an earlier run of the line read", () => {
  const got = said(analyse(load(lines("src_read"))).steps as Step[]);
  // Either way of naming a slot: `slot 1` or `name[1]`.
  assert.deepEqual(got.filter((s) => /^(Slot 1|[\w.]+\[1\]) .*matching (slot 2|[\w.]+\[2\])/.test(s)), []);
});

const int = (v: number) => ({ t: "int", v });
/** Event sequences in the order some producers deliver them, which a recording here does not reproduce. */
function made(text: string, lang: string, rows: Record<string, unknown>[]): IrStream {
  const stream = new IrStream();
  stream.sources.set(1, { fid: 1, lang, path: "t", text } as never);
  stream.events = rows.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e })) as never;
  return stream;
}
const list = (oid: number, items: number[]) => ({ k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items: items.map(int) } });
const enter = (name: string) => ({ k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [{ name, v: { t: "ref", oid: 1 } }] });
const set = (name: string, v: number, l: number) => ({ k: "var.set", fr: 1, scope: "local", name, v: int(v), loc: { f: 1, l } });
const at = (l: number) => ({ k: "line", fr: 1, loc: { f: 1, l } });

test("a counter returning to an earlier value still gets its step", () => {
  const stream = made("top = 0\nwhile top < 9:\n    stack[++top] = x;\n    top -= 1\n", "python", [
    list(1, [0, 0, 0]), enter("stack"), set("x", 7, 1), at(1), set("top", 0, 1), at(2), at(3), set("top", 1, 3),
    { k: "obj.mut", oid: 1, op: "set", path: [1], v: int(7), old: int(0), fr: 1, loc: { f: 1, l: 3 } },
    at(2), at(4), set("top", 0, 4), at(2), { k: "frame.exit", fr: 1, how: "return" },
  ]);
  const steps = new Engine(stream, recognize(stream), {}).steps;
  assert.ok(steps.some((s) => s.line === 4 && /\btop\b.*\b0\b/.test(s.sentence)), steps.map((s) => s.sentence).join("\n"));
});

test("operands of a multi-line condition are placed on their own lines", () => {
  const stream = made("void f(){\nif (\n    a[0] > 0 &&\n    a[1] > 0)\n  x = 1;\n}\n", "java", [
    list(1, [1, 2]), enter("a"), at(2), at(5), { k: "frame.exit", fr: 1, how: "return" },
  ]);
  const got = recognize(stream).ops.filter((o) => o.op === "compare").map((o) => o.line);
  assert.deepEqual(got, [3, 4]);
});

test("a live recording that stops on a max line does not say the value was kept", () => {
  const rows = lines("keep").map((l) => JSON.parse(l) as { k: string; loc?: { l: number } });
  const stop = rows.findIndex((e) => e.k === "line" && e.loc?.l === 3);
  assert.ok(stop > 0);
  const got = said(analyse(load(lines("keep").slice(0, stop + 1))).steps as Step[]);
  assert.deepEqual(got.filter((s) => /stays 4/.test(s)), []);
  assert.ok(said(analyse(load(lines("keep"))).steps as Step[]).some((s) => /stays 4/.test(s)), "the finished run still explains it");
});

test("a generic plan that hits its step cap says how much is missing", () => {
  const stream = load(lines("scal"));
  const steps = Engine.genericSteps(stream, { maxSteps: 4 });
  assert.match(steps.at(-1)!.sentence, /further steps are not drawn/);
});

test("the grain reaches the generic scene", () => {
  const stream = load(lines("scal"));
  assert.equal(analyse(stream).scene, "generic");
  assert.notEqual(analyseGeneric(stream, { grain: "raw" }).length, analyseGeneric(stream).length, "the fixture must tell grains apart");
  assert.equal(analyse(stream, { grain: "raw" }).steps.length, analyseGeneric(stream, { grain: "raw" }).length);
});
