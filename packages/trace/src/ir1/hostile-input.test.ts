import test from "node:test";
import assert from "node:assert/strict";
import { IrStream } from "./stream";
import { discoverWindows, inclusiveWindows } from "./cursors";

const header = { seq: 0, k: "session", p: "observed", schema: "algoverse.ir", version: "1.0", session: "s", clock: { unit: "ns", kind: "monotonic" }, producer: { lang: "python", runtime: "x", adapter: "t", adapter_version: "0", backend: "x", capabilities: [] }, requires: [], options: {}, limits: {}, entry: "m.py" };

test("a line that is not a JSON object fails the stream with a reason instead of throwing", () => {
  for (const bad of ["null", "7", "[1,2]", '"text"']) {
    const stream = new IrStream();
    stream.pushText(`${JSON.stringify(header)}\n${bad}\n`);
    assert.ok(stream.problems.some((p) => /not a JSON object/.test(p)), `a stream with the line ${bad} reports a problem`);
  }
});

test("a session header whose version is not text fails the stream with a reason instead of throwing", () => {
  const stream = new IrStream();
  stream.pushText(`${JSON.stringify({ ...header, version: 1 })}\n`);
  assert.ok(stream.problems.some((p) => /version/.test(p)));
});

test("loop-header discovery stays fast on a hostile source of repeated loop openers", () => {
  const text = "for(a=".repeat(20_000);
  const started = Date.now();
  discoverWindows([{ text }]);
  inclusiveWindows([{ text }]);
  assert.ok(Date.now() - started < 2000, "a recording's source text cannot make the cursor search take more than a moment");
});
