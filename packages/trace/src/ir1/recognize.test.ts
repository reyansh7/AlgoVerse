/**
 * M4 recognition tests (ADR-0016). Every trace here is REAL: produced by the
 * Python tracer from `studio/scripts/gen-fixtures.mjs`. No simulated streams.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { recognize, OP_KINDS, type Recognition } from "./recognize";
import { analyse } from "./semantics";

const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, "..", "..", "..", "..", "studio", ".fixtures");

function load(name: string): IrStream {
  const p = join(FIX, name);
  if (!existsSync(p)) throw new Error(`missing real fixture ${p}: run "npm run fixtures" in studio/`);
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(p, "utf8")), s.problems.join("; "));
  return s;
}

const summary = (r: Recognition) => {
  const ops: Record<string, number> = {};
  for (const o of r.ops) ops[o.op] = (ops[o.op] ?? 0) + 1;
  return { structures: r.structures.map((x) => x.kind).sort(), ops };
};

test("integrity on every real fixture: inferred only, basis never stronger than evidence, evidence resolvable", () => {
  const files = readdirSync(FIX).filter((f) => f.endsWith(".avtrace"));
  assert.ok(files.length >= 10, `expected the generated fixtures, found ${files.length}`);
  let total = 0;
  for (const f of files) {
    const s = load(f);
    const bySeq = new Map(s.events.map((e) => [e.seq, e]));
    const r = recognize(s);
    for (const o of r.ops) {
      total++;
      assert.notEqual((o as { p: string }).p, "observed", `${f}: op stamped observed`);
      assert.ok(o.p === "inferred" || o.p === "annotated");
      assert.ok((OP_KINDS as readonly string[]).includes(o.op) || o.op.startsWith("x-"), `${f}: unknown op ${o.op}`);
      assert.ok(o.confidence > 0 && o.confidence <= 1, `${f}: confidence ${o.confidence}`);
      assert.ok(o.evidence.length > 0, `${f}: ${o.op} has no evidence`);
      const ps = o.evidence.map((q) => (bySeq.get(q) as { p?: string } | undefined)?.p);
      assert.ok(ps.every((p) => p !== undefined), `${f}: ${o.op} cites a missing seq`);
      if (o.basis === "observed") assert.ok(ps.every((p) => p === "observed"), `${f}: ${o.op} basis stronger than its evidence`);
      assert.ok(o.why.length > 0);
    }
    for (const st of r.structures) assert.equal(st.p, "inferred");
  }
  assert.ok(total > 500, `only ${total} ops across fixtures`);
});

test("structures and ops are recognised from evidence: heap, linked list, LIFO list", () => {
  const r = summary(recognize(load("m4-tour.avtrace")));
  for (const k of ["heap", "linked_list", "stack", "array"] as const) assert.ok(r.structures.includes(k), `missing ${k}: ${JSON.stringify(r)}`);
  for (const k of ["swap", "compare", "read", "push", "pop", "link"]) assert.ok((r.ops[k] ?? 0) > 0, `missing op ${k}: ${JSON.stringify(r.ops)}`);
  // nothing in this run is a graph, queue, visit or relax: none may be invented
  for (const k of ["graph", "queue", "tree", "matrix"] as const) assert.ok(!r.structures.includes(k), `invented ${k}`);
  for (const k of ["visit", "relax", "enqueue", "dequeue", "cell_update", "unlink"]) assert.equal(r.ops[k] ?? 0, 0, `invented ${k}`);
});

test("name independence: every identifier renamed (and docstrings dropped) gives identical recognition", () => {
  const a = recognize(load("m4-tour.avtrace"));
  const b = recognize(load("m4-tour-renamed.avtrace"));
  assert.deepEqual(summary(b), summary(a));
  assert.deepEqual(b.ops.map((o) => [o.op, o.confidence, o.basis]), a.ops.map((o) => [o.op, o.confidence, o.basis]));
  assert.deepEqual(summary(recognize(load("bfs-renamed.avtrace"))), summary(recognize(load("bfs-grid.avtrace"))));
});

test("sorting trace: array with swap/compare/read and no structure it does not have", () => {
  const r = summary(recognize(load("bubble10.avtrace")));
  assert.deepEqual(r.structures, ["array"]);
  assert.ok(r.ops.swap > 0 && r.ops.compare > 0 && r.ops.read > 0);
  for (const k of ["push", "pop", "enqueue", "dequeue", "visit", "relax", "link"]) assert.equal(r.ops[k] ?? 0, 0, k);
});

test("generic fallback: a structure-free program gets no ops, and the generic view is not blank", () => {
  const s = load("m4-scalar.avtrace");
  const r = recognize(s);
  assert.deepEqual(r.ops, []);
  assert.deepEqual(r.structures, []);
  const a = analyse(s);
  assert.ok(a.steps.length > 5, `generic view has ${a.steps.length} steps`);
});

test("M9: nodes that reach their own kind through a dict or list of children are a tree, and the child dict is not a separate map", () => {
  for (const f of ["sem-trie.avtrace", "sem-nary_tree.avtrace", "sem-lca.avtrace"]) {
    const r = summary(recognize(load(f)));
    assert.ok(r.structures.includes("tree"), `${f}: ${r.structures.join(",")}`);
  }
  assert.ok(!summary(recognize(load("sem-trie.avtrace"))).structures.includes("map"));
});

test("a container declared as a queue or a stack is one, even when a line changed it twice", () => {
  const header = readFileSync(join(FIX, "bubble10.avtrace"), "utf8").split("\n")[0];
  const list = (vals: number[]) => ({ kind: "list", items: vals.map((v) => ({ t: "int", v })), len: vals.length });
  const event = (seq: number, rest: object) => JSON.stringify({ seq, t: seq, p: "reconstructed", lane: 0, fr: 1, loc: { f: 1, l: 1 }, ...rest });
  const make = (oid: number, name: string, seq: number) => event(seq, { k: "obj.new", oid, gen: 1, type: { name, kind: "list" }, snap: list([]) });
  const set = (oid: number, vals: number[], seq: number) => event(seq, { k: "obj.mut", oid, op: "replace", snap: list(vals) });
  const s = new IrStream();
  assert.ok(s.pushText([
    header,
    JSON.stringify({ seq: 1, t: 1, p: "observed", k: "frame.enter", lane: 0, fr: 1, fn: { name: "main", qualname: "main", fid: 1, line: 1 }, args: [] }),
    make(1, "queue", 2), make(2, "stack", 3),
    set(1, [10, 20], 4), set(2, [10, 20], 5), set(1, [20], 6), set(2, [10], 7),
  ].join("\n") + "\n"), s.problems.join("; "));
  const kinds = recognize(s).structures.map((x) => x.kind).sort();
  assert.ok(kinds.includes("queue") && kinds.includes("stack"), kinds.join(","));
});
