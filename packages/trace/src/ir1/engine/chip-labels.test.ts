/**
 * A collapsed structure is a chip one line high: its label stays inside it, with the count kept and the
 * title cut. A list drawn as a tree counts the items its own row shows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "../stream";
import { analyse, engineOf } from "../semantics";
import { chipLabel } from "./engine";

const fits = (label: string, w: number) => label.length * 13 * 0.6 <= w - 16;

test("a chip title is cut to its box and the count is kept", () => {
  assert.equal(chipLabel("List · seen", 4, 300), "List · seen · 4");
  for (const w of [72, 90, 140, 200]) {
    const label = chipLabel("References · a very long container name", 12345, w);
    assert.ok(fits(label, w), `${label} in ${w}px`);
    assert.ok(label.endsWith("12345"), label);
  }
  assert.ok(chipLabel("References · a very long container name", 7, 140).includes("…"));
});

function engineFor(name: string) {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(`../../../fixtures/regress/${name}.avtrace`, import.meta.url), "utf8"));
  return engineOf(analyse(stream))!;
}

test("every chip of a recording with many structures holds its label", () => {
  const engine = engineFor("wide-many");
  let chips = 0;
  for (let i = 0; i < engine.steps.length; i += 3) {
    for (const m of engine.sceneAt(i).marks) {
      if (!m.id.startsWith("chip:")) continue;
      chips++;
      assert.ok(fits(m.label!, m.w), `step ${i}: "${m.label}" in ${m.w.toFixed(0)}px`);
    }
  }
  assert.ok(chips > 0, "the recording has chips");
});

test("a list drawn as a tree never reports none of its items in view", () => {
  for (const name of ["itree-bottom-up", "itree-recursive", "itree-zero-based", "itree-java", "itree-cpp"]) {
    const engine = engineFor(name);
    for (let i = 0; i < engine.steps.length; i += 2) {
      for (const p of engine.sceneAt(i).panels) assert.doesNotMatch(p.note ?? "", / 0 in view/, `${name} step ${i}: ${p.title}`);
    }
  }
});

test("a narrow chip keeps the variable's name over the kind of structure", () => {
  assert.equal(chipLabel("List · rows", 9, 90), "rows · 9");
  assert.equal(chipLabel("Tree in a list · tg", 20, 110), "tg · 20");
});
