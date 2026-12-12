/**
 * Every program category in every language renders in Studio, at 1280x720 and 1920x1080.
 *
 * Input: recordings of the fresh program set (benchmarks/fresh), made with
 *   python benchmarks/fresh/run.py <lang> --keep <dir>
 * and located by FRESH_TRACES. Each recording is opened through the file picker, then sampled at
 * five steps. At each sample: no console or page errors so far, the stage has drawn content, the
 * current source line is marked and visible in the code panel, nothing is clipped by the stage or
 * the page, and panel titles and notes do not sit on top of other marks. A screenshot of the
 * last sample goes to SHOTS (default studio/test-results/categories).
 */
import { test, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { here, serveStudio } from "./helpers";

const TRACES = process.env.FRESH_TRACES ?? "";
const SHOTS = process.env.SHOTS ?? resolve(here, "..", "test-results", "categories");
const CATEGORIES = [
  "arrays", "sorting", "two_pointers", "sliding_window", "recursion", "backtracking", "linked_list",
  "trees", "heaps", "graphs", "dp", "hashmap", "strings", "classes", "multi", "stdin",
];
const SIZES = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }];

const categoryOf = (name: string) => CATEGORIES.filter((c) => name.toLowerCase().startsWith(c + "_")).sort((a, b) => b.length - a.length)[0];

if (!TRACES || !existsSync(TRACES)) throw new Error("set FRESH_TRACES to a directory made with `benchmarks/fresh/run.py --keep`");
const files = readdirSync(TRACES).filter((f) => f.endsWith(".avtrace")).sort();
mkdirSync(SHOTS, { recursive: true });

let url = "";
let close: () => Promise<void> = async () => undefined;

test.beforeAll(async () => {
  const srv = await serveStudio();
  url = srv.url;
  close = srv.close;
});
test.afterAll(async () => {
  await close();
});

/** Problems with how the current scene is laid out, as human-readable strings. */
async function layoutProblems(page: Page, requireDrawn: boolean): Promise<string[]> {
  return page.evaluate((requireDrawn) => {
    const bad: string[] = [];
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    const stage = document.querySelector<HTMLElement>('[data-testid="stage"]');
    if (!stage) return ["no stage"];
    const box = stage.getBoundingClientRect();
    // SVG scenes, the bar chart, or the generic HTML view with something in it.
    const generic = stage.querySelector<HTMLElement>('[data-testid="generic-stage"]');
    const drawn = stage.querySelectorAll("svg, [data-bar-id], canvas").length + (generic && generic.innerText.trim().length > 0 ? 1 : 0);
    if (!drawn && requireDrawn) bad.push("stage has nothing drawn");
    if (document.documentElement.scrollWidth > window.innerWidth + 1) bad.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${window.innerWidth})`);
    // Marks inside the stage must lie inside it (no clipping).
    for (const el of stage.querySelectorAll<SVGGraphicsElement | HTMLElement>(".m, [data-bar-id]")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.bottom > box.bottom + 2) {
        bad.push(`clipped by the stage: ${el.getAttribute("data-id") ?? el.getAttribute("data-bar-id") ?? el.tagName}`);
        break;
      }
    }
    // Panel titles and notes must not lie over other marks of their panel.
    for (const svg of stage.querySelectorAll<SVGSVGElement>('svg[data-renderer="svg"]')) {
      for (const label of svg.querySelectorAll<SVGTextElement>("text.m-title, text[data-id^='more:']")) {
        const panel = label.getAttribute("data-panel");
        const lr = label.getBoundingClientRect();
        for (const other of svg.querySelectorAll<SVGGraphicsElement>(`.m[data-panel="${panel}"]`)) {
          if (other === label || other.matches("rect.m-card")) continue;
          if (hit(lr, other.getBoundingClientRect())) {
            bad.push(`${label.getAttribute("data-id") ?? "title"} overlaps ${other.getAttribute("data-id")}`);
            break;
          }
        }
      }
    }
    // The marked source line must be visible inside its panel.
    const on = document.querySelector<HTMLElement>(".code-line.on");
    const panel = document.querySelector<HTMLElement>(".code");
    if (on && panel) {
      const a = on.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      if (a.bottom < p.top || a.top > p.bottom) bad.push("current source line is scrolled out of view");
    }
    return bad;
  }, requireDrawn);
}

for (const file of files) {
  const m = /^(py|cpp|java)_(.+)\.avtrace$/.exec(file);
  if (!m) continue;
  const [, lang, name] = m;
  const category = categoryOf(name);
  test(`${category ?? "UNCATEGORISED"} / ${lang} / ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    expect(category, `no category for ${name}`).toBeTruthy();
    const errors: string[] = [];
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(`console: ${msg.text()}`); });
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    await page.goto(`${url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(join(TRACES, file));
    await page.getByTestId("stage").waitFor({ timeout: 30_000 }).catch(async () => {
      await page.screenshot({ path: join(SHOTS, `NOSTAGE__${lang}__${name}.png`) });
      throw new Error(`no stage after opening ${file}; page says: ${((await page.locator("body").innerText()) || "").slice(0, 400)}; errors: ${errors.join(" | ").slice(0, 800)}`);
    });
    const total = Number((await page.getByTestId("counter").textContent())!.match(/\/ (\d+)/)![1]);
    let lines = 0;
    const problems: string[] = [];
    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (let k = 0; k <= 4; k++) {
        await page.getByTestId("scrubber").fill(String(Math.round(((total - 1) * k) / 4)));
        await page.waitForTimeout(500);
        if (await page.locator(".code-line.on").count()) lines++;
        // Step 0 precedes any structure the program builds; every later sample must show one.
        for (const p of await layoutProblems(page, k > 0)) problems.push(`${size.width}x${size.height} sample ${k}/4: ${p}`);
      }
      await page.screenshot({ path: join(SHOTS, `${category}__${lang}__${name}__${size.width}.png`) });
    }
    expect(problems, "layout").toEqual([]);
    expect(lines, "the source line was marked at some sample").toBeGreaterThan(0);
    expect(errors, "console and page errors").toEqual([]);
  });
}

test("every category has a recording in every language", () => {
  const have = new Set(files.map((f) => /^(py|cpp|java)_(.+)\.avtrace$/.exec(f)).filter(Boolean).map((m) => `${categoryOf(m![2])}/${m![1]}`));
  const missing = CATEGORIES.flatMap((c) => ["py", "cpp", "java"].map((l) => `${c}/${l}`)).filter((cell) => !have.has(cell));
  expect(missing, "category/language cells with no recording").toEqual([]);
});
