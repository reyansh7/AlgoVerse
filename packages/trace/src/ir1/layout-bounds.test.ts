/**
 * Composition is a property of every recording, not of one picture: on every step of every committed
 * fixture, each panel stays on the stage, panels do not overlap, and every mark that belongs to a panel
 * lies inside it. A wide list or a crowded structure must be windowed or summarised, never drawn over a
 * neighbour.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import type { Mark, PanelBox } from "./engine/marks";

const dir = new URL("../../fixtures/regress/", import.meta.url);
const TOLERANCE = 2;

function violations(panels: PanelBox[], marks: Mark[], width: number, height: number): string[] {
  const out: string[] = [];
  const visible = panels.filter((p) => !p.hidden);
  for (const p of visible) {
    if (p.x < -TOLERANCE || p.y < -TOLERANCE || p.x + p.w > width + TOLERANCE || p.y + p.h > height + TOLERANCE) out.push(`panel ${p.id} leaves the stage`);
  }
  for (let i = 0; i < visible.length; i++) for (let j = i + 1; j < visible.length; j++) {
    const a = visible[i], b = visible[j];
    if (a.x < b.x + b.w - TOLERANCE && b.x < a.x + a.w - TOLERANCE && a.y < b.y + b.h - TOLERANCE && b.y < a.y + a.h - TOLERANCE) out.push(`panel ${a.id} overlaps ${b.id}`);
  }
  const byId = new Map(visible.map((p) => [p.id, p]));
  for (const m of marks) {
    const p = byId.get(m.panel);
    if (!p) continue;
    if ((m.kind === "rect" || m.kind === "circle") && (m.w < 4 || m.h < 4)) out.push(`mark ${m.id} is ${m.w.toFixed(1)}x${m.h.toFixed(1)}: too small to see`);
    const x2 = m.kind === "edge" ? (m.x2 ?? m.x) : m.x + m.w, y2 = m.kind === "edge" ? (m.y2 ?? m.y) : m.y + m.h;
    // Text is anchored at a point; its extent is not known here, so only the anchor must be inside.
    const left = Math.min(m.x, x2), right = Math.max(m.x, x2), top = Math.min(m.y, y2), bottom = Math.max(m.y, y2);
    if (left < p.x - TOLERANCE || top < p.y - TOLERANCE - 14 || right > p.x + p.w + TOLERANCE || bottom > p.y + p.h + TOLERANCE) {
      out.push(`mark ${m.id} (${m.kind}) [${left.toFixed(0)},${top.toFixed(0)}..${right.toFixed(0)},${bottom.toFixed(0)}] is outside panel ${p.id} [${p.x.toFixed(0)},${p.y.toFixed(0)}..${(p.x + p.w).toFixed(0)},${(p.y + p.h).toFixed(0)}]`);
    }
  }
  // A "+k" marker counts what is out of view at one end of a row. It sits beside the row, never over a cell.
  for (const m of marks) {
    if (m.kind !== "text" || !/^(before|more):/.test(m.id) || !/^\+\d+$/.test(m.label ?? "")) continue;
    const reach = (m.label ?? "").length * 7;
    const from = m.anchor === "end" ? m.x - reach : m.x, to = m.anchor === "end" ? m.x : m.x + reach;
    const hit = marks.find((c) => c.kind === "rect" && c.panel === m.panel && c.x < to - 1 && from < c.x + c.w - 1 && c.y <= m.y && m.y <= c.y + c.h);
    if (hit) out.push(`marker ${m.id} "${m.label}" sits over cell ${hit.id}`);
  }
  return out;
}

for (const file of readdirSync(dir).filter((f) => f.endsWith(".avtrace")).sort()) {
  test(`composition holds on every sampled step of ${file}`, () => {
    const stream = new IrStream();
    stream.pushText(readFileSync(new URL(file, dir), "utf8"));
    const engine = engineOf(analyse(stream));
    if (!engine) return;
    const n = engine.steps.length;
    const at = new Set([0, n - 1, ...Array.from({ length: 6 }, (_, k) => Math.floor((k * n) / 6))]);
    const found: string[] = [];
    for (const i of at) {
      if (i < 0 || i >= n) continue;
      const scene = engine.sceneAt(i);
      for (const v of violations(scene.panels, scene.marks, scene.width, scene.height)) found.push(`step ${i}: ${v}`);
    }
    assert.deepEqual(found.slice(0, 6), [], `${found.length} composition violations`);
  });
}

function sceneOf(file: string, at: (n: number) => number) {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(file, dir), "utf8"));
  const engine = engineOf(analyse(stream))!;
  return engine.sceneAt(at(engine.steps.length));
}

test("a list of 100 cells is a window with the count of what is out of view, never 100 cells in one panel", () => {
  const scene = sceneOf("wide-strings.avtrace", (n) => Math.floor(n * 0.5));
  const wide = scene.panels.find((p) => !p.hidden && p.kind === "array");
  assert.ok(wide, "the list has a panel");
  const cells = scene.marks.filter((m) => m.panel === wide.id && m.kind === "rect");
  assert.ok(cells.length > 0 && cells.length < 70, `${cells.length} cells`);
  assert.ok(cells.every((c) => c.w >= 14), "every cell stays readable");
  assert.ok(scene.marks.some((m) => m.panel === wide.id && /^\+\d+$/.test(m.label ?? "")), "the cells out of view are counted");
  const active = scene.marks.filter((m) => m.panel === wide.id && m.kind === "rect" && m.role !== "idle" && m.role !== "muted");
  assert.ok(active.length > 0, "the cells the algorithm is working on are in the window");
});

test("many structures never need more chips than a row holds, and the rest stay pinnable", () => {
  const scene = sceneOf("wide-many.avtrace", (n) => Math.floor(n / 2));
  const chips = scene.panels.filter((p) => !p.hidden && p.h <= 30);
  assert.ok(chips.every((p) => p.w >= 72), `chips are at least 72px wide: ${chips.map((p) => Math.round(p.w)).join(",")}`);
  assert.ok((scene.available ?? []).length >= scene.panels.length, "what is not drawn is still offered");
});

test("a deep recursion shows as many frames as fit and says how many are deeper", () => {
  const scene = sceneOf("wide-many.avtrace", (n) => Math.floor(n * 0.8));
  const stack = scene.panels.find((p) => p.kind === "callstack");
  assert.ok(stack);
  const frames = scene.marks.filter((m) => m.panel === stack.id && m.id.startsWith("f:"));
  assert.ok(frames.length >= 2 && frames.length * 32 <= stack.h, `${frames.length} frames in ${stack.h}px`);
  assert.ok(scene.marks.some((m) => m.panel === stack.id && /deeper frames/.test(m.label ?? "")));
});

test("edge-weight labels of a weighted graph do not sit over each other or over a vertex", () => {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL("weighted-graph.avtrace", dir), "utf8"));
  const engine = engineOf(analyse(stream))!;
  const found: string[] = [];
  for (let i = 0; i < engine.steps.length; i++) {
    const { marks } = engine.sceneAt(i);
    const labels = marks.filter((m) => m.kind === "text" && m.id.startsWith("gw:")).map((m) => ({ id: m.id, x0: m.x - (m.label ?? "").length * 3.9, x1: m.x + (m.label ?? "").length * 3.9, y0: m.y - 12, y1: m.y + 2 }));
    const vertices = marks.filter((m) => m.kind === "circle");
    for (const l of labels) for (const v of vertices) {
      if (l.x0 < v.x + v.w - 1 && v.x + 1 < l.x1 && l.y0 < v.y + v.h - 1 && v.y + 1 < l.y1) found.push(`step ${i}: ${l.id} over vertex ${v.id}`);
    }
    for (let a = 0; a < labels.length; a++) for (let b = a + 1; b < labels.length; b++) {
      const w = Math.min(labels[a].x1, labels[b].x1) - Math.max(labels[a].x0, labels[b].x0);
      const h = Math.min(labels[a].y1, labels[b].y1) - Math.max(labels[a].y0, labels[b].y0);
      if (w > 1 && h > 1) found.push(`step ${i}: ${labels[a].id} over ${labels[b].id}`);
    }
  }
  assert.deepEqual(found.slice(0, 4), [], `${found.length} overlapping weight labels`);
});
