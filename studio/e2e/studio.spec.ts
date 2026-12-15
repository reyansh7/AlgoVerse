/**
 * M2 end-to-end per workload: real Python program -> real hub -> built Studio
 * served by the hub (no Vite/Node server at runtime).
 */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { EVIDENCE, openRun, root, stopHub } from "./helpers";

async function shoot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(EVIDENCE, `${name}.png`) });
}

async function setTheme(page: Page, theme: "dark" | "light") {
  const cur = await page.evaluate(() => document.documentElement.dataset.theme);
  if (cur !== theme) await page.getByTestId("theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function stepTo(page: Page, idx: number) {
  await page.getByTestId("scrubber").fill(String(idx));
  await expect(page.getByTestId("stage")).toHaveAttribute("data-step", String(idx));
  await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(idx));
  // Engine scenes fetch async; comparing stage HTML before data-ready races an empty wrap.
  const wrap = page.locator(".engine-wrap");
  if (await wrap.count()) await expect(wrap).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
}

interface Workload { name: string; script: string; title: RegExp; done: RegExp; exit: number; check: (page: Page) => Promise<void> }
const WORKLOADS: Workload[] = [
  { name: "bubble", script: "examples/m2/bubble_sort.py", title: /Bubble sort/, done: /^(Done|Finished)/, exit: 0,
    check: async (page) => {
      // Engine structures scene: cells/bars use data-id / data-role (not M2 data-bar-id).
      await expect(page.locator('.engine-stage [data-kind="rect"], .engine-stage [data-kind="bar"]')).toHaveCount(20);
      await expect(page.locator('.engine-stage [data-role="settled"]')).toHaveCount(20);
    } },
  { name: "bfs", script: "examples/m2/bfs_grid.py", title: /Shortest path/, done: /^(Done|Finished)/, exit: 0,
    check: async (page) => {
      // Same UX as M2: 24 graph nodes; shortest path of 10 nodes painted path-role (Engine selectors).
      await expect(page.locator('.engine-stage [data-kind="circle"]')).toHaveCount(24);
      await expect(page.locator('.engine-stage [data-kind="circle"][data-role="path"]')).toHaveCount(10);
      await expect(page.locator('.engine-stage [data-kind="edge"][data-role="link"]')).toHaveCount(9);
    } },
  { name: "failure", script: "examples/m2/failing_index.py", title: /Pairwise gaps/, done: /IndexError: list index out of range · line 15/, exit: 1,
    check: async (page) => {
      await expect(page.getByTestId("stage")).toHaveAttribute("data-tone", "error");
      await expect(page.locator(".code-line.on.err")).toHaveAttribute("data-line", "15");
      // the four gaps computed before the failure are drawn, after the five input values, each with its index
      await expect(page.locator('svg[data-renderer="svg"]').first()).toContainText(/3\s*0\s*8\s*1\s*9\s*2\s*15\s*3\s*22\s*4\s*5\s*0\s*1\s*1\s*6\s*2\s*7\s*3/);
      await expect(page.getByTestId("title")).toContainText("raised an exception");
      // the invalid access is marked: values[i + 1] -> ghost slot 5 beyond the 5 recorded items
      await expect(page.getByTestId("fault")).toContainText("values[i + 1]");
      await expect(page.getByTestId("fault")).toContainText("index 5");
      await expect(page.getByTestId("fault-ghost")).toContainText("5");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-prov", "observed");
    } },
  { name: "generic", script: "examples/m2/run_length.py", title: /Squeeze/, done: /^Return runs \(list of 7\) and longest \(dict of 5\)$/, exit: 0,
    check: async (page) => {
      // after the return the final objects stay on stage (flagged), not a blank panel
      await expect(page.getByTestId("generic-stage")).toContainText("final state");
      await expect(page.locator('[data-obj="runs"] .gx-tile')).toHaveCount(7);
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId("generic-stage")).toBeVisible();
      await expect(page.locator('[data-obj="runs"] .gx-tile')).toHaveCount(7);
      await expect(page.locator('[data-obj="runs"] .gx-tile.seg').first()).toContainText('"a"');
      await expect(page.locator('[data-obj="longest"] .gx-kv')).toHaveCount(5);
      await page.keyboard.press("ArrowRight");
    } },
  { name: "objects", script: "examples/m3/lru_cache.py", title: /Serve/, done: /^Return cache \(LRUCache object\)$/, exit: 0,
    check: async (page) => {
      // a plain class: attributes reconstructed from the instance dict, containers held in attributes
      const card = page.locator('[data-obj="cache"]');
      await expect(card).toContainText("LRUCache object");
      await expect(card.locator(".gx-kv")).toHaveCount(5);
      await expect(card.locator(".gx-kv", { hasText: ".hits" })).toContainText("1");
      await expect(card.locator(".gx-kv", { hasText: ".misses" })).toContainText("7");
      // containers held in attributes use the same tile / key-row visuals, not text dumps
      const order = card.locator('.gx-kv', { hasText: ".order" }).locator('[data-nested="list"] .gx-tile');
      await expect(order).toHaveText(['"b"', '"e"', '"a"']);
      const store = card.locator('.gx-kv', { hasText: ".store" }).locator('[data-nested="dict"] .gx-nkv');
      await expect(store).toHaveCount(3);
      await expect(store.first()).toContainText('"b"');
      await expect(card).not.toContainText('["b", "e", "a"]');
      await expect(page.locator(".op-value")).toHaveText("Return");
    } },
];

