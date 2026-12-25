/**
 * A structure that is empty and has never held anything has nothing to show: it waits behind the ones
 * that do, so a table of buckets made up front does not take the stage from the board being filled.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IrStream } from "../stream";
import { analyse, engineOf } from "../semantics";
import { Replay } from "../replay";
import { packStage, structureScore, type StageSlot } from "./layout";

test("an unused structure ranks behind the same structure holding something", () => {
  const slot = (id: string, idle: boolean): StageSlot => ({ id, kind: "set", extent: 9, heat: 0, writes: 0, idle });
  assert.ok(structureScore(slot("a", true)) < structureScore(slot("b", false)));
  const boxes = packStage([slot("empty-1", true), slot("full", false), slot("empty-2", true)], [], 1000, 600);
  const area = (id: string) => { const b = boxes.get(id)!; return b.w * b.h; };
  assert.ok(area("full") > area("empty-1") && area("full") > area("empty-2"), "the one with content gets the room");
});

test("while sets are still empty and unused, only the ones holding something are drawn as full panels", () => {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/regress/idle-sets.avtrace");
  const stream = new IrStream();
  assert.ok(stream.pushText(readFileSync(file, "utf8")), stream.problems.join("; "));
  const engine = engineOf(analyse(stream))!;
  const replay = new Replay(stream.events);
  let checked = 0;
  for (let i = 0; i < engine.steps.length; i++) {
    const state = replay.seek(engine.steps[i].seq);
    const sets = engine.panels.filter((p) => p.kind === "set" && p.oids.every((id) => state.objects.has(id)));
    const holding = sets.filter((p) => p.oids.some((id) => (state.objects.get(id)?.items.length ?? 0) > 0));
    if (!holding.length || holding.length === sets.length) continue;
    const drawn = new Map(engine.sceneAt(i).panels.map((p) => [p.id, p]));
    const tall = (id: string) => (drawn.get(id)?.h ?? 0) > 40;
    // every set drawn as a full panel holds something (the empties are one-line chips)
    for (const p of sets) if (!holding.includes(p)) assert.equal(tall(p.id), false, `step ${i}: an empty, unused set is drawn as a full panel`);
    assert.ok(holding.some((p) => tall(p.id)), `step ${i}: the set that holds something is drawn`);
    checked++;
  }
  assert.ok(checked > 5, "the recording has steps with both kinds of set");
});
