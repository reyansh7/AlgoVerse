#!/usr/bin/env tsx
/**
 * Cross-language semantic plan dump (parity harness).
 * Compares analyse() across equivalent .avtrace recordings for:
 *   - scene (presentation)
 *   - normalised operation sequence (kind + operand/value keys)
 *   - causal source lines (whitespace-normalised; language tokens stripped lightly)
 *   - relationships (indices / pointers / ranges)
 *   - reconstructed checkpoint states (array values / panel object keys)
 *
 * Usage: npx tsx scripts/dump-plans.mts path1.avtrace [path2.avtrace ...]
 *        npx tsx scripts/dump-plans.mts --broken path1.avtrace path2.avtrace
 * Exit 1 on PARITY FAIL. `--broken` injects a deliberate per-dimension defect that must FAIL.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { IrStream } from "../src/ir1/stream.ts";
import { analyse } from "../src/ir1/semantics.ts";
import {
  causalFingerprint,
  checkpointFingerprint,
  diffSemantic,
  mutateDimension,
  opFingerprint,
  relationshipFingerprint,
  type SemanticFp,
} from "../src/ir1/semanticParity.ts";

function load(path: string): IrStream {
  const s = new IrStream();
  if (!s.pushText(readFileSync(path, "utf8"))) throw new Error(`${path}: ${s.problems.join("; ")}`);
  return s;
}

type Sem = SemanticFp & { path: string; key: string; steps: number };

function stemKey(path: string): string {
  const base = basename(path).replace(/\.avtrace$/i, "");
  return base.replace(/[-_.]?(py|cpp|java|c|rs|cs)$/i, "") || base;
}

const args = process.argv.slice(2);
const broken = args.includes("--broken");
const paths = args.filter((a) => a !== "--broken");
if (!paths.length) {
  console.error("usage: dump-plans.mts [--broken] <trace.avtrace>...");
  process.exit(2);
}

const rows: Sem[] = [];
let brokenOnce = false;
for (const path of paths) {
  const stream = load(path);
  const a = analyse(stream);
  const fp: SemanticFp = {
    scene: a.scene,
    ops: opFingerprint(a),
    causal: causalFingerprint(stream, a),
    rels: relationshipFingerprint(a),
    checks: checkpointFingerprint(stream, a),
  };
  let sem: Sem = { path, key: stemKey(path), steps: a.steps.length, ...fp };
  // Deliberate defect on the first sibling only. Prefer `checks` — exact-matched even
  // under the crosslang acceptance contract — so `--broken` cannot slip past milestone checks.
  if (broken && !brokenOnce) {
    brokenOnce = true;
    const mut = mutateDimension(fp, "checks");
    sem = { ...sem, ...mut };
    console.log(JSON.stringify({ path, scene: a.scene, steps: a.steps.length, broken: "checks", checks: sem.checks }));
  } else {
    console.log(JSON.stringify({
      path: sem.path, scene: sem.scene, steps: sem.steps,
      ops: sem.ops.slice(0, 12), causal: sem.causal.slice(0, 8),
      rels: sem.rels.slice(0, 6), checks: sem.checks,
    }));
  }
  rows.push(sem);
}

const byStem = new Map<string, Sem[]>();
for (const r of rows) (byStem.get(r.key) ?? byStem.set(r.key, []).get(r.key)!).push(r);

let bad = 0;
for (const [key, group] of byStem) {
  if (group.length < 2) continue;
  const base = group[0]!;
  const fail: string[] = [];
  for (const g of group.slice(1)) {
    for (const d of diffSemantic(base, g, "crosslang")) {
      fail.push(`${d.dimension} ${basename(base.path)}≠${basename(g.path)} (${d.detail})`);
    }
  }
  if (fail.length) {
    console.error(`PARITY FAIL ${key}: ${fail.join("; ")}`);
    bad++;
  } else {
    console.error(`PARITY OK ${key}: scene=${base.scene} steps=${group.map((g) => g.steps).join("/")} ops=${base.ops.length}`);
  }
}

if (broken) {
  if (bad === 0) {
    console.error("BROKEN VARIANT expected PARITY FAIL but all groups passed");
    process.exit(1);
  }
  console.error(`BROKEN VARIANT correctly failed (${bad} group(s))`);
  process.exit(0);
}
process.exit(bad ? 1 : 0);
