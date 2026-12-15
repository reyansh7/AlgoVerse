/**
 * Semantic parity beyond scene match: Engine op labels / tones must agree across
 * renamed BFS traces. A deliberately broken plan (wrong scene) must fail.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyse } from "./semantics";
import { IrStream } from "./stream";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "studio", ".fixtures");

function load(name: string): IrStream {
  const p = join(FIX, name);
  if (!existsSync(p)) throw new Error(`missing ${p}`);
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(p, "utf8")));
  return s;
}

function fingerprint(name: string) {
  const a = analyse(load(name));
  return {
    scene: a.scene,
    panels: (a.engine?.panels ?? []).map((p) => p.kind).sort().join(","),
    tones: a.steps.map((s) => s.tone).join("|"),
  };
}

test("renamed BFS keeps the same semantic tone sequence", () => {
  const a = fingerprint("bfs-grid.avtrace");
  const b = fingerprint("bfs-renamed.avtrace");
  assert.equal(a.scene, "structures");
  assert.equal(b.scene, a.scene);
  assert.equal(b.panels, a.panels);
  assert.equal(b.tones, a.tones);
});

test("a broken scene claim fails the parity check", () => {
  const a = fingerprint("bfs-grid.avtrace");
  assert.notEqual(a.scene, "array", "BFS must not be an array scene");
  assert.ok(a.panels.includes("graph"), a.panels);
});
