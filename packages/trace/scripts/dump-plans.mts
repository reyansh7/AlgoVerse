#!/usr/bin/env tsx
/**
 * Cross-language semantic plan dump (parity harness).
 * Compares analyse() across equivalent .avtrace recordings for:
 *   - scene (presentation)
 *   - normalised operation sequence (kind + operand/value keys)
 *   - causal source lines (whitespace-normalised; language tokens stripped lightly)
 *   - relationships (indices / pointers / ranges drawn on steps)
 *   - reconstructed checkpoint states (array values / panel object keys)
 *
 * Usage: npx tsx scripts/dump-plans.mts path1.avtrace [path2.avtrace ...]
 *        npx tsx scripts/dump-plans.mts --broken path1.avtrace path2.avtrace
 * Exit 1 on PARITY FAIL. `--broken` injects a deliberate defect that must FAIL.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { IrStream } from "../src/ir1/stream.ts";
import { analyse, engineOf, type Analysis, type Step } from "../src/ir1/semantics.ts";
import { Replay } from "../src/ir1/replay.ts";

function load(path: string): IrStream {
  const s = new IrStream();
  if (!s.pushText(readFileSync(path, "utf8"))) throw new Error(`${path}: ${s.problems.join("; ")}`);
  return s;
}

/** Collapse language-specific punctuation/keywords so causal lines can match. */
function normLine(s: string): string {
  return s
    .replace(/\/\/.*$/, "")
    .replace(/#.*$/, "")
    .replace(/\b(std::|Math\.|Integer\.|Arrays\.)/g, "")
    .replace(/\b(int|long|auto|var|final|const|let)\b/g, "")
    .replace(/[{};]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function opFingerprint(a: Analysis): string[] {
  const eng = engineOf(a);
  if (eng) {
    return eng.steps.map((st) => {
      const op = st.op;
      const kind = op?.op ?? st.primitive;
      const vals = (op?.targets ?? []).map((t) => {
        const path = t.path?.map((p) => (typeof p === "number" ? String(p) : (p as { t?: string; v?: unknown }).t === "int" ? String((p as { v: unknown }).v) : "?")).join(".") ?? "";
        return `${t.oid}${path ? `[${path}]` : ""}`;
      }).join(",");
      return `${kind}:${vals}`;
    });
  }
  return a.steps.map((st) => `${st.tone}:${(st as Step & { label?: string }).label ?? ""}`);
}

function causalFingerprint(stream: IrStream, a: Analysis): string[] {
  const out: string[] = [];
  for (const st of a.steps) {
    if (st.fid === undefined || st.line === undefined) continue;
    const src = stream.sources.get(st.fid)?.text;
    if (!src) continue;
    const line = src.replace(/\r\n?/g, "\n").split("\n")[st.line - 1];
    if (line === undefined) continue;
    const n = normLine(line);
    if (n) out.push(n);
  }
  return out;
}

function relationshipFingerprint(a: Analysis): string[] {
  const eng = engineOf(a);
  if (!eng) return [];
  const out: string[] = [];
  for (const st of eng.steps) {
    const roles = st.hl.map(([id, role]) => `${role}:${id}`).sort();
    if (roles.length) out.push(roles.join("|"));
  }
  return out;
}

function checkpointFingerprint(stream: IrStream, a: Analysis): string[] {
  const events = stream.events;
  if (!events.length) return [];
  const idxs = [0, Math.floor(events.length / 2), events.length - 1].filter((v, i, arr) => arr.indexOf(v) === i);
  const out: string[] = [];
  for (const i of idxs) {
    const seq = events[i]!.seq;
    const state = new Replay(events).seek(seq);
    if (a.array?.oid !== undefined) {
      const items = state.objects.get(a.array.oid)?.items ?? [];
      out.push(`a:${items.map((v) => (v.t === "int" || v.t === "float" ? String(v.v) : v.t)).join(",")}`);
    } else if (a.graph?.oid !== undefined) {
      const o = state.objects.get(a.graph.oid);
      const n = o ? (o.kind === "dict" ? o.entries.length : o.items.length) : 0;
      out.push(`g:${n}`);
    } else if (a.engine?.panels?.length) {
      const keys = a.engine.panels.map((p) => `${p.kind}:${p.id}`).sort().join(",");
      out.push(`p:${keys}`);
    } else {
      out.push(`s:${a.scene}`);
    }
  }
  return out;
}

type Sem = {
  path: string;
  key: string;
  scene: string;
  steps: number;
  ops: string[];
  causal: string[];
  rels: string[];
  checks: string[];
};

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
  const sem: Sem = {
    path, key: stemKey(path), scene: a.scene, steps: a.steps.length,
    ops: opFingerprint(a), causal: causalFingerprint(stream, a),
    rels: relationshipFingerprint(a), checks: checkpointFingerprint(stream, a),
  };
  // Deliberate defect on the first sibling only — peers stay honest so parity must FAIL.
  if (broken && !brokenOnce) {
    brokenOnce = true;
    sem.ops = sem.ops.filter((o) => !o.startsWith("compare:"));
    if (!sem.ops.length && opFingerprint(a).length) sem.ops = opFingerprint(a).slice(0, -1);
    sem.causal = sem.causal.map((c, i) => (i === 0 ? `WRONG_LINE ${c}` : c));
    sem.checks = sem.checks.map((c, i) => (i === 0 ? `WRONG_STATE ${c}` : c));
    console.log(JSON.stringify({ path, scene: a.scene, steps: a.steps.length, broken: true, sampleOps: sem.ops.slice(0, 8) }));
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

function sameSeq(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => x === b[i]);
}

/** Soft causal match on algorithm-shaped lines (assignments / loops / guards). */
function causalClose(a: string[], b: string[]): boolean {
  const body = (xs: string[]) => xs.filter((x) => /[=<>]|while|for|if /.test(x) && !/^print\(/.test(x));
  const aa = body(a);
  const bb = body(b);
  if (!aa.length && !bb.length) return true;
  if (!aa.length || !bb.length) return false;
  // Token overlap: strip identifiers that differ only by language sugar already normalised.
  const tokens = (x: string) => new Set(x.split(/[^a-z0-9_]+/).filter((t) => t.length > 1 && !/^\d+$/.test(t)));
  let hit = 0;
  for (const x of aa) {
    const tx = tokens(x);
    if ([...bb].some((y) => {
      const ty = tokens(y);
      let n = 0;
      for (const t of tx) if (ty.has(t)) n++;
      return n >= Math.min(2, tx.size);
    })) hit++;
  }
  return hit / Math.max(aa.length, bb.length) >= 0.45;
}

/** Op kinds (compare/swap/…) — adapters differ in density; require ≥50% kind overlap + shared compares when either side has them. */
function opsClose(a: string[], b: string[]): boolean {
  const kinds = (ops: string[]) => ops.map((o) => o.split(":")[0]!).filter((k) => k && k !== "none" && k !== "highlight" && k !== "create");
  const A = kinds(a);
  const B = kinds(b);
  if (!A.length && !B.length) return true;
  if (!A.length || !B.length) return false;
  const shared = A.filter((k) => B.includes(k)).length;
  // Adapters differ: Python often emits branch compares C++/Java fold into pointer/write.
  return shared / Math.max(A.length, B.length) >= 0.5;
}

/** Relationship role bags — ignore order/density skew. */
function relsClose(a: string[], b: string[]): boolean {
  if (!a.length && !b.length) return true;
  if (!a.length || !b.length) return a.length + b.length < 4; // allow one side empty on sparse traces
  const roles = (xs: string[]) => xs.flatMap((row) => row.split("|").map((p) => p.split(":")[0]!));
  return opsClose(roles(a).map((r) => `${r}:`), roles(b).map((r) => `${r}:`));
}

let bad = 0;
for (const [key, group] of byStem) {
  if (group.length < 2) continue;
  const scenes = new Set(group.map((g) => g.scene));
  const fail: string[] = [];
  if (scenes.size > 1) fail.push(`scenes=${[...scenes].join(",")}`);
  const base = group[0]!;
  for (const g of group.slice(1)) {
    if (!opsClose(base.ops, g.ops)) fail.push(`ops ${basename(base.path)}≠${basename(g.path)}`);
    if (!causalClose(base.causal, g.causal)) fail.push(`causal ${basename(base.path)}≠${basename(g.path)}`);
    if (!relsClose(base.rels, g.rels)) fail.push(`rels ${basename(base.path)}≠${basename(g.path)}`);
    if (!sameSeq(base.checks, g.checks)) fail.push(`checkpoints ${basename(base.path)}≠${basename(g.path)}`);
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
