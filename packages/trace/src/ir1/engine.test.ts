/**
 * M5 engine tests (ADR-0006). Every trace is REAL (studio/scripts/gen-fixtures.mjs
 * runs the examples and the labelled corpus through the Python tracer).
 *
 *  - random seek == linear playback == reverse playback, scene by scene, on every trace
 *  - interpolate(a, b, 0) == a and interpolate(a, b, 1) == b (reverse = same function)
 *  - mark ids are unique per scene; swapped elements exchange places (ids follow values)
 *  - every ADR-0006 primitive is produced by some real program
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { recognize } from "./recognize";
import { analyse, engineOf } from "./semantics";
import { Engine } from "./engine/engine";
import { interpolate, still, PRIMITIVES, type Scene } from "./engine/marks";

const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, "..", "..", "..", "..", "studio", ".fixtures");

function load(path: string): IrStream {
  if (!existsSync(path)) throw new Error(`missing real fixture ${path}: run "npm run fixtures" in studio/`);
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")), s.problems.join("; "));
  return s;
}
const traces = (): string[] => {
  const top = readdirSync(FIX).filter((f) => f.endsWith(".avtrace")).map((f) => join(FIX, f));
  const corpus = existsSync(join(FIX, "corpus")) ? readdirSync(join(FIX, "corpus")).filter((f) => f.endsWith(".avtrace")).map((f) => join(FIX, "corpus", f)) : [];
  assert.ok(corpus.length >= 80, `corpus traces missing (${corpus.length}); run "npm run fixtures"`);
  return [...top, ...corpus].sort();
};
/** deterministic shuffle (LCG), so a failure is reproducible */
function shuffled(n: number, seed: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  let x = seed >>> 0;
  for (let i = n - 1; i > 0; i--) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const engines = (s: IrStream) => {
  const rec = recognize(s);
  return { rec, make: () => new Engine(s, rec, { callStack: true, done: s.complete && s.end?.outcome === "return" }) };
};

test("random seek, linear playback and reverse playback give identical scenes on every real trace", () => {
  let checked = 0, scenes = 0;
  for (const f of traces()) {
    const s = load(f);
    const { make } = engines(s);
    const lin = make();
    const n = lin.steps.length;
    // big traces: every step up to 1500, then an even sample (the property is per step)
    const idx = n <= 1500 ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: 1500 }, (_, k) => Math.floor((k * (n - 1)) / 1499));
    const linear = new Map<number, Scene>(idx.map((i) => [i, lin.sceneAt(i)]));
    const rnd = make();
    for (const q of shuffled(idx.length, 7 + checked)) assert.deepEqual(rnd.sceneAt(idx[q]), linear.get(idx[q]), `${f}: random seek to step ${idx[q]} differs from linear playback`);
    const rev = make();
    for (const i of idx.slice().reverse()) assert.deepEqual(rev.sceneAt(i), linear.get(i), `${f}: reverse playback at step ${i} differs`);
    // the same engine, asked again after jumping around, still agrees (no hidden cursor state)
    for (const q of shuffled(Math.min(50, idx.length), 99)) assert.deepEqual(lin.sceneAt(idx[q]), linear.get(idx[q]));
    checked++;
    scenes += idx.length;
  }
  assert.ok(checked >= 100, `only ${checked} traces`);
  console.log(`  equivalence: ${checked} traces, ${scenes} scenes, linear == random == reverse`);
});

test("transitions: t=0 is the previous scene, t=1 the next; reverse is the same pure function", () => {
  for (const name of ["m4-tour.avtrace", "m5-linked.avtrace", "m5-stackqueue.avtrace", "m5-calls.avtrace", "m5-dfs.avtrace", "m5-table.avtrace", "m5-tree.avtrace", "m5-shift.avtrace"]) {
    const e = engines(load(join(FIX, name))).make();
    for (let i = 1; i < e.steps.length; i++) {
      const a = e.sceneAt(i - 1), b = e.sceneAt(i);
      const f0 = interpolate(a, b, 0), f1 = interpolate(a, b, 1);
      const vis0 = f0.marks.filter((m) => m.opacity > 0 || m.kind === "edge");
      assert.deepEqual(new Set(vis0.map((m) => m.id)), new Set(a.marks.map((m) => m.id)), `${name} ${i}: t=0 must show exactly scene a`);
      for (const m of a.marks) {
        const g = f0.marks.find((x) => x.id === m.id)!;
        assert.ok(Math.abs(g.x - m.x) < 1e-9 && Math.abs(g.y - m.y) < 1e-9, `${name} ${i}: ${m.id} moved at t=0`);
      }
      assert.deepEqual(f1.marks.map(({ opacity, ...m }) => (void opacity, m)).sort((p, q) => (p.id < q.id ? -1 : 1)), b.marks.slice().sort((p, q) => (p.id < q.id ? -1 : 1)), `${name} ${i}: t=1 must equal scene b`);
      // reverse playback evaluates the same function at the same t: identical frames
      for (const t of [0.25, 0.5, 0.8]) assert.deepEqual(interpolate(a, b, t), interpolate(a, b, t));
    }
    assert.deepEqual(still(e.sceneAt(0)).marks.length, e.sceneAt(0).marks.length);
  }
});

