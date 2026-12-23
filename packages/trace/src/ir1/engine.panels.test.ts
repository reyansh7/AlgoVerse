/**
 * M5 follow-ups: string / set / map panels, empty-panel packing (seek-stable),
 * Engine.plan early-exit on a write-heavy stream, and call-site highlight.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "./stream";
import { recognize } from "./recognize";
import { analyse, engineOf } from "./semantics";
import { Engine } from "./engine/engine";
import type { AvtraceLine } from "./types";

const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, "..", "..", "..", "..", "studio", ".fixtures");

function load(name: string): IrStream {
  const path = join(FIX, name);
  if (!existsSync(path)) throw new Error(`missing real fixture ${path}: run "npm run fixtures" in studio/`);
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")), s.problems.join("; "));
  return s;
}

function engine(name: string, opts: ConstructorParameters<typeof Engine>[2] = {}) {
  const s = load(name);
  const rec = recognize(s);
  return { s, rec, eng: new Engine(s, rec, { callStack: true, done: s.complete && s.end?.outcome === "return", ...opts }) };
}

test("string, set and map examples get specialised panels and visible marks", () => {
  const str = engine("m5-string_scan.avtrace");
  assert.ok(str.eng.panels.some((p) => p.kind === "string"), `panels=${str.eng.panels.map((p) => p.kind)}`);
  const needle = "ababcabcab";
  let seen = false;
  for (let i = 0; i < str.eng.steps.length; i++) {
    const sc = str.eng.sceneAt(i);
    const labels = sc.marks.map((m) => m.label).join("");
    if (needle.split("").every((ch) => labels.includes(ch))) { seen = true; break; }
  }
  assert.ok(seen, "string panel never showed the scanned text");
  const finished = str.eng.sceneAt(str.eng.steps.length - 1).marks.map((m) => m.label).join("");
  assert.ok(needle.split("").every((ch) => finished.includes(ch)), "finished step dropped the scanned text");

  const set = engine("m5-set_unique.avtrace");
  assert.ok(set.eng.panels.some((p) => p.kind === "set"), `panels=${set.eng.panels.map((p) => p.kind)}`);
  const setMarks = set.eng.sceneAt(set.eng.steps.length - 1).marks.filter((m) => m.kind === "rect" && m.panel.startsWith("set:"));
  assert.ok(setMarks.length >= 5, `set chips=${setMarks.length}`);

  const map = engine("m5-map_count.avtrace");
  assert.ok(map.eng.panels.some((p) => p.kind === "map"), `panels=${map.eng.panels.map((p) => p.kind)}`);
  const mapScene = map.eng.sceneAt(map.eng.steps.length - 1);
  const keys = mapScene.marks.map((m) => m.label).filter((x): x is string => !!x);
  assert.ok(keys.some((k) => k.includes("may")), `map labels=${keys.slice(0, 12)}`);
  assert.equal(analyse(map.s).scene, "structures");
});

test("empty secondary panels collapse, and boxes are a pure function of the step", () => {
  const { eng } = engine("m5-set_unique.avtrace", { callStack: true });
  const main = eng.panels.filter((p) => p.kind !== "callstack" && p.kind !== "stack");
  assert.ok(main.length >= 2, `need a secondary panel to pack, got ${main.map((p) => p.kind)}`);
  const secondary = main[1]!.id;
  const start = eng.sceneAt(0).panels.find((p) => p.id === secondary);
  assert.ok(start, "secondary panel missing at start");
  assert.ok(start!.h <= 36, `empty secondary should collapse, h=${start!.h}`);
  const last = eng.sceneAt(eng.steps.length - 1).panels.find((p) => p.id === secondary);
  assert.ok(last && last.h > start!.h, `occupied secondary should expand, start=${start!.h} last=${last?.h}`);
  // seek stability: jumping around reproduces the same boxes
  const linear = new Map<number, { x: number; y: number; w: number; h: number }[]>();
  for (let i = 0; i < eng.steps.length; i++) linear.set(i, eng.sceneAt(i).panels.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })));
  for (let k = eng.steps.length - 1; k >= 0; k--) assert.deepEqual(eng.sceneAt(k).panels.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })), linear.get(k));
  const mid = Math.floor(eng.steps.length / 2);
  assert.deepEqual(eng.sceneAt(0).panels.map((p) => p.h), linear.get(0)!.map((p) => p.h));
  assert.deepEqual(eng.sceneAt(mid).panels.map((p) => p.h), linear.get(mid)!.map((p) => p.h));
});

test("frame-enter highlights the call site, not the callee def", () => {
  const { s, eng } = engine("m5-calls.avtrace");
  const src = [...s.sources.values()].find((f) => f.text?.includes("def ways"))?.text;
  assert.ok(src, "fixture must carry the source text");
  const lines = src.split(/\r?\n/);
  const enter = eng.steps.find((st) => st.primitive === "frame-enter" && /Call ways\(/.test(st.sentence));
  assert.ok(enter && enter.line, `missing ways() enter step: ${eng.steps.filter((st) => st.primitive === "frame-enter").map((st) => st.sentence).join(" | ")}`);
  const line = lines[(enter!.line ?? 0) - 1] ?? "";
  assert.ok(!/^\s*def\s+ways\b/.test(line), `highlighted the def, not the call site: ${JSON.stringify(line)} (line ${enter!.line})`);
  assert.ok(/ways\s*\(/.test(line), `call-site line should mention ways(: ${JSON.stringify(line)}`);
});

function writeHeavy(writes: number): IrStream {
  const s = new IrStream();
  const ev = (o: Record<string, unknown>) => {
    assert.ok(s.push(o as AvtraceLine), s.problems.join("; "));
  };
  ev({ seq: 0, k: "session", t: 0, p: "observed", schema: "algoverse.ir", version: "1.0", session: "bench-writes", created: "2026-12-01T00:00:00+00:00", producer: { lang: "python", adapter: "test" }, requires: [] });
  ev({ seq: 1, k: "checkpoint", t: 1, p: "reconstructed", objects: [], lanes: [] });
  ev({ seq: 2, k: "lane.start", t: 2, p: "observed", lane: 0, kind: "main", name: "Main" });
  ev({ seq: 3, k: "source", t: 3, p: "observed", fid: 1, path: "writes.py", sha256: "00", lang: "python", text: "a[i] = i\n" });
  ev({ seq: 4, k: "obj.new", t: 4, p: "observed", oid: 1, gen: 1, type: { name: "list", module: "builtins", kind: "list" }, snap: { kind: "list", items: [{ t: "int", v: 0 }], len: 1 } });
  ev({ seq: 5, k: "frame.enter", t: 5, p: "observed", lane: 0, fr: 1, fn: { name: "run", fid: 1, line: 1 } });
  ev({ seq: 6, k: "var.set", t: 6, p: "observed", fr: 1, loc: { f: 1, l: 1 }, name: "a", v: { t: "ref", oid: 1 } });
  let seq = 7;
  for (let i = 0; i < writes; i++) {
    ev({ seq: seq++, k: "line", t: seq, p: "observed", fr: 1, loc: { f: 1, l: 1 } });
    ev({ seq: seq++, k: "obj.mut", t: seq, p: "reconstructed", lane: 0, fr: 1, loc: { f: 1, l: 1 }, oid: 1, op: "set", path: [0], v: { t: "int", v: i }, old: { t: "int", v: i - 1 } });
  }
  ev({ seq: seq++, k: "frame.exit", t: seq, p: "observed", lane: 0, fr: 1, how: "return", v: { t: "none" } });
  ev({ seq: seq, k: "session.end", t: seq, p: "observed", outcome: "return", complete: true, events: seq + 1, dropped: 0 });
  return s;
}

test("Engine.plan early-exits on a huge write-heavy trace and does not add Done", () => {
  const WRITES = 12_000;
  const stream = writeHeavy(WRITES);
  assert.ok(stream.events.length > WRITES * 2, String(stream.events.length));
  const rec = recognize(stream);
  assert.ok(rec.ops.length >= WRITES / 2, `ops=${rec.ops.length}`);
  const t0 = performance.now();
  const eng = new Engine(stream, rec, { maxSteps: 80, done: true, callStack: true });
  const ms = performance.now() - t0;
  assert.ok(eng.steps.length <= 80, `steps=${eng.steps.length}`);
  assert.ok(eng.omitted > 0, "capped plan should report omitted work");
  assert.ok(!eng.steps.some((st) => st.label === "Done"), "capped plan must not add Done");
  // Walking 12k applies plus every write-op is much slower than an 80-step prefix.
  assert.ok(ms < 2_000, `early-exit plan took ${ms.toFixed(1)} ms`);
  console.log(`  early-exit: ${stream.events.length} events, ${rec.ops.length} ops, steps=${eng.steps.length}, omitted=${eng.omitted}, plan=${ms.toFixed(1)} ms`);
});

test("call-tree nodes carry their arguments and return values: inside a wide node, beside a round one", () => {
  const { eng } = engine("m5-calls.avtrace");
  // Every drawn node is named, and its tip has the call whole; no node is left for the reader to guess.
  for (const i of [Math.min(8, eng.steps.length - 1), eng.steps.length - 1]) {
    const marks = eng.sceneAt(i).marks;
    const nodes = marks.filter((m) => m.id.startsWith("ct:"));
    assert.ok(nodes.length > 0, `step ${i}: no call nodes`);
    for (const node of nodes) {
      const name = node.label ?? marks.find((m) => m.id === `ctl:${node.id.slice(3)}`)?.label;
      assert.match(name ?? "", /^([A-Za-z_]\w*\(|<module>)/, `step ${i}: ${node.id} is named ${name}`);
      assert.ok(node.tip?.startsWith(name!.split(" → ")[0]), `step ${i}: ${node.id} tip ${node.tip}`);
    }
  }
  const mid = eng.sceneAt(Math.min(8, eng.steps.length - 1)).marks;
  assert.ok(mid.some((m) => (m.id.startsWith("ct:") || m.id.startsWith("ctl:")) && m.label?.startsWith("ways(")), "no ways( call is named at step 8");
  const last = eng.sceneAt(eng.steps.length - 1).marks;
  const shown = last.filter((m) => m.id.startsWith("ct:") || m.id.startsWith("ctr:")).map((m) => m.label);
  assert.ok(shown.some((l) => l?.includes("→")), `returns=${shown}`);
  for (const node of last.filter((m) => m.id.startsWith("ct:") && m.tip?.startsWith("ways("))) assert.ok(node.tip!.includes("→"), `no return in ${node.tip}`);
});

test("graph final frame keeps visited nodes and a visit order, and a path stroke only for a real path", () => {
  // Visit-order lists (listqueue / dfs) must not paint path; a reconstructed edge path (grid) must.
  const visitOnly = engineOf(analyse(load("bfs-listqueue.avtrace")))!;
  const visitLast = visitOnly.sceneAt(visitOnly.steps.length - 1);
  const visitRoles = new Set(visitLast.marks.map((m) => m.role).filter(Boolean));
  assert.ok(visitRoles.has("visited"), `listqueue roles=${[...visitRoles]}`);
  assert.ok(!visitRoles.has("path"), `listqueue visit order was painted as a path: ${[...visitRoles]}`);
  assert.ok(visitLast.marks.filter((m) => m.role === "visited").length >= 3);

  const pathEng = engineOf(analyse(load("bfs-grid.avtrace")))!;
  const pathLast = pathEng.sceneAt(pathEng.steps.length - 1);
  assert.equal(pathLast.marks.filter((m) => m.kind === "circle").length, 24);
  assert.equal(pathLast.marks.filter((m) => m.kind === "circle" && m.role === "path").length, 10);
  assert.equal(pathLast.marks.filter((m) => m.kind === "edge" && m.role === "link").length, 9);

  const mid = visitOnly.sceneAt(Math.max(1, Math.floor(visitOnly.steps.length / 3)));
  const live = new Set(mid.marks.map((m) => m.role).filter(Boolean));
  assert.ok(live.has("visited") || live.has("frontier") || live.has("current") || live.has("write"), `mid roles=${[...live]}`);
  assert.ok(!live.has("path"), `listqueue mid visit order was painted as a path`);
});

test("a written matrix cell stays marked after the write, and the write step is the active cell", () => {
  const { eng } = engine("m5-table.avtrace");
  assert.ok(eng.panels.some((p) => p.kind === "matrix"));
  const write = eng.steps.findIndex((s) => s.primitive === "cell-update" || s.hl.some(([k, r]) => k.startsWith("o:") && k.includes(",") && r === "write"));
  assert.ok(write > 0, "no matrix cell write");
  const active = eng.sceneAt(write).marks.filter((m) => m.id.startsWith("m:") && m.role === "write");
  assert.ok(active.length >= 1, "active cell not highlighted");
  const later = eng.sceneAt(eng.steps.length - 1).marks.filter((m) => m.id.startsWith("m:") && (m.role === "visited" || m.role === "write"));
  assert.ok(later.length >= 2, `computed cells=${later.length}`);
});

test("a string index cursor highlights the character it names", () => {
  const { eng } = engine("m5-string_scan.avtrace");
  let hit = false;
  for (let i = 0; i < eng.steps.length; i++) {
    const marks = eng.sceneAt(i).marks;
    const cursor = marks.find((m) => m.label === "▲ i");
    const focused = marks.find((m) => m.id.startsWith("s:") && m.role === "focus");
    if (cursor && focused) { hit = true; break; }
  }
  assert.ok(hit, "no step showed the string cursor on a focused character");
});

test("a program with a graph and a tree keeps both on screen", () => {
  const stream = load("m5-graph-tree.avtrace");
  const a = analyse(stream);
  assert.equal(a.scene, "structures");
  const kinds = a.engine!.panels.map((p) => p.kind);
  assert.ok(kinds.includes("graph") && kinds.includes("tree"), kinds.join(","));
});
