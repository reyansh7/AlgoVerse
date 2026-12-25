import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SvgMarks } from "./marksRender";

const frame = (w: number) => ({
  width: 1280, height: 720, step: 0, t: 1,
  panels: [{ id: "p", kind: "set", title: "Set", x: 0, y: 0, w, h: 86 }], marks: [{ id: "c", kind: "rect", panel: "p", x: 0, y: 20, w: w - 40, h: 50, role: "idle" }],
});
const draw = (tight: boolean) => renderToStaticMarkup(createElement(SvgMarks, { frame: frame(168) as never, label: "Set", panelId: "p", tight }));

test("a panel stacked on a narrow stage is not drawn larger than it was laid out", () => {
  const svg = draw(true);
  const width = Number(/viewBox="\S+ \S+ (\S+) \S+"/.exec(svg)![1]);
  assert.match(svg, new RegExp(`max-width:${Math.ceil(width)}px`), svg.slice(0, 200));
});

test("a panel that has the stage to itself is not capped", () => {
  assert.doesNotMatch(draw(false), /max-width/);
});
