/**
 * Corpus evaluation for M4: run the recogniser over every saved trace and
 * score it against the hand-written labels in programs.json.
 *
 *   cd studio && npx tsx ../corpus/evaluate.ts <trace_dir> [--json out.json] [--md out.md]
 *
 *   [--split dev|heldout|heldout2|all]
 *
 * Granularity: PROGRAM level. For each op/structure type, a program is a true
 * positive when the label lists the type and the recogniser emitted >= 1 of
 * it; a false positive when it emitted the type but the label does not list
 * it; a false negative when the label lists it and nothing was emitted.
 * Labels were written from reading the source (corpus/LABELING.md) before the
 * recogniser was run on the corpus; they are not edited to match its output.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { IrStream } from "../packages/trace/src/ir1/stream";
import { recognize, OP_KINDS, STRUCTURE_KINDS } from "../packages/trace/src/ir1/recognize";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dir = resolve(args[0] ?? join(here, "out"));
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const spec = JSON.parse(readFileSync(join(here, "programs.json"), "utf8"));
// --split dev|heldout|heldout2|all (default all). heldout was the original
// 23-program split. heldout2 is a later independent set, labelled from source
// before it was scored, and is reported separately.
const split = opt("--split") ?? "all";
spec.programs = spec.programs.filter((p: { split?: string }) => split === "all" || (p.split ?? "dev") === split);

type Cell = { tp: number; fp: number; fn: number; fpIds: string[]; fnIds: string[] };
const blank = (): Cell => ({ tp: 0, fp: 0, fn: 0, fpIds: [], fnIds: [] });
const opT: Record<string, Cell> = Object.fromEntries(OP_KINDS.map((k) => [k, blank()]));
const stT: Record<string, Cell> = Object.fromEntries(STRUCTURE_KINDS.map((k) => [k, blank()]));
const integrity = { ops: 0, observedOps: 0, basisMismatch: 0, missingEvidence: 0 };
const perProgram: unknown[] = [];
let evaluated = 0;
const missing: string[] = [];

for (const p of spec.programs) {
  const f = join(dir, `${p.id}.avtrace`);
  if (!existsSync(f)) { missing.push(p.id); continue; }
  const s = new IrStream();
  s.pushText(readFileSync(f, "utf8"));
  const rec = recognize(s);
  evaluated++;
  const bySeq = new Map(s.events.map((e) => [e.seq, e]));
  for (const o of rec.ops) {
    integrity.ops++;
    if ((o as { p: string }).p === "observed" || (o as { basis: string }).basis === undefined) integrity.observedOps++;
    if (!o.evidence.length) integrity.missingEvidence++;
    const ps = o.evidence.map((q) => bySeq.get(q)?.p ?? "missing");
    const weakest = ps.every((q) => q === "observed") ? "observed" : "reconstructed";
    if (ps.includes("missing")) integrity.missingEvidence++;
    // basis may be weaker than the evidence (replayed operands), never stronger
    if (o.basis === "observed" && weakest !== "observed") integrity.basisMismatch++;
  }
  const gotOps = new Set(rec.ops.map((o) => o.op));
  const gotSt = new Set(rec.structures.map((x) => x.kind));
  const score = (table: Record<string, Cell>, want: string[], got: Set<string>) => {
    for (const k of Object.keys(table)) {
      const w = want.includes(k), g = got.has(k);
      if (w && g) table[k].tp++;
      else if (g) { table[k].fp++; table[k].fpIds.push(p.id); }
      else if (w) { table[k].fn++; table[k].fnIds.push(p.id); }
    }
  };
  score(opT, p.labels.ops, gotOps);
  score(stT, p.labels.structures, gotSt);
  const counts: Record<string, number> = {};
  for (const o of rec.ops) counts[o.op] = (counts[o.op] ?? 0) + 1;
  perProgram.push({ id: p.id, labels: p.labels, got: { structures: [...gotSt].sort(), ops: counts } });
}

const pr = (c: Cell) => ({ precision: c.tp + c.fp ? c.tp / (c.tp + c.fp) : null, recall: c.tp + c.fn ? c.tp / (c.tp + c.fn) : null });
const micro = (t: Record<string, Cell>) => { const s = Object.values(t).reduce((a, c) => ({ tp: a.tp + c.tp, fp: a.fp + c.fp, fn: a.fn + c.fn }), { tp: 0, fp: 0, fn: 0 }); return { ...s, precision: s.tp / (s.tp + s.fp), recall: s.tp / (s.tp + s.fn) }; };
const out = {
  split, traces: dir, python: (() => { try { return JSON.parse(readFileSync(join(dir, "run-report.json"), "utf8")).python; } catch { return "?"; } })(),
  programs: spec.programs.length, evaluated, missing, granularity: "program",
  ops: Object.fromEntries(Object.entries(opT).map(([k, c]) => [k, { ...c, ...pr(c) }])),
  structures: Object.fromEntries(Object.entries(stT).map(([k, c]) => [k, { ...c, ...pr(c) }])),
  microOps: micro(opT), microStructures: micro(stT), integrity, perProgram,
};
const f2 = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));
let md = `| type | TP | FP | FN | precision | recall | false positives | false negatives |\n|---|---|---|---|---|---|---|---|\n`;
for (const [title, t] of [["op", opT], ["structure", stT]] as const) {
  for (const [k, c] of Object.entries(t)) md += `| ${title} \`${k}\` | ${c.tp} | ${c.fp} | ${c.fn} | ${f2(pr(c).precision)} | ${f2(pr(c).recall)} | ${c.fpIds.join(", ")} | ${c.fnIds.join(", ")} |\n`;
}
const mo = out.microOps, ms = out.microStructures;
md += `\nMicro-average ops: precision ${mo.precision.toFixed(3)}, recall ${mo.recall.toFixed(3)} (TP ${mo.tp}, FP ${mo.fp}, FN ${mo.fn}).\n`;
md += `Micro-average structures: precision ${ms.precision.toFixed(3)}, recall ${ms.recall.toFixed(3)} (TP ${ms.tp}, FP ${ms.fp}, FN ${ms.fn}).\n`;
md += `Integrity: ${integrity.ops} ops, ${integrity.observedOps} stamped observed, ${integrity.basisMismatch} with a basis stronger than their evidence, ${integrity.missingEvidence} without resolvable evidence.\n`;
if (opt("--json")) writeFileSync(opt("--json")!, JSON.stringify(out, null, 1));
if (opt("--md")) writeFileSync(opt("--md")!, md);
console.log(`evaluated ${evaluated}/${spec.programs.length} programs from ${dir}${missing.length ? `; missing ${missing.join(",")}` : ""}`);
console.log(md);
