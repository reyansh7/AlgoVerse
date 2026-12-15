/**
 * Semantic plan fingerprints for cross-language / mutation parity.
 * Dimensions: scene, ops (kind+operands), causal lines, relationships, checkpoints.
 */
import { Replay } from "./replay";
import { analyse, engineOf, type Analysis, type Step } from "./semantics";
import type { IrStream } from "./stream";

export type SemanticFp = {
  scene: string;
  ops: string[];
  causal: string[];
  rels: string[];
  checks: string[];
};

/** Collapse language-specific punctuation/keywords so causal lines can match. */
export function normLine(s: string): string {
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

export function opFingerprint(a: Analysis): string[] {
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

export function causalFingerprint(stream: IrStream, a: Analysis): string[] {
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

export function relationshipFingerprint(a: Analysis): string[] {
  const eng = engineOf(a);
  if (!eng) return [];
  const out: string[] = [];
  for (const st of eng.steps) {
    const roles = st.hl.map(([id, role]) => `${role}:${id}`).sort();
    if (roles.length) out.push(roles.join("|"));
  }
  return out;
}

export function checkpointFingerprint(stream: IrStream, a: Analysis): string[] {
  const events = stream.events;
  if (!events.length) return [];
  const idxs = [0, Math.floor(events.length / 2), events.length - 1].filter((v, i, arr) => arr.indexOf(v) === i);
  const out: string[] = [];
  for (const i of idxs) {
    const seq = events[i]!.seq;
    const state = new Replay(events).seek(seq);
    if (a.array?.oid !== undefined) {
      const items = state.objects.get(a.array.oid)?.items ?? [];
      out.push(`a:${items.map((v) => {
        if (v.t === "int") return "v" in v ? String(v.v) : String((v as { s: string }).s);
        if (v.t === "float") return "v" in v ? String(v.v) : String((v as { s: string }).s);
        return v.t;
      }).join(",")}`);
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

export function semanticFingerprint(stream: IrStream): SemanticFp {
  const a = analyse(stream);
  return {
    scene: a.scene,
    ops: opFingerprint(a),
    causal: causalFingerprint(stream, a),
    rels: relationshipFingerprint(a),
    checks: checkpointFingerprint(stream, a),
  };
}

function sameSeq(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => x === b[i]);
}

/** Soft causal match on algorithm-shaped lines (assignments / loops / guards). */
export function causalClose(a: string[], b: string[]): boolean {
  const body = (xs: string[]) => xs.filter((x) => /[=<>]|while|for|if /.test(x) && !/^print\(/.test(x));
  const aa = body(a);
  const bb = body(b);
  if (!aa.length && !bb.length) return true;
  if (!aa.length || !bb.length) return false;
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

/** Op kinds — adapters differ in density; require ≥50% kind overlap. */
export function opsClose(a: string[], b: string[]): boolean {
  const kinds = (ops: string[]) => ops.map((o) => o.split(":")[0]!).filter((k) => k && k !== "none" && k !== "highlight" && k !== "create");
  const A = kinds(a);
  const B = kinds(b);
  if (!A.length && !B.length) return true;
  if (!A.length || !B.length) return false;
  const shared = A.filter((k) => B.includes(k)).length;
  return shared / Math.max(A.length, B.length) >= 0.5;
}

/** Relationship role bags — ignore order/density skew. */
export function relsClose(a: string[], b: string[]): boolean {
  if (!a.length && !b.length) return true;
  if (!a.length || !b.length) return a.length + b.length < 4;
  const roles = (xs: string[]) => xs.flatMap((row) => row.split("|").map((p) => p.split(":")[0]!));
  return opsClose(roles(a).map((r) => `${r}:`), roles(b).map((r) => `${r}:`));
}

export type ParityMode = "strict" | "crosslang";

export type ParityDiff = {
  dimension: "scene" | "ops" | "ops_value" | "causal" | "rels" | "checks";
  detail: string;
};

/**
 * Compare two semantic fingerprints. Returns specific diffs (empty = parity OK).
 * - `strict`: exact sequence match (mutation tests / same-language clones)
 * - `crosslang`: soft matchers for adapter density skew
 */
export function diffSemantic(a: SemanticFp, b: SemanticFp, mode: ParityMode = "strict"): ParityDiff[] {
  const fail: ParityDiff[] = [];
  if (a.scene !== b.scene) fail.push({ dimension: "scene", detail: `${a.scene}≠${b.scene}` });

  if (mode === "strict") {
    if (!sameSeq(a.ops, b.ops)) {
      // Distinguish kind-only vs operand/value mutations when lengths match.
      const kindsA = a.ops.map((o) => o.split(":")[0]!);
      const kindsB = b.ops.map((o) => o.split(":")[0]!);
      if (sameSeq(kindsA, kindsB) && a.ops.some((o, i) => o !== b.ops[i])) {
        const i = a.ops.findIndex((o, j) => o !== b.ops[j]);
        fail.push({ dimension: "ops_value", detail: `at[${i}] ${a.ops[i]}≠${b.ops[i]}` });
      } else {
        fail.push({ dimension: "ops", detail: `len ${a.ops.length}/${b.ops.length}; first diverge ${firstDiverge(a.ops, b.ops)}` });
      }
    }
    if (!sameSeq(a.causal, b.causal)) fail.push({ dimension: "causal", detail: firstDiverge(a.causal, b.causal) });
    if (!sameSeq(a.rels, b.rels)) fail.push({ dimension: "rels", detail: firstDiverge(a.rels, b.rels) });
    if (!sameSeq(a.checks, b.checks)) fail.push({ dimension: "checks", detail: firstDiverge(a.checks, b.checks) });
  } else {
    if (!opsClose(a.ops, b.ops)) fail.push({ dimension: "ops", detail: "op-kind overlap below threshold" });
    if (!causalClose(a.causal, b.causal)) fail.push({ dimension: "causal", detail: "causal token overlap below threshold" });
    if (!relsClose(a.rels, b.rels)) fail.push({ dimension: "rels", detail: "relationship role bags diverge" });
    if (!sameSeq(a.checks, b.checks)) fail.push({ dimension: "checks", detail: firstDiverge(a.checks, b.checks) });
  }
  return fail;
}

function firstDiverge(a: string[], b: string[]): string {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return `at[${i}] ${a[i] ?? "<missing>"}≠${b[i] ?? "<missing>"}`;
  }
  return "equal";
}

/** Mutate a single dimension of a fingerprint (clone). Used by mutation tests + dump-plans --broken. */
export function mutateDimension(
  fp: SemanticFp,
  dim: "ops" | "ops_value" | "causal" | "rels" | "checks",
): SemanticFp {
  const out: SemanticFp = {
    scene: fp.scene,
    ops: [...fp.ops],
    causal: [...fp.causal],
    rels: [...fp.rels],
    checks: [...fp.checks],
  };
  switch (dim) {
    case "ops": {
      // Drop a compare (or first non-empty op) so the operation sequence changes.
      const i = out.ops.findIndex((o) => o.startsWith("compare:"));
      if (i >= 0) out.ops.splice(i, 1);
      else if (out.ops.length) out.ops.pop();
      else out.ops = ["compare:MUTATED"];
      break;
    }
    case "ops_value": {
      // Keep kind, alter operand/value payload.
      const i = out.ops.findIndex((o) => o.includes(":"));
      if (i >= 0) {
        const kind = out.ops[i]!.split(":")[0]!;
        out.ops[i] = `${kind}:MUTATED_VALUE`;
      } else {
        out.ops = ["swap:MUTATED_VALUE"];
      }
      break;
    }
    case "causal": {
      if (out.causal.length) out.causal[0] = `WRONG_LINE ${out.causal[0]}`;
      else out.causal = ["WRONG_LINE missing"];
      break;
    }
    case "rels": {
      if (out.rels.length) out.rels[0] = `focus:MUTATED`;
      else out.rels = ["focus:MUTATED"];
      break;
    }
    case "checks": {
      if (out.checks.length) out.checks[0] = `WRONG_STATE ${out.checks[0]}`;
      else out.checks = ["WRONG_STATE"];
      break;
    }
  }
  return out;
}
