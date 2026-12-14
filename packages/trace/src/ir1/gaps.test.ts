/** The analysis carries what each gap says was not recorded, so Studio can show it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import type { AvtraceLine } from "./types";

test("gap details reach the analysis once each", () => {
  let seq = 1;
  const ev = (rest: Record<string, unknown>) => ({ seq: seq, t: seq++, p: "observed", ...rest }) as AvtraceLine;
  const gap = () => ev({ k: "gap", lane: 0, reason: "unsupported", scope: "objects", detail: "the local tp is not recorded" });
  const s = new IrStream();
  assert.ok(s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "gaps", created: "2026-01-01T00:00:00Z",
    producer: { lang: "cpp", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine));
  for (const line of [ev({ k: "frame.enter", fr: 1, lane: 0, fn: { name: "main", fid: 1, line: 1 }, args: [] }), gap(), gap()]) {
    assert.ok(s.push(line), s.problems.join("; "));
  }
  const a = analyse(s);
  assert.equal(a.gaps, 2);
  assert.deepEqual(a.gapDetails, ["the local tp is not recorded"]);
});
