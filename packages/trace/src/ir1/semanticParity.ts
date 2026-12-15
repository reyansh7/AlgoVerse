/**
 * Semantic plan fingerprints — a regression harness, not a proof of equivalence.
 * Dimensions: scene, ops (kind+paths+operand values), causal lines, relationships, checkpoints.
 *
 * One acceptance contract (`diffSemantic`) rejects wrong operands, missing
 * required operations (ordered sequences with multiplicity), wrong relationship
 * endpoints (oid-normalized), wrong causal shapes, and wrong reconstructed
 * values. Cross-language mode aligns equivalent milestones. Mutations prefer
 * plan-level edits before fingerprint extraction.
 */
import type { EngineStep } from "./engine/engine";
import { Replay } from "./replay";
import { analyse, engineOf, type Analysis, type Step } from "./semantics";
import type { IrStream } from "./stream";
import type { Value } from "./types";

export type SemanticFp = {
  scene: string;
  ops: string[];
  causal: string[];
  rels: string[];
  checks: string[];
};

const SKIP_OP = new Set(["none", "highlight", "create", "pointer", "frame-enter", "frame-exit", "expand", "collapse"]);
const DECISION_OP = new Set(["compare", "swap", "visit", "relax", "link", "unlink"]);
const CAUSAL_KEEP = new Set([
  "if", "while", "for", "return", "print", "len", "size", "length", "true", "false", "none",
  "not", "and", "or", "in", "is", "deque", "popleft", "append", "push", "pop",
]);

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

/** Normalize decision operand text so "1 > 3" and "1>3" align across langs. */
function normOperands(s: string): string {
  return s.replace(/\s+/g, "");
}

