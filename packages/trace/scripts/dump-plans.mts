#!/usr/bin/env tsx
/**
 * Lightweight cross-language plan dump (Fable-direction harness).
 * Compare analyse() scene + step labels for equivalent .avtrace recordings.
 *
 * Usage: npx tsx scripts/dump-plans.mts path1.avtrace [path2.avtrace ...]
 * Exit 1 when scenes disagree among inputs that share a basename stem
 * (e.g. jump.py.avtrace / jump.cpp.avtrace / jump.java.avtrace).
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { IrStream } from "../src/ir1/stream.ts";
import { analyse } from "../src/ir1/semantics.ts";

function load(path: string): IrStream {
  const s = new IrStream();
  if (!s.pushText(readFileSync(path, "utf8"))) throw new Error(`${path}: ${s.problems.join("; ")}`);
  return s;
}

const paths = process.argv.slice(2);
if (!paths.length) {
  console.error("usage: dump-plans.mts <trace.avtrace>...");
  process.exit(2);
}

type Row = { path: string; stem: string; scene: string; steps: number; labels: string[] };
const rows: Row[] = [];
for (const path of paths) {
  const a = analyse(load(path));
  const stem = basename(path).replace(/\.(py|cpp|java|c|rs|cs|avtrace)+$/g, "").replace(/\.avtrace$/, "");
  rows.push({
    path,
    stem: basename(path).split(".")[0] ?? stem,
    scene: a.scene,
    steps: a.steps.length,
    labels: a.steps.slice(0, 24).map((st) => `${st.label ?? st.tone}:${(st.sentence ?? "").slice(0, 48)}`),
  });
}

for (const r of rows) {
  console.log(JSON.stringify({ path: r.path, scene: r.scene, steps: r.steps, sample: r.labels }, null, 0));
}

const byStem = new Map<string, Row[]>();
for (const r of rows) {
  const base = basename(r.path).replace(/\.avtrace$/i, "");
  const key = base.replace(/[-_.]?(py|cpp|java|c|rs)$/i, "") || base;
  (byStem.get(key) ?? byStem.set(key, []).get(key)!).push(r);
}
let bad = 0;
for (const [key, group] of byStem) {
  if (group.length < 2) continue;
  const scenes = new Set(group.map((g) => g.scene));
  if (scenes.size > 1) {
    console.error(`PARITY FAIL ${key}: scenes=${[...scenes].join(",")}`);
    bad++;
  } else {
    console.error(`PARITY OK ${key}: scene=${group[0].scene} steps=${group.map((g) => g.steps).join("/")}`);
  }
}
process.exit(bad ? 1 : 0);
