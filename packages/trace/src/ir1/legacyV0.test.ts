import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { classifyTrace } from "./classify";
import { loadLegacyV0 } from "./legacyV0";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures");

test("classify: pretty v0 JSON is not mistaken for NDJSON", () => {
  const json = readFileSync(join(fixtures, "bubble.trace.json"), "utf8");
  const c = classifyTrace(json);
  assert.equal(c.kind, "v0");
});

test("classify: IR v1 NDJSON starting with { stays ir1", () => {
  const nd = [
    '{"t":"header","v":"1.0","sid":"s"}',
    '{"t":"src","fid":1,"path":"a.py","text":"x=1"}',
  ].join("\n");
  const c = classifyTrace(nd);
  assert.equal(c.kind, "ir1");
  assert.equal(c.kind === "ir1" && c.lines.length, 2);
});

test("classify: empty and BOM", () => {
  assert.equal(classifyTrace("").kind, "empty");
  assert.equal(classifyTrace("\uFEFF  \n").kind, "empty");
});

test("legacy v0 bubble reduces to an array scene of reconstructed steps", () => {
  const json = readFileSync(join(fixtures, "bubble.trace.json"), "utf8");
  const load = loadLegacyV0(json);
  assert.equal(load.version, "0.1");
  assert.equal(load.analysis.scene, "array");
  assert.equal(load.analysis.legacy?.version, "0.1");
  assert.ok(load.analysis.steps.length >= 2);
  assert.ok(load.analysis.steps.every((s) => s.p === "reconstructed"));
  assert.equal(load.analysis.complete, true);
  assert.ok(load.analysis.array);
  assert.deepEqual(load.analysis.array.initial, [5, 1, 4, 2]);
  assert.equal(load.analysis.array.sortedAtEnd, true);
  const swaps = load.analysis.steps.filter((s) => s.scene === "array" && s.delta?.type === "swap");
  assert.ok(swaps.length >= 1, "bubble should expose at least one swap delta");
  assert.ok(load.sources[0]?.text?.includes("def bubble_sort"));
  assert.ok(load.states.length === load.analysis.steps.length);
  const last = load.states[load.states.length - 1];
  assert.ok(last.frames.length >= 1);
  // C5 recognition must not be attached
  assert.equal(load.analysis.recognition, undefined);
});

test("legacy v0 graph-bfs becomes a graph scene without inventing a frontier", () => {
  const json = readFileSync(join(fixtures, "graph-bfs.trace.json"), "utf8");
  const load = loadLegacyV0(json);
  assert.equal(load.analysis.scene, "graph");
  assert.ok(load.analysis.graph && load.analysis.graph.nodes.length >= 1);
  assert.ok(load.analysis.steps.every((s) => s.p === "reconstructed" && s.scene === "graph"));
  const first = load.analysis.steps[0];
  assert.equal(first.scene, "graph");
  if (first.scene === "graph") {
    assert.deepEqual(first.frontier, []);
    assert.deepEqual(first.visited, []);
  }
});

test("legacy v0 tree document falls back to generic rather than inventing a tree engine", () => {
  const json = readFileSync(join(fixtures, "tree-insert.trace.json"), "utf8");
  const load = loadLegacyV0(json);
  assert.equal(load.analysis.scene, "generic");
  assert.ok(load.analysis.steps.every((s) => s.scene === "generic" && s.p === "reconstructed"));
});

test("invalid JSON is a validation error, not a silent empty scene", () => {
  assert.throws(() => loadLegacyV0("{not json"), /invalid JSON|TraceValidationError|expected a TraceDocument/);
});
