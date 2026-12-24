/**
 * A recording can be handed to anyone. Its size must bound what analysing it costs: in work, in what is
 * kept, and whatever is left out is said.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { IrStream } from "./stream";
import { analyse } from "./semantics";
import { recognize, type Recognition } from "./recognize";
import { apply, emptyState } from "./replay";
import { ScopeTracker } from "./engine/scope";
import { Engine } from "./engine/engine";
import type { IrEvent, Value } from "./types";

const header = { seq: 0, k: "session", p: "observed", schema: "algoverse.ir", version: "1.0", session: "s", clock: { unit: "ns", kind: "monotonic" }, producer: { lang: "python", runtime: "x", adapter: "t", adapter_version: "0", backend: "x", capabilities: [] }, requires: [], options: {}, limits: {}, entry: "m.py" };
const int = (v: number) => ({ t: "int", v });
const ref = (oid: number) => ({ t: "ref", oid });
const list = (oid: number, items: unknown[], name = "list") => ({ k: "obj.new", oid, gen: 1, type: { name, kind: name }, snap: { kind: name, len: items.length, items } });
const bind = (name: string, oid: number) => ({ k: "var.set", fr: 1, name, scope: "local", v: ref(oid) });
const stop = (l = 1) => ({ k: "line", fr: 1, lane: 0, loc: { f: 1, l } });

function record(text: string, events: object[]): IrStream {
  const all = [
    { k: "source", fid: 1, path: "m.py", sha256: "0", lang: "python", text },
    { k: "frame.enter", fr: 1, lane: 0, fn: { name: "<module>", fid: 1, line: 1 }, args: [] },
    ...events,
    { k: "session.end", outcome: "return", complete: true, events: 0, dropped: 0 },
  ];
  const stream = new IrStream();
  stream.pushText([header, ...all.map((e, i) => ({ seq: i + 1, t: i + 1, p: "observed", ...e }))].map((e) => JSON.stringify(e)).join("\n") + "\n");
  return stream;
}
const kept = (rec: Recognition) => rec.ops.reduce((n, o) => n + o.targets.length, 0);
function quick<T>(what: string, ms: number, run: () => T): T {
  const started = Date.now();
  const out = run();
  assert.ok(Date.now() - started < ms, `${what} took ${Date.now() - started} ms`);
  return out;
}

const nest = `${"a[".repeat(16)}0${"]".repeat(16)}`;
const stops = (n: number) => Array.from({ length: n }, () => stop());

test("nested subscripts on every line are each read once, not once for every level above them", () => {
  const line = `x = ${Array.from({ length: 40 }, () => nest).join("+")}`.slice(0, 1990);
  const stream = record(line, [list(1, [int(0)]), bind("a", 1), ...stops(1000)]);
  const rec = quick("1000 lines of nested subscripts", 8000, () => recognize(stream));
  assert.ok(kept(rec) <= 1000, `${kept(rec)} targets kept`);
  assert.ok(quick("drawing them", 8000, () => analyse(stream)).steps.length);
});

test("a chain that cannot be evaluated is not re-read from every name inside it without end", () => {
  const line = `x = ${Array.from({ length: 40 }, () => `${"a[".repeat(16)}0${"]".repeat(15)}+f()]`).join("+")}`.slice(0, 1990);
  const stream = record(line, [list(1, [int(0)]), bind("a", 1), ...stops(1000)]);
  const rec = quick("1000 lines of failing subscripts", 8000, () => recognize(stream));
  assert.ok(kept(rec) <= 64_000, `${kept(rec)} targets kept`);
  assert.match((rec.limits ?? []).join(" "), /subscripts/);
});

test("a line that reads more elements than are highlighted says so", () => {
  const items = Array.from({ length: 100 }, (_, i) => int(i));
  const line = `x = ${Array.from({ length: 100 }, (_, i) => `a[${i}]`).join("+")}`;
  const stream = record(line, [list(1, items), bind("a", 1), stop()]);
  const rec = recognize(stream);
  assert.ok(rec.ops.every((o) => o.targets.length <= 64));
  assert.match((rec.limits ?? []).join(" "), /64/);
  assert.match((analyse(stream).limits ?? []).join(" "), /64/);
});

test("an ordinary program has nothing left out", () => {
  const stream = record("x = a[0] + a[1]", [list(1, [int(3), int(4)]), bind("a", 1), stop()]);
  assert.equal(analyse(stream).limits, undefined);
});

test("a value shared at every level is spelled once over, not once for every path to it", () => {
  // t1 = (0, 0, 0); t2 = (t1, t1, t1); ... thirty deep is 3 to the 30th spellings.
  const tuples = Array.from({ length: 30 }, (_, i) => list(i + 1, i ? [ref(i), ref(i), ref(i)] : [int(0), int(0), int(0)], "tuple"));
  const stream = record("x = a[0]\na[0] = 1", [...tuples, list(100, [ref(30), ref(30)]), bind("a", 100), stop(1), stop(2), { k: "obj.mut", oid: 100, op: "set", path: [0], v: ref(29), loc: { f: 1, l: 2 }, fr: 1 }, stop(1)]);
  const engine = quick("narrating a shared tuple", 4000, () => new Engine(stream, recognize(stream), {}));
  assert.ok(engine.steps.some((s) => s.sentence.includes("(")), engine.steps.map((s) => s.sentence.slice(0, 60)).join(" | "));
});

test("thousands of keys sharing one long list are not walked once each", () => {
  const n = 4000;
  const dict = { k: "obj.new", oid: 1, gen: 1, type: { name: "dict", kind: "dict" }, snap: { kind: "dict", len: n, entries: Array.from({ length: n }, (_, i) => [int(i), ref(2)]) } };
  const stream = record("x = d[0]", [list(2, Array.from({ length: n }, (_, i) => int(i))), dict, bind("d", 1), stop()]);
  const rec = quick("a dict of one shared list", 6000, () => recognize(stream));
  assert.ok(!rec.structures.some((s) => s.kind === "graph"));
  assert.match((rec.limits ?? []).join(" "), /too large/);
});

/** A value that counts how often it is looked at: work done, whatever the machine. */
function watched(v: number, count: { n: number }): Value {
  return { get t() { count.n++; return "int" as const; }, v } as Value;
}
const growth = (run: (n: number) => number) => run(4000) / run(2000);
const near = (ratio: number, what: string) => assert.ok(ratio < 2.6, `${what}: twice the input costs ${ratio.toFixed(1)} times as much`);

