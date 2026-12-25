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

function recording(lines: Record<string, unknown>[], lang: unknown = "cpp") {
  const s = new IrStream();
  s.push({
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "gaps", created: "2026-01-01T00:00:00Z",
    producer: { lang: "cpp", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  } as AvtraceLine);
  s.push({ seq: 1, t: 1, p: "observed", k: "source", fid: 1, path: "a.cpp", sha256: "0", lang, text: "int main() {}\n" } as unknown as AvtraceLine);
  lines.forEach((rest, i) => s.push({ seq: i + 2, t: i + 2, p: "observed", lane: 0, ...rest } as unknown as AvtraceLine));
  return s;
}
const enter = { k: "frame.enter", fr: 1, fn: { name: "main", qualname: "main", fid: 1, line: 1 }, args: [] };
const end = (complete: boolean) => ({ k: "session.end", outcome: "return", complete, events: 0, dropped: 0 });

test("a page that is not the last does not say how the run ended", () => {
  const items = [0, 1, 2].map((v) => ({ t: "int", v }));
  const made = [
    { k: "obj.new", fr: 1, loc: { f: 1, l: 1 }, oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", items, len: 3 } },
    { k: "var.set", fr: 1, loc: { f: 1, l: 1 }, scope: "local", name: "xs", v: { t: "ref", oid: 1 } },
  ];
  const sets = Array.from({ length: 25_000 }, (_, i) => ({ k: "obj.mut", fr: 1, loc: { f: 1, l: 1 }, oid: 1, op: "set", path: [{ t: "int", v: i % 3 }], v: { t: "int", v: i } }));
  const a = analyse(recording([enter, ...made, ...sets, end(false)]));
  assert.ok(a.page?.next !== undefined, "the recording is long enough to have a second page");
  assert.ok(!a.steps.some((s) => /The program returned/.test(s.sentence)), a.steps.at(-1)!.sentence);
});

test("a gap about other threads is told in its own words", () => {
  const gap = { k: "gap", reason: "unsupported", scope: "lanes", detail: "only the calling thread is recorded" };
  const a = analyse(recording([enter, gap, end(false)]));
  assert.ok(a.steps.some((s) => s.sentence === "Recording note: only the calling thread is recorded"), a.steps.map((s) => s.sentence).join(" | "));
});

test("a source record naming its language with a number does not stop the analysis", () => {
  const s = recording([enter, end(true)], 7);
  assert.doesNotThrow(() => analyse(s));
  assert.ok(s.problems.some((p) => /lang/.test(p)), s.problems.join("; "));
});
