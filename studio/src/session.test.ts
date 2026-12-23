import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession } from "./session";
import type { FromWorker } from "./protocol";

const header = { seq: 0, k: "session", p: "observed", schema: "algoverse.ir", version: "1.0", session: "s", clock: { unit: "ns", kind: "monotonic" }, producer: { lang: "python", runtime: "x", adapter: "t", adapter_version: "0", backend: "x", capabilities: [] }, requires: [], options: {}, limits: {}, entry: "m.py" };
const end = { seq: 1, t: 1, p: "observed", k: "session.end", outcome: "return", complete: true, events: 0, dropped: 0 };

test("every piece of work is announced, the deferred snapshot included, and numbering carries on", async () => {
  const seen: FromWorker[] = [];
  let done = () => {};
  const finished = new Promise<void>((res) => (done = res));
  const session = createSession((m) => {
    seen.push(m);
    if (m.type === "busy" && !m.on && seen.some((x) => x.type === "snapshot")) done();
  });
  session.handle({ type: "reset", ver: 5 });
  session.handle({ type: "lines", lines: [header, end].map((e) => JSON.stringify(e)) });
  await finished;
  assert.deepEqual(seen.map((m) => (m.type === "busy" ? `busy:${m.on}` : m.type)),
    ["busy:true", "busy:false", "busy:true", "busy:false", "busy:true", "snapshot", "busy:false"]);
  const snap = seen.find((m) => m.type === "snapshot");
  assert.equal(snap?.type === "snapshot" && snap.snap.ver, 6);
});