for (const wl of WORKLOADS) {
  test(`${wl.name}: real pipeline renders, seeks and finishes`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const run = await openRun(page, join(root, wl.script));
    try {
      // the token is moved out of the address bar immediately
      await expect.poll(() => page.url()).not.toContain("token=");
      await expect(page.getByTestId("title")).toHaveText(wl.title);
      expect(await run.exited).toBe(wl.exit);
      if (wl.exit !== 0) {
        const err = run.out.join("");
        expect(err).toContain("Traceback (most recent call last):");
        expect(err).toContain("algoverse: ERROR IndexError: list index out of range");
        expect(err).toMatch(/algoverse: +heuristic .*index i \+ 1 == 5, but len\(values\) == 5/);
      }
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      const counter = page.getByTestId("counter");
      await expect(counter).toHaveText(/Step \d+ \/ \d+$/);
      const total = Number((await counter.textContent())!.match(/\/ (\d+)/)![1]);
      expect(total).toBeGreaterThan(4);
      await page.getByTestId("play").click(); // pause autoplay
      await page.keyboard.press("End");
      await expect(page.getByTestId("sentence")).toHaveText(wl.done);
      await wl.check(page);
      if (wl.exit !== 0) {
        // the program is gone; the Studio (hub) is still up: reload and inspect the whole history again
        await page.reload();
        await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
        await page.getByTestId("play").click();
        await page.keyboard.press("End");
        await expect(page.getByTestId("sentence")).toHaveText(wl.done);
        await page.getByTestId("inspector-toggle").click();
        await expect(page.locator(".vars th", { hasText: "gaps" })).toBeVisible();
        await expect(page.locator(".vars td").first()).toBeVisible();
        await expect(page.locator(".vars tr", { hasText: "gaps" })).toContainText("[5, 1, 6, 7]");
        await setTheme(page, "dark");
        await shoot(page, "failure-inspector-dark");
        await page.getByTestId("inspector-toggle").click();
      }
      // provenance lives in the inspector, never as a pill on the hero sentence
      await expect(page.getByTestId("sentence")).not.toContainText(/inferred|observed|reconstructed|%/);
      await page.getByTestId("inspector-toggle").click();
      await page.getByTestId("tab-step").click();
      await expect(page.getByTestId("evidence")).toContainText(wl.exit !== 0 ? "observed" : /observed|reconstructed|inferred/);
      await page.getByTestId("tab-vars").click();
      await page.getByTestId("inspector-toggle").click();
      // keyboard: Home / ArrowRight / ArrowLeft
      await page.keyboard.press("Home");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-step", "0");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-step", "1");
      const ln = await page.getByTestId("stage").getAttribute("data-line");
      if (ln) await expect(page.locator(".code-line.on")).toHaveAttribute("data-line", ln);
      else await expect(page.locator(".code-line.on")).toHaveCount(0);
      // every source line is fully readable: wrapped, never clipped horizontally
      const clipped = await page.locator(".code").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(clipped).toBe(false);
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-step", "0");
      // random seek equals linear playback (rendered DOM of the stage)
      const mid = Math.floor(total / 2);
      await stepTo(page, mid);
      const seekHtml = await page.getByTestId("stage").innerHTML();
      const seekSentence = await page.getByTestId("sentence").textContent();
      await stepTo(page, mid - 1);
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(mid));
      await page.waitForTimeout(1500);
      await expect.poll(() => page.getByTestId("stage").innerHTML()).toBe(seekHtml);
      expect(await page.getByTestId("sentence").textContent()).toBe(seekSentence);
      // inspector shows variables
      await page.getByTestId("inspector-toggle").click();
      await expect(page.locator(".vars th").first()).toBeVisible();
      await page.getByTestId("inspector-toggle").click();
      // evidence screenshots
      const points: [string, number][] = [["start", wl.name === "generic" ? 2 : 0], ["middle", mid], ["end", total - 1]];
      if (wl.name === "bubble") {
        // a swap step for the middle shot, as in the design
        for (let k = mid; k < total; k++) {
          await stepTo(page, k);
          if (/^Swap/.test((await page.getByTestId("sentence").textContent()) ?? "")) {
            points[1] = ["middle", k];
            break;
          }
        }
      }
      for (const theme of ["dark", "light"] as const) {
        await setTheme(page, theme);
        for (const [label, idx] of points) {
          await stepTo(page, idx);
          await shoot(page, `${wl.name}-${label}-${theme}`);
        }
      }
      expect(errors).toEqual([]);
    } finally {
      stopHub(run);
    }
  });
}

