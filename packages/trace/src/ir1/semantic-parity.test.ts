/**
 * Semantic parity beyond scene match, plus per-dimension mutation tests.
 * A valid pair must agree; mutating ops / values / causal / rels / checks
 * must each produce a specific diff from diffSemantic (strict mode).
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
  mutateDimension,
  semanticFingerprint,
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

test("valid maxscan pair agrees; each single-dimension mutation is rejected with a specific diff", () => {
  const path = join(CROSSLANG, "maxscan-py.avtrace");
  assert.ok(existsSync(path), `missing ${path}`);
  const base = semanticFingerprint(load(path));
  assert.ok(base.ops.length > 0, "expected ops");
  assert.ok(base.causal.length > 0, "expected causal lines");
  assert.ok(base.checks.length > 0, "expected checkpoints");

  // Honest clone must pass.
  const clone: SemanticFp = {
    scene: base.scene,
    ops: [...base.ops],
    causal: [...base.causal],
    rels: [...base.rels],
    checks: [...base.checks],
  };
  assert.deepEqual(diffSemantic(base, clone, "strict"), []);

  type ParityDim = "ops" | "ops_value" | "causal" | "rels" | "checks";
  const cases: { dim: Parameters<typeof mutateDimension>[1]; expect: ParityDim }[] = [
    { dim: "ops", expect: "ops" },
    { dim: "ops_value", expect: "ops_value" },
    { dim: "causal", expect: "causal" },
    { dim: "rels", expect: "rels" },
    { dim: "checks", expect: "checks" },
  ];

  for (const { dim, expect } of cases) {
    const mutated = mutateDimension(base, dim);
    // Same comparison contract used for cross-language acceptance.
    const diffs = diffSemantic(base, mutated, "crosslang");
    assert.ok(diffs.length > 0, `${dim}: expected rejection`);
    assert.ok(
      diffs.some((d) => d.dimension === expect || (expect === "ops_value" && d.dimension === "ops")),
      `${dim}: expected dimension=${expect}, got ${JSON.stringify(diffs)}`,
    );
    // Other dimensions should remain clean when only one is mutated.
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

test("scene-only mismatch is not enough for the mutation harness (ops must also be checked)", () => {
  // Document that asserting scene≠array is insufficient: a fingerprint can share
  // scene while still failing ops/causal/rels/checks under mutation.
  const a = analyse(loadFixture("bfs-grid.avtrace"));
  assert.equal(a.scene, "structures");
  assert.notEqual(a.scene, "array");
  const fp = semanticFingerprint(loadFixture("bfs-grid.avtrace"));
  const poisoned = mutateDimension(fp, "ops");
  poisoned.scene = fp.scene; // scene stays honest
  const diffs = diffSemantic(fp, poisoned, "crosslang");
  assert.ok(diffs.some((d) => d.dimension === "ops" || d.dimension === "ops_value"), JSON.stringify(diffs));
  assert.equal(diffs.some((d) => d.dimension === "scene"), false);
});
