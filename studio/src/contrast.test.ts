/** Text on every filled mark of the stage meets WCAG AA (4.5:1) in both themes, from the colours in styles.css. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
type Rgb = number[];

const declarations = (selector: string): Record<string, string> => {
  const found: Record<string, string> = {};
  for (const [, body] of css.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$]/g, "\\$&")} \\{([^}]*)\\}`, "g"))) {
    for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) found[name] = value.trim();
  }
  return found;
};

const mix = (a: Rgb, b: Rgb, part: number): Rgb => a.map((x, i) => part * x + (1 - part) * b[i]);
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

for (const theme of ["dark", "light"]) {
  test(`stage text is readable in the ${theme} theme`, () => {
    const vars: Record<string, string> = {
      ...declarations(`:root[data-theme="${theme}"]`),
      ...declarations(".engine-stage"),
      ...(theme === "light" ? declarations(':root[data-theme="light"] .engine-stage') : {}),
    };
    const colour = (value: string, under?: Rgb): Rgb => {
      const named = /^var\(--([\w-]+)\)$/.exec(value);
      if (named) return colour(vars[named[1]], under);
      const hex = /^#([0-9a-f]{6})$/i.exec(value);
      if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
      const rgba = /^rgba\(([^)]+)\)$/.exec(value);
      assert.ok(rgba && under, `a colour this test can read: ${value}`);
      const [r, g, b, a] = rgba[1].split(",").map(Number);
      return mix([r, g, b], under, a);
    };
    const of = (name: string, under?: Rgb) => colour(`var(--${name})`, under);
    const panel = of("panel");
    const card = mix(of("panel-2"), panel, 0.78);
    const pairs: Record<string, [Rgb, Rgb]> = {
      idle: [of("text"), of("node-idle")],
      active: [of("on-active"), of("active")],
      compare: [of("text"), of("hl", card)],
      match: [of("text"), mix(of("active"), panel, 0.28)],
      differ: [of("err"), of("err-bg", card)],
      visited: [of("text"), of("node-visited")],
      settled: [of("settled-text"), of("settled")],
      frontier: [of("on-frontier"), of("node-frontier")],
      path: [of("on-active"), of("node-path")],
      "secondary text in a cell": [of("muted"), of("node-idle")],
      "lane title": [of("muted"), card],
      "written bar's label": [of("active-text"), card],
    };
    const faint = Object.entries(pairs).filter(([, [a, b]]) => ratio(a, b) < 4.5).map(([name, [a, b]]) => `${name} ${ratio(a, b).toFixed(2)}`);
    assert.deepEqual(faint, []);
  });
}
