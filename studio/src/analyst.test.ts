import { test } from "node:test";
import assert from "node:assert/strict";
import { createAnalyst, onPage, ON_PAGE_LIMIT, type WorkerLike } from "./analyst";
import type { FromWorker, ToWorker } from "./protocol";

class Fake implements WorkerLike {
  sent: ToWorker[] = [];
  dead = false;
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  postMessage(m: ToWorker) { this.sent.push(m); }
  terminate() { this.dead = true; }
  say(m: FromWorker) { this.onmessage?.({ data: m }); }
}

function rig(local = false) {
  const workers: Fake[] = [];
  const seen: FromWorker[] = [];
  const onPage: ToWorker[] = [];
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  const analyst = createAnalyst({
    spawn: () => { const w = new Fake(); workers.push(w); return w; },
    deliver: (m) => seen.push(m),
    local: local ? () => ({ handle: (m) => onPage.push(m) }) : undefined,
    setTimer: (run, ms) => { timers.set(++next, { run, ms }); return next; },
    clearTimer: (h) => void timers.delete(h as number),
  });
  const elapse = () => { const due = [...timers.entries()]; timers.clear(); for (const [, t] of due) t.run(); };
  return { analyst, workers, seen, onPage, timers, elapse };
}
const lines: ToWorker = { type: "lines", lines: ["x"] };
const snapshot = (ver: number) => ({ type: "snapshot", snap: { ver } }) as unknown as FromWorker;
const errors = (seen: FromWorker[]) => seen.flatMap((m) => (m.type === "error" ? [m.message] : []));

test("work that runs past the time limit ends the worker and says so", () => {
  const { analyst, workers, seen, timers, elapse } = rig();
  analyst.send({ type: "reset" });
  analyst.send(lines);
  workers[0].say({ type: "ready" });
  workers[0].say({ type: "busy", on: true });
  assert.deepEqual([...timers.values()].map((t) => t.ms), [60_000]);
  elapse();
  assert.equal(workers[0].dead, true);
  assert.match(errors(seen)[0], /longer than 60 seconds/);
  analyst.send(lines);
  assert.equal(workers.length, 1, "nothing more is analysed until another recording is opened");
});

test("work that finishes in time leaves no timer behind", () => {
  const { workers, seen, timers } = rig();
  workers[0].say({ type: "ready" });
  workers[0].say({ type: "busy", on: true });
  workers[0].say(snapshot(1));
  workers[0].say({ type: "busy", on: false });
  assert.equal(timers.size, 0);
  assert.deepEqual(seen.map((m) => m.type), ["snapshot"]);
});

test("another recording gets a new worker when the last one is still at work, numbered after it", () => {
  const { analyst, workers, seen } = rig();
  workers[0].say({ type: "ready" });
  workers[0].say(snapshot(7));
  workers[0].say({ type: "busy", on: true });
  analyst.send({ type: "reset" });
  assert.equal(workers[0].dead, true);
  assert.deepEqual(workers[1].sent, [{ type: "reset", ver: 7 }]);
  workers[0].say(snapshot(8));
  assert.equal(seen.length, 1, "a worker that was ended is not listened to");
});

test("after a limit was hit the next recording is analysed again", () => {
  const { analyst, workers, elapse } = rig();
  workers[0].say({ type: "ready" });
  workers[0].say({ type: "busy", on: true });
  elapse();
  analyst.send({ type: "reset" });
  analyst.send(lines);
  assert.deepEqual(workers[1].sent.map((m) => m.type), ["reset", "lines"]);
});

test("the hub page never analyses on itself, whatever happens to the worker", () => {
  for (const how of ["error", "silence"] as const) {
    const { analyst, workers, seen, elapse } = rig();
    analyst.send({ type: "reset" });
    analyst.send(lines);
    if (how === "error") workers[0].onerror?.();
    else elapse();
    assert.equal(workers[0].dead, true);
    assert.match(errors(seen)[0], /could not start/);
  }
});

test("a standalone page whose worker cannot start analyses its own recording", () => {
  const { analyst, workers, seen, onPage } = rig(true);
  analyst.send({ type: "reset" });
  analyst.send(lines);
  workers[0].onerror?.();
  assert.deepEqual(onPage.map((m) => m.type), ["reset", "lines"]);
  analyst.send({ type: "grain", grain: "raw" });
  assert.equal(onPage.length, 3);
  assert.deepEqual(errors(seen), []);
});

test("a worker that dies while analysing is not replaced by the page", () => {
  const { workers, seen, onPage } = rig(true);
  workers[0].say({ type: "ready" });
  workers[0].onerror?.();
  assert.equal(onPage.length, 0);
  assert.match(errors(seen)[0], /stopped with an error/);
});

test("a standalone page analyses on itself only a recording small enough not to freeze it", () => {
  const seen: FromWorker[] = [];
  const handled: ToWorker["type"][] = [];
  const session = () => ({ handle: (m: ToWorker) => handled.push(m.type) });
  assert.equal(onPage(undefined, () => {}, session), undefined); // a served page has no recording of its own

  const page = onPage("recording", (m) => seen.push(m), session)!();
  // Nothing is said while the page is still starting: loading the recording clears earlier errors.
  assert.deepEqual(seen, []);
  const load = (...lines: string[]) => {
    page.handle({ type: "reset" } as ToWorker);
    page.handle({ type: "lines", lines } as ToWorker);
  };

  load("x".repeat(ON_PAGE_LIMIT - 1));
  assert.deepEqual(handled, ["reset", "lines"]);
  assert.deepEqual(seen, []);

  // Refused part way through: what was already taken in is dropped, so no part of it is drawn later.
  handled.length = 0;
  load("x");
  page.handle({ type: "lines", lines: ["x".repeat(ON_PAGE_LIMIT)] } as ToWorker);
  page.handle({ type: "lines", lines: ["x"] } as ToWorker);
  assert.deepEqual(handled, ["reset", "lines", "reset"]);
  assert.equal(seen.length, 1);
  assert.match((seen[0] as { message: string }).message, /too large to analyse on the page/);

  handled.length = 0;
  load("small");
  assert.deepEqual(handled, ["reset", "lines"]);
});