test("stable ids: unique per scene, and a swap exchanges the two elements' positions", () => {
  let swaps = 0;
  for (const f of traces()) {
    const e = engines(load(f)).make();
    const n = Math.min(e.steps.length, 800);
    let prev: Scene | null = null;
    for (let i = 0; i < n; i++) {
      const sc = e.sceneAt(i);
      const ids = sc.marks.map((m) => m.id);
      assert.equal(new Set(ids).size, ids.length, `${f} step ${i}: duplicate mark ids ${ids.filter((x, k) => ids.indexOf(x) !== k).slice(0, 3)}`);
      const st = e.steps[i];
      if (prev && st.primitive === "swap" && st.ids.length === 1 && st.ids[0].k === "swap") {
        const op = st.ids[0];
        const before = e.idsAt(i - 1).get(op.oid)!, after = e.idsAt(i).get(op.oid)!;
        if (op.i !== op.j && before[op.i] && before[op.j]) {
          assert.equal(after[op.i], before[op.j]);
          assert.equal(after[op.j], before[op.i]);
          const A = prev.marks.find((m) => m.id === before[op.i]), B = prev.marks.find((m) => m.id === before[op.j]);
          const A2 = sc.marks.find((m) => m.id === before[op.i]), B2 = sc.marks.find((m) => m.id === before[op.j]);
          if (A && B && A2 && B2) {
            assert.ok(Math.abs(A2.x - B.x) < 1e-6 && Math.abs(B2.x - A.x) < 1e-6, `${f} step ${i}: swapped elements did not exchange places`);
            swaps++;
          }
        }
      }
      prev = sc;
    }
  }
  assert.ok(swaps > 20, `only ${swaps} swaps checked`);
});

test("every ADR-0006 primitive is produced by a real program", () => {
  const seen = new Map<string, string>();
  for (const f of traces()) {
    const e = engines(load(f)).make();
    for (const s of e.steps) if (!seen.has(s.primitive)) seen.set(s.primitive, f.split(/[\\/]/).pop()!);
  }
  const missing = PRIMITIVES.filter((p) => !seen.has(p));
  assert.deepEqual(missing, [], `primitives never produced: ${missing.join(", ")}`);
});

test("Studio scene selection: each M5 layout family reaches the engine from a real program", () => {
  const want: [string, string[]][] = [
    ["m5-linked.avtrace", ["linked_list"]],
    ["m5-stackqueue.avtrace", ["stack", "queue"]],
    ["m5-calls.avtrace", ["callstack"]],
    ["m5-dfs.avtrace", ["graph", "stack"]],
    ["m5-table.avtrace", ["matrix"]],
    ["m5-tree.avtrace", ["tree", "callstack"]],
    ["m5-string_scan.avtrace", ["string"]],
    ["m5-set_unique.avtrace", ["set"]],
    ["m5-map_count.avtrace", ["map"]],
    ["m4-tour.avtrace", ["heap", "linked_list", "stack"]],
  ];
  for (const [name, kinds] of want) {
    const a = analyse(load(join(FIX, name)));
    assert.equal(a.scene, "structures", name);
    const got = a.engine!.panels.map((p) => p.kind);
    for (const k of kinds) assert.ok(got.includes(k), `${name}: expected a ${k} panel, got ${got}`);
    const eng = engineOf(a)!;
    assert.ok(eng, `${name}: engine not registered`);
    for (const s of a.steps) if (s.scene === "structures") assert.ok(s.es >= 0 && s.es < eng.steps.length);
  }
  // queue-driven graph walks use the Engine planner (structures + graph panel)
  const bfs = analyse(load(join(FIX, "bfs-grid.avtrace")));
  assert.equal(bfs.scene, "structures");
  assert.ok(bfs.engine?.panels.some((p) => p.kind === "graph"), JSON.stringify(bfs.engine?.panels));
});

test("a list of a shared list and a dict that points at it share one stage", () => {
  const a = analyse(load(join(FIX, "nested-share.avtrace")));
  assert.equal(a.scene, "structures");
  const caps = a.engine!.panels.map((p) => `${p.kind}:${p.caption ?? ""}`);
  assert.ok(caps.some((c) => c.startsWith("array:") && c.includes("inner")), caps.join(","));
  assert.ok(caps.some((c) => c.startsWith("array:") && c.includes("outer")), caps.join(","));
  assert.ok(caps.some((c) => c.startsWith("map:") && c.includes("box")), caps.join(","));
  const eng = engineOf(a)!;
  const last = eng.sceneAt(eng.steps.length - 1);
  const labels = last.marks.map((m) => m.label).filter((x): x is string => !!x);
  assert.ok(labels.some((t) => t.includes("[1, 2, 3]") || t.includes("1, 2, 3")), labels.join(" | "));
  const insertAt = eng.steps.findIndex((s) => s.primitive === "insert");
  assert.ok(insertAt >= 0);
  const mid = eng.sceneAt(insertAt);
  const lit = mid.marks.filter((m) => m.role === "write");
  assert.ok(lit.some((m) => m.panel === "array:2"), lit.map((m) => `${m.panel}:${m.label}`).join(", "));
  assert.ok(lit.some((m) => m.panel === "map:3"), lit.map((m) => `${m.panel}:${m.label}`).join(", "));
});
