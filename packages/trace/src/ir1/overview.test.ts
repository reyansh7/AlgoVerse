/**
 * Overview playback groups steps into cards. Whatever the program, the cards
 * cover every step once, in order, at every level.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { cardAt, outline, visibleCards, type Card } from "./engine/outline";

const DIR = new URL("../../fixtures/regress/", import.meta.url);
const load = (name: string) => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(`${name}.avtrace`, DIR), "utf8"));
  const analysis = analyse(stream);
  return { analysis, engine: engineOf(analysis) };
};
const NAMES = readdirSync(DIR).filter((f) => f.endsWith(".avtrace")).map((f) => f.slice(0, -8));

function covers(cards: readonly Card[], from: number, to: number, where: string): void {
  let next = from;
  for (const c of cards) {
    assert.equal(c.from, next, `${where}: a gap or overlap before ${c.title}`);
    assert.ok(c.to >= c.from, `${where}: ${c.title} is empty`);
    next = c.to + 1;
    if (c.cards) covers(c.cards, c.from, c.to, `${where} > ${c.title}`);
  }
  assert.equal(next, to + 1, `${where}: steps left out`);
}

test("over every fixture, cards cover every step once at every level", () => {
  let planned = 0;
  for (const name of NAMES) {
    const { analysis, engine } = load(name);
    if (!engine) continue;
    planned++;
    const steps = engine.steps, cards = analysis.outline!;
    covers(cards, 0, steps.length - 1, name);
    const shown = visibleCards(cards);
    covers(shown.map((c) => ({ ...c, cards: undefined })), 0, steps.length - 1, `${name} (shown)`);
    assert.equal(new Set(shown.map((c) => c.key)).size, shown.length, `${name}: two cards share a key`);
    for (let i = 0; i < steps.length; i++) {
      const c = shown[cardAt(shown, i)];
      assert.ok(c.from <= i && i <= c.to, `${name}: cardAt(${i})`);
    }
    // Every step that changes something is counted by exactly one shown card.
    assert.equal(shown.reduce((n, c) => n + c.changes, 0), steps.filter((s) => s.drew).length, `${name}: changes counted`);
  }
  assert.ok(planned > 20, `${planned} fixtures planned`);
});

test("a call is one card that names what it was given and what it returned", () => {
  const titles: string[] = [];
  const walk = (cards: readonly Card[]) => { for (const c of cards) { titles.push(c.title); if (c.cards) walk(c.cards); } };
  walk(load("calls-search").analysis.outline!);
  assert.ok(titles.some((t) => /^\w+\(.*target=.*\) returns /.test(t)), titles.join(" | "));
});

test("a header check that leaves a loop is not a pass of it", () => {
  const steps = [
    { sentence: "i = 0", line: 1, drew: true, scope: [{ kind: "pass" as const, key: "p0", head: 1, end: 3, k: 0, entered: true }] },
    { sentence: "x = 1", line: 2, drew: true, scope: [{ kind: "pass" as const, key: "p0", head: 1, end: 3, k: 0, entered: true }] },
    { sentence: "Is i < 1? No", line: 1, drew: true, scope: [{ kind: "pass" as const, key: "p1", head: 1, end: 3, k: 1, entered: false }] },
  ];
  assert.deepEqual(outline(steps).map((c) => [c.from, c.to]), [[0, 1], [2, 2]]);
});

test("a recursion opens one level by default and keeps the rest one card each", () => {
  const call = (key: string, name: string) => ({ kind: "call" as const, key, name, implicit: false });
  const steps = Array.from({ length: 16 }, (_, i) => ({
    sentence: `s${i}`, line: 1, drew: true,
    // f calls itself twice under its first call, eight changes each
    scope: [call("c1", "f"), call(i < 8 ? "c2" : "c3", "f")],
  }));
  assert.deepEqual(visibleCards(outline(steps)).map((c) => [c.from, c.to]), [[0, 7], [8, 15]]);
});

test("steps that change nothing close the card before them", () => {
  const call = { kind: "call" as const, key: "c2", name: "f", implicit: false };
  const main = { kind: "call" as const, key: "c1", name: "main", implicit: false };
  const steps = [
    { sentence: "a", line: 1, drew: true, scope: [main, call] },
    { sentence: "back", line: 2, scope: [main] },
  ];
  const cards = outline(steps);
  covers(cards, 0, 1, "trailing");
  assert.deepEqual(visibleCards(cards).map((c) => [c.from, c.to]), [[0, 1]]);
});

test("a stretch with one change is named by it", () => {
  const cards = outline([{ sentence: "Is it empty? No", line: 3 }, { sentence: "Set a[0] to 1", line: 4, drew: true }]);
  assert.deepEqual(cards.map((c) => c.title), ["Set a[0] to 1"]);
});
