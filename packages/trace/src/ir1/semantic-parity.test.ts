/**
 * Semantic parity regression harness (not a proof of equivalence).
 * A valid pair must agree under crosslang; plan-level mutations applied before
 * fingerprint extraction must each produce a specific diff from the same contract.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import {
  diffSemantic,
  fingerprintOf,
  mutateAnalysis,
  mutateDimension,
  opMilestones,
  semanticFingerprint,
  type ParityDim,
  type SemanticFp,
} from "./semanticParity";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "studio", ".fixtures");
const CROSSLANG = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "crosslang");

function load(path: string): IrStream {
  if (!existsSync(path)) throw new Error(`missing ${path}`);
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")));
  return s;
}

function loadFixture(name: string): IrStream {
  return load(join(FIX, name));
}

test("renamed BFS keeps the same semantic fingerprint (crosslang causal milestones)", () => {
  // Renames change identifier tokens; acceptance uses identifier-normalized causal shapes.
  const a = semanticFingerprint(loadFixture("bfs-grid.avtrace"));
  const b = semanticFingerprint(loadFixture("bfs-renamed.avtrace"));
  assert.equal(a.scene, "structures");
  const diffs = diffSemantic(a, b, "crosslang");
  assert.deepEqual(diffs, [], `unexpected diffs: ${JSON.stringify(diffs)}`);
});

test("valid maxscan pair agrees; each single-dimension plan mutation is rejected", () => {
  const path = join(CROSSLANG, "maxscan-py.avtrace");
  assert.ok(existsSync(path), `missing ${path}`);
  const stream = load(path);
  const analysis = analyse(stream);
  const base = fingerprintOf(stream, analysis);
  assert.ok(base.ops.length > 0, "expected ops");
  assert.ok(base.causal.length > 0, "expected causal lines");
  assert.ok(base.checks.length > 0, "expected checkpoints");

  const clone: SemanticFp = {
    scene: base.scene,
    ops: [...base.ops],
    causal: [...base.causal],
    rels: [...base.rels],
    checks: [...base.checks],
  };
  assert.deepEqual(diffSemantic(base, clone, "strict"), []);

  const cases: { dim: ParityDim; expect: ParityDim }[] = [
    { dim: "ops", expect: "ops" },
    { dim: "ops_value", expect: "ops_value" },
    { dim: "causal", expect: "causal" },
    { dim: "rels", expect: "rels" },
    { dim: "checks", expect: "checks" },
  ];

  for (const { dim, expect } of cases) {
    const mutated = mutateAnalysis(stream, analysis, dim);
    const diffs = diffSemantic(base, mutated, "crosslang");
    assert.ok(diffs.length > 0, `${dim}: expected rejection`);
    assert.ok(
      diffs.some((d) => d.dimension === expect || (expect === "ops_value" && d.dimension === "ops")),
      `${dim}: expected dimension=${expect}, got ${JSON.stringify(diffs)}`,
    );
    if (expect === "causal" || expect === "rels" || expect === "checks") {
      for (const other of ["ops", "ops_value", "causal", "rels", "checks"] as const) {
        if (other === expect) continue;
        assert.equal(
          diffs.some((d) => d.dimension === other),
          false,
          `${dim}: should not also fail ${other}: ${JSON.stringify(diffs)}`,
        );
      }
    }
  }
});

test("crosslang rejects wrong numeric operand, reorder, missing repeated op, wrong relationship endpoint", () => {
  const path = join(CROSSLANG, "maxscan-py.avtrace");
  assert.ok(existsSync(path), `missing ${path}`);
  const stream = load(path);
  const analysis = analyse(stream);
  const base = fingerprintOf(stream, analysis);
  const decisions = opMilestones(base.ops).decision;
  assert.ok(decisions.length >= 2, `need ≥2 decision milestones, got ${decisions.length}`);

  // Wrong numeric operand (plan-level).
  {
    const mut = mutateAnalysis(stream, analysis, "ops_value");
    const diffs = diffSemantic(base, mut, "crosslang");
    assert.ok(diffs.some((d) => d.dimension === "ops_value"), JSON.stringify(diffs));
  }

  // Reordered decision ops (ordered sequence).
  {
    const mut = mutateAnalysis(stream, analysis, "ops");
    const diffs = diffSemantic(base, mut, "crosslang");
    assert.ok(diffs.some((d) => d.dimension === "ops"), JSON.stringify(diffs));
    assert.ok(!sameDecisionOrder(base.ops, mut.ops), "reorder should change decision order");
  }

  // Missing repeated op: duplicate a milestone then drop one copy.
  {
    const withRepeat: SemanticFp = {
      ...base,
      ops: (() => {
        const i = base.ops.findIndex((o) => o.startsWith("compare:") && o.includes("["));
        assert.ok(i >= 0);
        const copy = [...base.ops];
        copy.splice(i, 0, base.ops[i]!);
        return copy;
      })(),
    };
    assert.deepEqual(diffSemantic(withRepeat, withRepeat, "crosslang"), []);
    const missing = mutateDimension(withRepeat, "ops"); // drops one path-bearing compare
    const diffs = diffSemantic(withRepeat, missing, "crosslang");
    assert.ok(diffs.some((d) => d.dimension === "ops"), JSON.stringify(diffs));
    assert.ok(
      opMilestones(withRepeat.ops).decision.length > opMilestones(missing.ops).decision.length,
      "multiplicity must shrink",
    );
  }

  // Wrong relationship endpoint.
  {
    const mut = mutateAnalysis(stream, analysis, "rels");
    const diffs = diffSemantic(base, mut, "crosslang");
    assert.ok(diffs.some((d) => d.dimension === "rels"), JSON.stringify(diffs));
  }
});

function sameDecisionOrder(a: string[], b: string[]): boolean {
  const A = opMilestones(a).decision;
  const B = opMilestones(b).decision;
  return A.length === B.length && A.every((x, i) => x === B[i]);
}

test("scene-only mismatch is not enough for the mutation harness (ops must also be checked)", () => {
  const a = analyse(loadFixture("bfs-grid.avtrace"));
  assert.equal(a.scene, "structures");
  assert.notEqual(a.scene, "array");
  const stream = loadFixture("bfs-grid.avtrace");
  const fp = semanticFingerprint(stream);
  const poisoned = mutateDimension(fp, "ops");
  poisoned.scene = fp.scene;
  const diffs = diffSemantic(fp, poisoned, "crosslang");
  assert.ok(diffs.some((d) => d.dimension === "ops" || d.dimension === "ops_value"), JSON.stringify(diffs));
  assert.equal(diffs.some((d) => d.dimension === "scene"), false);
});