/** Fingerprint ops: oid-stripped paths + numeric/decision operand values. */
export function opFingerprint(a: Analysis, steps?: readonly EngineStep[]): string[] {
  const list = steps ?? engineOf(a)?.steps;
  if (list) {
    return list.map((st) => {
      const op = st.op;
      const kind = op?.op ?? st.primitive;
      const vals = (op?.targets ?? []).map((t) => {
        const path = t.path?.map((p) => (typeof p === "number" ? String(p) : (p as { t?: string; v?: unknown }).t === "int" ? String((p as { v: unknown }).v) : "?")).join(".") ?? "";
        // Path only — adapter oid allocation is not a semantic difference.
        return path ? `[${path}]` : "";
      }).join(",");
      const value = op?.decision?.operands ? `#${normOperands(op.decision.operands)}` : "";
      return `${kind}:${vals}${value}`;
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

/** Strip adapter oids but keep slot/path endpoints so wrong cells still diverge. */
export function normMarkId(id: string): string {
  return id
    .replace(/^o:\d+(?=:)/, "o:_")
    .replace(/^n:\d+/, "n:_")
    .replace(/^s:\d+/, "s:_")
    .replace(/^e:\d+>/, "e:_>")
    .replace(/>(\d+)$/, ">_")
    .replace(/^arc:\d+:/, "arc:_:")
    .replace(/^cmp:\d+>/, "cmp:_>");
}

export function relationshipFingerprint(a: Analysis, steps?: readonly EngineStep[]): string[] {
  const list = steps ?? engineOf(a)?.steps;
  if (!list) return [];
  const out: string[] = [];
  for (const st of list) {
    const roles = st.hl.map(([id, role]) => `${role}:${normMarkId(id)}`).sort();
    if (roles.length) out.push(roles.join("|"));
  }
  return out;
}

function scalarFp(v: Value): string {
  if (v.t === "int" || v.t === "float") return "v" in v ? String(v.v) : String((v as { s: string }).s);
  if (v.t === "str") return JSON.stringify(v.v);
  if (v.t === "bool") return String(v.v);
  if (v.t === "none") return "none";
  if (v.t === "ref") return `ref`;
  return v.t;
}

function objectContents(state: ReturnType<Replay["seek"]>, oid: number): string {
  const o = state.objects.get(oid);
  if (!o) return "?";
  if (o.kind === "dict") {
    return o.entries.map(([k, v]) => `${scalarFp(k)}:${v.t === "ref" ? objectContents(state, v.oid) : scalarFp(v)}`).join(",");
  }
  return o.items.map((v) => (v.t === "ref" ? objectContents(state, v.oid) : scalarFp(v))).join(",");
}

/** Checkpoint fingerprints: reconstructed contents, not panel ids or mere sizes. */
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
      out.push(`a:${items.map(scalarFp).join(",")}`);
    } else if (a.graph?.oid !== undefined) {
      out.push(`g:${objectContents(state, a.graph.oid)}`);
    } else if (a.engine?.panels?.length) {
      // Prefer primary structure panel contents over id lists.
      const primary = a.engine.panels.find((p) => p.kind === "array" || p.kind === "graph" || p.kind === "matrix")
        ?? a.engine.panels[0]!;
      const eng = engineOf(a);
      const spec = eng?.panels.find((p) => p.id === primary.id);
      const oid = spec?.oids[0];
      if (oid !== undefined && state.objects.has(oid)) {
        out.push(`${primary.kind[0]}:${objectContents(state, oid)}`);
      } else if (primary.kind === "string") {
        const top = state.frames[state.frames.length - 1];
        const text = top ? Object.values(top.locals).find((v) => v.t === "str") : undefined;
        out.push(`s:${text && text.t === "str" ? JSON.stringify(text.v) : ""}`);
      } else {
        // Fall back to sorted live object contents (identity-free values).
        const parts: string[] = [];
        for (const [oid, o] of [...state.objects.entries()].sort((x, y) => x[0] - y[0])) {
          if (o.kind === "list" || o.kind === "dict") parts.push(`${o.kind}:{${objectContents(state, oid)}}`);
        }
        out.push(parts.length ? parts.join("|") : `s:${a.scene}`);
      }
    } else {
      const parts: string[] = [];
      for (const [oid, o] of [...state.objects.entries()].sort((x, y) => x[0] - y[0])) {
        if (o.kind === "list" || o.kind === "dict") parts.push(`${o.kind}:{${objectContents(state, oid)}}`);
      }
      out.push(parts.length ? parts.join("|") : `s:${a.scene}`);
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

function setEq(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/**
 * Decision milestones as an ordered sequence (multiplicity preserved) plus
 * alien payloads (wrong / non-structural operands). Value suffix `#…` is part
 * of the milestone token so wrong numeric operands diverge.
 */
export function opMilestones(ops: string[]): { decision: string[]; kinds: string[]; alien: string[] } {
  const decision: string[] = [];
  const kinds: string[] = [];
  const alien: string[] = [];
  const kindSeen = new Set<string>();
  for (const o of ops) {
    const kind = o.split(":")[0]!;
    if (!kind || SKIP_OP.has(kind)) continue;
    if (!kindSeen.has(kind)) {
      kindSeen.add(kind);
      kinds.push(kind);
    }
    const rest = o.slice(kind.length + 1);
    const paths = [...rest.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]!);
    const value = (rest.match(/#(.+)$/) ?? [])[1];
    const pathPart = paths.length ? `[${paths.join(",")}]` : "";
    // Structural = paths and/or a value suffix. Bare MUTATED_VALUE (no paths) is alien.
    const structural =
      rest === "" ||
      /^(\[\d+(?:\.\d+)*\])(,\[\d+(?:\.\d+)*\])*(#.*)?$/.test(rest) ||
      /^#/.test(rest);
    if (!structural) alien.push(`${kind}:${rest}`);
    else if (value && !/^[\d.<>=!+\-*/|&]+$/.test(value) && value.includes("MUTATED")) alien.push(`${kind}:${rest}`);
    if (DECISION_OP.has(kind) && (paths.length || value)) {
      decision.push(`${kind}:${pathPart}${value ? `#${value}` : ""}`);
    }
  }
  return { decision, kinds, alien };
}

/** Ordered decision sequences + alien payloads (dump-plans / diagnostics). */
export function opsClose(a: string[], b: string[]): boolean {
  const A = opMilestones(a);
  const B = opMilestones(b);
  if (!sameSeq(A.decision, B.decision)) return false;
  if (!sameSeq(A.alien, B.alien)) return false;
  for (const k of DECISION_OP) {
    if (A.kinds.includes(k) !== B.kinds.includes(k)) return false;
  }
  return true;
}

/**
 * Identifier-normalized causal shapes: `_ = _[0]`, `loop`, `if _[_] > _`, …
 * Aligns equivalent milestones across languages without requiring identical source.
 */
export function causalShape(line: string): string | null {
  let s = normLine(line);
  if (!s || /^print\b/.test(s) || /^return 0$/.test(s) || /^system\.out\b/.test(s)) return null;
  s = s.replace(/\b[a-z_][a-z0-9_]*\b/g, (t) => (CAUSAL_KEEP.has(t) ? t : "_"));
  s = s.replace(/_\s*\.\s*(size|length)\s*\(\s*\)/g, "_.len");
  s = s.replace(/\blen\s*\(\s*_\s*\)/g, "_.len");
  s = s.replace(/\+\+\s*_|_ \+\+|_ \+= 1/g, "incr");
  s = s.replace(/--\s*_|_ --|_ \-= 1/g, "incr");
  if (/^for\b/.test(s) || /^while\b/.test(s)) return "loop";
  if (/^if\b/.test(s)) {
    let rest = s.replace(/^if\s*/, "").replace(/:\s*$/, "").trim();
    let cond = rest;
    if (rest.startsWith("(")) {
      let depth = 0;
      let end = -1;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "(") depth++;
        else if (rest[i] === ")") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end >= 0) cond = rest.slice(1, end).trim();
    }
    return `if ${cond}`;
  }
  if (!/[=<>]|return|incr|loop|if /.test(s)) return null;
  return s.replace(/\s+/g, " ").trim();
}

/** All shapes found on a line (if-guard plus fused then-assignment when present). */
export function causalShapesOn(line: string): string[] {
  const out: string[] = [];
  let s = normLine(line);
  if (!s || /^print\b/.test(s) || /^return 0$/.test(s)) return out;
  const primary = causalShape(line);
  if (primary) out.push(primary);
  // C/Java: if (cond) lhs = rhs — also record the then-assignment as a milestone.
  if (/^if\s*\(/.test(s)) {
    let depth = 0;
    let end = -1;
    const rest = s.replace(/^if\s*/, "");
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "(") depth++;
      else if (rest[i] === ")") {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end >= 0) {
      const thenPart = rest.slice(end + 1).trim();
      if (thenPart && !/^if\b/.test(thenPart)) {
        const thenShape = causalShape(thenPart);
        if (thenShape && thenShape !== primary) out.push(thenShape);
      }
    }
  }
  return out;
}

export function causalMilestones(lines: string[]): Set<string> {
  const out = new Set<string>();
  for (const line of lines) for (const sh of causalShapesOn(line)) out.add(sh);
  return out;
}

/**
 * Cross-language causal agreement on algorithm milestones:
 * loop presence, if-guards, and indexed init `_ = _[0]`.
 * Language-specific loop bookkeeping (`i = 1`, `incr`, bare `return`) is ignored.
 */
export function causalClose(a: string[], b: string[]): boolean {
  const core = (lines: string[]) => {
    const S = causalMilestones(lines);
    const c = new Set<string>();
    for (const s of S) {
      if (s === "loop") c.add("loop");
      else if (s.startsWith("if ")) c.add(s);
      else if (s === "_ = _[0]") c.add(s);
      else if (s === "_ = _[_]") c.add(s);
    }
    return c;
  };
  const A = core(a);
  const B = core(b);
  if (!A.size && !B.size) return true;
  return setEq(A, B);
}

/**
 * Relationship endpoints: role + oid-normalized mark id (slot kept).
 * Adapter density may add extra marks on one side — allow subset. Fail when each
 * side has unique endpoints (conflicting cells) so a wrong endpoint still rejects.
 */
export function relsClose(a: string[], b: string[]): boolean {
  if (!a.length && !b.length) return true;
  if (!a.length || !b.length) return a.length + b.length < 4;
  const tokens = (xs: string[]) => {
    const out: string[] = [];
    for (const row of xs) for (const p of row.split("|")) out.push(p);
    return new Set(out);
  };
  const A = tokens(a);
  const B = tokens(b);
  const onlyA = [...A].filter((x) => !B.has(x));
  const onlyB = [...B].filter((x) => !A.has(x));
  return onlyA.length === 0 || onlyB.length === 0;
}

export type ParityMode = "strict" | "crosslang";

export type ParityDiff = {
  dimension: "scene" | "ops" | "ops_value" | "causal" | "rels" | "checks";
  detail: string;
};

/**
 * Compare two semantic fingerprints. Returns specific diffs (empty = parity OK).
 *
 * Both modes reject wrong operands, missing/reordered required ops (ordered
 * sequences with multiplicity), wrong relationship endpoints, wrong causal
 * shapes, and wrong reconstructed checkpoint contents. `strict` additionally
 * requires exact raw sequence equality. `crosslang` is the acceptance contract
 * used by mutation tests — a regression harness, not a proof.
 */
export function diffSemantic(a: SemanticFp, b: SemanticFp, mode: ParityMode = "strict"): ParityDiff[] {
  const fail: ParityDiff[] = [];
  if (a.scene !== b.scene) fail.push({ dimension: "scene", detail: `${a.scene}≠${b.scene}` });

  const A = opMilestones(a.ops);
  const B = opMilestones(b.ops);
  if (!sameSeq(A.alien, B.alien)) {
    fail.push({ dimension: "ops_value", detail: `operands ${A.alien.join("|") || "∅"}≠${B.alien.join("|") || "∅"}` });
  } else if (!sameSeq(A.decision, B.decision)) {
    const stripVal = (s: string) => s.replace(/#.*$/, "");
    if (sameSeq(A.decision.map(stripVal), B.decision.map(stripVal))) {
      fail.push({ dimension: "ops_value", detail: `values ${firstDiverge(A.decision, B.decision)}` });
    } else {
      fail.push({ dimension: "ops", detail: `decision ${firstDiverge(A.decision, B.decision)}` });
    }
  } else {
    for (const k of DECISION_OP) {
      if (A.kinds.includes(k) !== B.kinds.includes(k)) {
        fail.push({ dimension: "ops", detail: `missing kind ${k}` });
        break;
      }
    }
  }

  if (mode === "strict") {
    if (!fail.some((d) => d.dimension === "ops" || d.dimension === "ops_value") && !sameSeq(a.ops, b.ops)) {
      const kindsA = a.ops.map((o) => o.split(":")[0]!);
      const kindsB = b.ops.map((o) => o.split(":")[0]!);
      if (sameSeq(kindsA, kindsB) && a.ops.some((o, i) => o !== b.ops[i])) {
        const i = a.ops.findIndex((o, j) => o !== b.ops[j]);
        if (!fail.some((d) => d.dimension === "ops_value")) {
          fail.push({ dimension: "ops_value", detail: `at[${i}] ${a.ops[i]}≠${b.ops[i]}` });
        }
      } else if (!fail.some((d) => d.dimension === "ops")) {
        fail.push({ dimension: "ops", detail: `len ${a.ops.length}/${b.ops.length}; first diverge ${firstDiverge(a.ops, b.ops)}` });
      }
    }
    if (!sameSeq(a.causal, b.causal)) fail.push({ dimension: "causal", detail: firstDiverge(a.causal, b.causal) });
    if (!sameSeq(a.rels, b.rels)) fail.push({ dimension: "rels", detail: firstDiverge(a.rels, b.rels) });
  } else {
    if (!causalClose(a.causal, b.causal)) {
      fail.push({
        dimension: "causal",
        detail: `shapes ${[...causalMilestones(a.causal)].sort().join(" | ")}≠${[...causalMilestones(b.causal)].sort().join(" | ")}`,
      });
    }
    if (!relsClose(a.rels, b.rels)) fail.push({ dimension: "rels", detail: "relationship endpoints diverge" });
  }

  // Checkpoints always compare reconstructed contents (both modes).
  if (!sameSeq(a.checks, b.checks)) fail.push({ dimension: "checks", detail: firstDiverge(a.checks, b.checks) });
  return fail;
}

function firstDiverge(a: string[], b: string[]): string {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return `at[${i}] ${a[i] ?? "<missing>"}≠${b[i] ?? "<missing>"}`;
  }
  return "equal";
}

export type ParityDim = "ops" | "ops_value" | "causal" | "rels" | "checks";

/**
 * Mutate a cloned plan step list, then re-extract fingerprints.
 * Prefer this over string-level mutateDimension so regressions exercise the
 * real extractors. Does not mutate the Engine (steps is readonly).
 */
export function mutateAnalysis(stream: IrStream, a: Analysis, dim: ParityDim): SemanticFp {
  const eng = engineOf(a);
  if (!eng) return mutateDimension(semanticFingerprint(stream), dim);

  const steps: EngineStep[] = eng.steps.map((st) => ({
    ...st,
    op: st.op
      ? {
          ...st.op,
          targets: st.op.targets.map((t) => ({ ...t, path: t.path ? [...t.path] : undefined })),
          decision: st.op.decision ? { ...st.op.decision } : undefined,
        }
      : undefined,
    hl: st.hl.map(([id, role]) => [id, role] as [string, typeof role]),
  }));

  switch (dim) {
    case "ops_value": {
      const st = steps.find((s) => s.op?.decision?.operands);
      if (st?.op?.decision) st.op.decision = { ...st.op.decision, operands: "999 > 999" };
      else {
        const cmp = steps.find((s) => s.op?.op === "compare");
        if (cmp?.op) {
          cmp.op = {
            ...cmp.op,
            decision: { expression: "MUTATED", operands: "999 > 1", outcome: true, confirmed: true },
          };
        }
      }
      break;
    }
    case "ops": {
      // Prefer reordering two decision steps (order); else drop one (multiplicity).
      const idxs = steps.map((s, i) => (s.op && DECISION_OP.has(s.op.op) ? i : -1)).filter((i) => i >= 0);
      if (idxs.length >= 2) {
        const i = idxs[0]!, j = idxs[1]!;
        const tmp = steps[i]!;
        steps[i] = steps[j]!;
        steps[j] = tmp;
      } else if (idxs.length === 1) {
        steps.splice(idxs[0]!, 1);
      } else {
        return mutateDimension(fingerprintOf(stream, a), "ops");
      }
      break;
    }
    case "rels": {
      const st = steps.find((s) => s.hl.length > 0);
      if (st) st.hl = st.hl.map(([id, role], n) => (n === 0 ? (["o:999:999", role] as typeof st.hl[0]) : [id, role]));
      else return mutateDimension(fingerprintOf(stream, a), "rels");
      break;
    }
    case "causal":
    case "checks":
      return mutateDimension(fingerprintOf(stream, a), dim);
  }
  return fingerprintOf(stream, a, steps);
}

/** Fingerprint an already-analysed plan (optional mutated engine steps). */
export function fingerprintOf(stream: IrStream, a: Analysis, steps?: readonly EngineStep[]): SemanticFp {
  return {
    scene: a.scene,
    ops: opFingerprint(a, steps),
    causal: causalFingerprint(stream, a),
    rels: relationshipFingerprint(a, steps),
    checks: checkpointFingerprint(stream, a),
  };
}

/** Mutate a single dimension of a fingerprint (clone). dump-plans --broken + fallback. */
export function mutateDimension(
  fp: SemanticFp,
  dim: ParityDim,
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
      // Drop one path-bearing decision op from an ordered sequence (multiplicity).
      const i = out.ops.findIndex((o) => {
        const k = o.split(":")[0]!;
        return DECISION_OP.has(k) && /\[[^\]]+\]/.test(o);
      });
      if (i >= 0) out.ops.splice(i, 1);
      else out.ops = [...out.ops, "compare:[999]"];
      break;
    }
    case "ops_value": {
      // Keep path, alter numeric operand value — acceptance must reject this.
      const i = out.ops.findIndex((o) => /#/.test(o) || /\[[^\]]+\]/.test(o));
      if (i >= 0) {
        const kind = out.ops[i]!.split(":")[0]!;
        const paths = [...out.ops[i]!.matchAll(/\[([^\]]*)\]/g)].map((m) => `[${m[1]}]`).join(",");
        out.ops[i] = paths ? `${kind}:${paths}#999>999` : `${kind}:MUTATED_VALUE`;
      } else {
        out.ops = ["swap:MUTATED_VALUE"];
      }
      break;
    }
    case "causal": {
      out.causal = ["if MUTATED_GUARD != OK", ...out.causal];
      break;
    }
    case "rels": {
      // Wrong endpoint id (normalized) — endpoint bag equality must fail.
      if (out.rels.length) {
        const row = out.rels[0]!.split("|");
        row[0] = row[0]!.replace(/:.*$/, ":999:999").replace(/^[^:]*/, (r) => r);
        // Force a concrete wrong endpoint token.
        out.rels[0] = `focus:o:999:999`;
      } else {
        out.rels = ["focus:o:999:999"];
      }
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