for (const [kind, op, remove] of [["dict", "set", "delete"], ["set", "insert", "delete"], ["object", "attr.set", "attr.del"]] as const) {
  test(`replaying writes to a ${kind} costs in proportion to their number`, () => {
    near(growth((n) => {
      const count = { n: 0 };
      const state = emptyState();
      let seq = 0;
      const send = (e: object) => apply(state, { seq: ++seq, p: "observed", ...e } as IrEvent);
      send({ k: "obj.new", oid: 1, gen: 1, type: { name: kind, kind }, snap: { kind, len: 0, items: [], entries: [], attrs: {} } });
      for (let i = 0; i < n; i++) send(kind === "set" ? { k: "obj.mut", oid: 1, op, v: watched(i, count) } : { k: "obj.mut", oid: 1, op, path: [watched(i, count)], v: int(i) });
      for (let i = 0; i < n; i++) send(kind === "set" ? { k: "obj.mut", oid: 1, op, v: watched(i, count) } : { k: "obj.mut", oid: 1, op, path: [watched(i, count)], v: int(-i) });
      for (let i = 0; i < n / 2; i++) send(kind === "set" ? { k: "obj.mut", oid: 1, op: remove, old: watched(i * 2, count) } : { k: "obj.mut", oid: 1, op: remove, path: [watched(i * 2, count)] });
      const o = state.objects.get(1)!;
      // The second round adds the set's members again: a replayed set holds what the events put in it.
      assert.equal(kind === "set" ? o.items.length : o.entries.length, kind === "set" ? n + n - n / 2 : n / 2);
      return count.n;
    }), kind);
  });
}

test("a removed key is the one removed, and the others keep their order", () => {
  const state = emptyState();
  let seq = 0;
  const send = (e: object) => apply(state, { seq: ++seq, p: "observed", ...e } as IrEvent);
  send({ k: "obj.new", oid: 1, gen: 1, type: { name: "dict", kind: "dict" }, snap: { kind: "dict", len: 0, entries: [] } });
  const model = new Map<number, number>();
  for (let i = 0; i < 600; i++) {
    const key = (i * 37) % 101;
    if (i % 3 === 2 && model.has((key + 5) % 101)) { model.delete((key + 5) % 101); send({ k: "obj.mut", oid: 1, op: "delete", path: [int((key + 5) % 101)] }); }
    else { model.set(key, i); send({ k: "obj.mut", oid: 1, op: "set", path: [int(key)], v: int(i) }); }
    if (i === 300) { model.clear(); send({ k: "obj.mut", oid: 1, op: "clear" }); }
  }
  assert.deepEqual(state.objects.get(1)!.entries.map(([k, v]) => [(k as { v: number }).v, (v as { v: number }).v]), [...model]);
});

test("grouping the steps of a deep recursion costs in proportion to its depth", () => {
  near(growth((n) => {
    let looked = 0;
    const scopes = new ScopeTracker(() => undefined, () => []);
    const state = emptyState();
    for (let fr = 1; fr <= n; fr++) {
      state.frames.push({ get fr() { looked++; return fr; }, parent: fr > 1 ? fr - 1 : undefined, name: "f", locals: {} });
      assert.equal(scopes.path(state, fr)[0].key, "c1");
    }
    while (state.frames.length) { scopes.path(state, state.frames.length); state.frames.pop(); }
    return looked;
  }), "frames");
});

test("thousands of record lists, each asking the run to bear out a union, are answered from one reading of it", () => {
  const n = 3000;
  const text = ["def find(x):", "    return x", "for e in edges:", "    a, b = find(e[0]), find(e[1])", "    parent[a] = b"].join("\n");
  const events: object[] = [list(1, [int(0), int(1), int(2), int(3)]), bind("parent", 1), { k: "obj.mut", oid: 1, op: "set", path: [1], v: int(2), loc: { f: 1, l: 5 } }];
  for (let i = 0; i < n; i++) {
    const at = 10 + i * 4;
    for (let k = 0; k < 3; k++) events.push(list(at + k, [int(k), int(k + 1)], "tuple"));
    events.push(list(at + 3, [ref(at), ref(at + 1), ref(at + 2)]), bind("edges", at + 3));
  }
  events.push({ k: "frame.enter", fr: 2, lane: 0, fn: { name: "find", fid: 1, line: 1 }, args: [] }, { ...stop(2), fr: 2 }, { k: "frame.exit", fr: 2, how: "return" }, ...[3, 4, 5].map(stop), ...stops(2000));
  const rec = quick("3000 candidate edge lists", 8000, () => recognize(record(text, events)));
  // `find` never read the table, so none of them is a graph.
  assert.ok(!rec.structures.some((s) => s.kind === "graph"));
  // The control: the same recording with a `find` that does read it, so the question was reached.
  const reads = recognize(record(text.replace("return x", "return parent[x]"), events));
  assert.ok(reads.structures.some((s) => s.kind === "graph"));
});
