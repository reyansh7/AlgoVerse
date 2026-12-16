/**
 * Real recordings of the two programs whose playback was reported as unreadable.
 * The expected operations are written out from the program's own semantics, not
 * read back from the planner.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyse, engineOf, type Analysis } from "./semantics";
import { IrStream } from "./stream";

const here = dirname(fileURLToPath(import.meta.url));

function plan(name: string): { analysis: Analysis; stream: IrStream } {
  const stream = new IrStream();
  assert.ok(stream.pushText(readFileSync(resolve(here, "../../fixtures/owner", name), "utf8")), stream.problems.join("; "));
  return { analysis: analyse(stream), stream };
}

const sentences = (a: Analysis): string[] => a.steps.map((s) => (s as { sentence?: string; text?: string }).sentence ?? (s as { text?: string }).text ?? "");

const SCORES = [10, 9, 8, 7, 7, 7, 5, 5];
const THRESHOLD = 7;

test("every evaluated predicate of an `and` chain is its own step, and short-circuit skips the rest", () => {
  const said = sentences(plan("score-py.avtrace").analysis);
  const got = said
    .map((s) => /Compare (score >= a\[k - 1\]|score > 0) · (.+) — (true|false)/.exec(s))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => `${m[2]} ${m[3]}`);
  const want: string[] = [];
  for (const score of SCORES) {
    want.push(`${score} >= ${THRESHOLD} ${score >= THRESHOLD}`);
    if (score >= THRESHOLD) want.push(`${score} > 0 true`);
  }
  assert.deepEqual(got, want);
});

test("each counter increment is its own step, located on the statement that did it", () => {
  const { analysis } = plan("score-py.avtrace");
  const steps = analysis.steps.filter((s) => /^count (changes|is)/.test((s as { sentence: string }).sentence));
  assert.deepEqual(
    steps.map((s) => [(s as { sentence: string }).sentence, s.line]),
    [
      ["count is 0", 4],
      ["count changes from 0 to 1", 8], ["count changes from 1 to 2", 8], ["count changes from 2 to 3", 8],
      ["count changes from 3 to 4", 8], ["count changes from 4 to 5", 8], ["count changes from 5 to 6", 8],
    ],
  );
});

test("each loop item is a step that names its position, even when values repeat", () => {
  const { analysis } = plan("score-py.avtrace");
  const got = sentences(analysis).filter((s) => / · item \d+ of /.test(s));
  assert.deepEqual(got, SCORES.map((v, i) => `score = ${v} · item ${i + 1} of 8 in a`));
});

test("the active element stays marked through its whole iteration", () => {
  const { analysis } = plan("score-py.avtrace");
  const engine = engineOf(analysis)!;
  let position = -1;
  for (const step of engine.steps) {
    const m = / · item (\d+) of /.exec(step.sentence);
    if (m) position = Number(m[1]) - 1;
    if (position < 0 || step.label === "Done") continue;
    const scene = engine.sceneAt(step.i);
    const tag = scene.marks.filter((k) => k.id === "iter:score");
    assert.equal(tag.length, 1, `step ${step.i + 1} "${step.sentence}" lost the iterator`);
    const cell = scene.marks.filter((k) => k.kind === "rect" && k.id.startsWith("1:")).sort((a, b) => a.x - b.x)[position];
    const at = tag[0] as unknown as { x: number };
    assert.ok(cell && at.x >= cell.x && at.x <= cell.x + cell.w, `step ${step.i + 1} marks the wrong slot`);
  }
});
