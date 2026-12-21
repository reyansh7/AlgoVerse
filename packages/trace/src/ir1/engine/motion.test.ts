import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recognition, SemanticOpV1 } from "../recognize";
import { IrStream } from "../stream";
import type { IrEvent } from "../types";
import { Engine } from "./engine";
import { interpolate, type Scene } from "./marks";

const int = (v: number) => ({ t: "int", v });
const ref = (oid: number) => ({ t: "ref", oid });
const list = (oid: number, items: unknown[]) => ({
  k: "obj.new", oid, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: items.length, items },
});
function trace(...events: Record<string, unknown>[]) {
  const stream = new IrStream();
  stream.events = events.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e }) as IrEvent);
  return stream;
}
const evidence = { p: "inferred", basis: "observed", confidence: 1, why: "fixture" } as const;
function arrays(...ops: SemanticOpV1[]): Recognition {
  return { structures: [{ ...evidence, evidence: [1], kind: "array", oids: [1, 2] }], ops };
}
const op = (seq: number, oid: number, i: number, kind: SemanticOpV1["op"]): SemanticOpV1 => ({
  ...evidence, seq, evidence: [seq], targets: [{ oid, path: [i] }], op: kind,
});
const labels = (s: Scene) => s.marks.filter((m) => m.kind === "rect").map((m) => m.label);

test("raw seek shows the exact mutation, including events omitted from the semantic plan", () => {
  const stream = trace(list(1, [int(2), int(4)]),
    { k: "obj.mut", oid: 1, op: "set", path: [0], v: int(8) },
    list(2, [ref(1)]),
    { k: "obj.mut", oid: 1, op: "set", path: [0], v: int(9) });
  const e = new Engine(stream, arrays(op(3, 2, 0, "read"), op(4, 1, 0, "write")), { maxSteps: 1 });
  const before = e.sceneAtEvent(1);
  assert.deepEqual(before.available, ["array:1"]);
  assert.ok(before.panels.find((p) => p.id === "array:2")?.hidden);
  assert.deepEqual(labels(before), ["2", "4"]);
  assert.deepEqual(labels(e.sceneAtEvent(2)), ["8", "4"]);
  assert.ok(labels(e.sceneAtEvent(4)).includes("[9, 4]"));
  assert.deepEqual(e.sceneAtEvent(1), before);
});

test("edges appear and disappear at their recorded events", () => {
  const stream = trace(list(2, []), list(3, []), list(1, [ref(2), ref(3)]),
    { k: "obj.mut", oid: 2, op: "append", v: int(1) },
    { k: "obj.mut", oid: 2, op: "pop", path: [0] });
  const e = new Engine(stream, { structures: [], ops: [] }, { graphOid: 1 });
  const edges = (seq: number) => e.sceneAtEvent(seq).marks.filter((m) => m.kind === "edge");
  assert.equal(edges(3).length, 0);
  assert.equal(edges(4).length, 1);
  assert.equal(edges(5).length, 0);
  const mid = interpolate(e.sceneAtEvent(3), e.sceneAtEvent(4), 0.5);
  const edge = mid.marks.find((m) => m.kind === "edge")!;
  assert.equal(edge.y2, (edge.y + edges(4)[0].y2!) / 2);
});

test("a copied neighbour travels to its destination without moving the original", () => {
  const stream = trace(list(1, [int(2), int(4)]), { k: "obj.mut", oid: 1, op: "set", path: [1], v: int(2) });
  const e = new Engine(stream, arrays(op(2, 1, 1, "write")));
  const a = e.sceneAtEvent(1), b = e.sceneAtEvent(2);
  const mid = interpolate(a, b, 0.5);
  const [source, destination] = a.marks.filter((m) => m.kind === "rect");
  assert.equal(mid.marks.find((m) => m.id === source.id)?.x, source.x);
  assert.ok(mid.marks.some((m) => m.label === "2" && m.x > source.x && m.x < destination.x));
  assert.deepEqual(interpolate(a, b, 0).marks.map((m) => m.id), a.marks.map((m) => m.id));
  assert.deepEqual(interpolate(a, b, 1).marks.map((m) => m.id), b.marks.map((m) => m.id));
});
