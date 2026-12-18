/**
 * A recording with more steps than one plan holds is read in pages. A page must
 * be the same steps, drawn the same way, as that part of an uncapped plan.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IrStream } from "../stream";
import { analyse, engineOf } from "../semantics";
import { recognize } from "../recognize";
import { Engine } from "./engine";

/** A list whose slots are counted up `swaps` times. */
function swapping(swaps: number): IrStream {
  const rows: Record<string, unknown>[] = [];
  const add = (e: Record<string, unknown>) => rows.push({ seq: rows.length + 1, t: rows.length, p: "observed", lane: 0, ...e });
  const int = (v: number) => ({ t: "int", v });
  const items = Array.from({ length: 8 }, (_, i) => i);
  add({ k: "frame.enter", fr: 1, fn: { name: "f", fid: 1, line: 1 }, args: [] });
  add({ k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 8, items: items.map(int) } });
  add({ k: "var.set", fr: 1, scope: "local", name: "a", v: { t: "ref", oid: 1 } });
  for (let n = 0; n < swaps; n++) {
    const i = n % 7;
    add({ k: "line", fr: 1, loc: { f: 1, l: 3 } });
    items[i] += 1;
    add({ k: "obj.mut", oid: 1, op: "set", path: [int(i)], v: int(items[i]) });
  }
  add({ k: "frame.exit", fr: 1, how: "return" });
  add({ k: "session.end", outcome: "return", complete: true, events: rows.length + 1 });
  const stream = new IrStream();
  const head = readFileSync(new URL("../../../fixtures/regress/trie-dict-children.avtrace", import.meta.url), "utf8").split("\n")[0];
  stream.pushText([head, ...rows.map((r) => JSON.stringify(r))].join("\n") + "\n");
  assert.equal(stream.problems.length, 0, stream.problems.join());
  return stream;
}

const SIZE = 400;

test("every page matches the same part of an uncapped plan, and the pages reach the end", () => {
  const stream = swapping(1500);
  const rec = recognize(stream);
  const whole = new Engine(stream, rec, { done: true, maxSteps: 1_000_000 });
  assert.ok(whole.steps.length > 3 * SIZE, `only ${whole.steps.length} steps`);
  let from = 0, reached = 0, pages = 0;
  for (;;) {
    const page = new Engine(stream, rec, { done: true, maxSteps: SIZE, from });
    pages++;
    assert.ok(page.first <= from, "a page starts no later than asked");
    assert.ok(page.first <= reached, "no step is skipped between pages");
    assert.ok(page.steps.length <= SIZE);
    const last = page.next === undefined ? page.steps.length : page.steps.length - 1; // a cut page ends on a summary
    for (let i = 0; i < last; i += 37) {
      const mine = page.steps[i], theirs = whole.steps[page.first + i];
      assert.equal(mine.i, i);
      assert.deepEqual([mine.seq, mine.sentence], [theirs.seq, theirs.sentence], `step ${page.first + i}`);
      assert.deepEqual(page.sceneAt(i).marks, whole.sceneAt(page.first + i).marks, `scene ${page.first + i}`);
    }
    reached = page.first + last;
    if (page.next === undefined) break;
    assert.ok(page.next > from, "pages move forward");
    from = page.next;
    assert.ok(pages < 20);
  }
  assert.equal(reached, whole.steps.length);
});

test("the last page ends on the finished program without being asked where it starts", () => {
  const stream = swapping(1500);
  const rec = recognize(stream);
  const whole = new Engine(stream, rec, { done: true, maxSteps: 1_000_000 });
  const tail = new Engine(stream, rec, { done: true, maxSteps: SIZE, from: "end" });
  assert.ok(whole.steps.length > 3 * SIZE, `only ${whole.steps.length} steps`);
  assert.equal(tail.next, undefined);
  assert.ok(tail.steps.length > 1 && tail.steps.length <= SIZE);
  assert.equal(tail.first + tail.steps.length, whole.steps.length);
  assert.equal(tail.steps.at(-1)!.label, "Done");
  assert.deepEqual(tail.sceneAt(tail.steps.length - 1).marks, whole.sceneAt(whole.steps.length - 1).marks);
});

test("an analysis says which page it holds, and whether there is another", () => {
  const stream = swapping(21_000);
  const first = analyse(stream);
  assert.equal(first.page?.first, 0);
  assert.ok((first.page?.next ?? 0) > 19_000, JSON.stringify(first.page));
  const second = analyse(stream, { from: first.page!.next });
  assert.ok(second.page!.first > 19_000 && second.page!.next === undefined, JSON.stringify(second.page));
  assert.equal(second.steps.at(-1)!.tone, "done");
  assert.equal(engineOf(second)!.first, second.page!.first);
});
