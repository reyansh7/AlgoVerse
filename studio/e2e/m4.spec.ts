/**
 * M4 end-to-end: recognised structures drawn from replayed state (real
 * program -> real hub -> built Studio). Screenshots: m4-<name>-<point>-<theme>.png.
 */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { EVIDENCE, openRun, root, stopHub } from "./helpers";

async function shoot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(450); // let element transitions settle (motion is CSS, state is already final)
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
  const eng = page.locator(".engine-wrap");
  if (await eng.count()) await expect(eng).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
}
async function findStep(page: Page, total: number, from: number, re: RegExp): Promise<number> {
  for (let k = from; k < total; k++) {
    await stepTo(page, k);
    if (re.test((await page.getByTestId("sentence").textContent()) ?? "")) return k;
  }
  throw new Error(`no step matching ${re}`);
}

interface W { name: string; script: string; title: RegExp; panels: string; middle: RegExp; check: (page: Page) => Promise<void> }
const WORKLOADS: W[] = [
  { name: "tour", script: "examples/m4/structures_tour.py", title: /Tour/, panels: "heap,linked_list,stack", middle: /^Swap positions/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-id^="n:"][data-kind="rect"]')).toHaveCount(8);
      await expect(page.locator('g.m-panel[data-kind="heap"]')).toHaveCount(1);
      await expect(page.locator('g.m-panel[data-kind="stack"]')).toHaveCount(1);
    } },
  { name: "table", script: "examples/m4/table_fill.py", title: /Common length/, panels: "matrix", middle: /^Fill/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-kind="rect"][data-id^="m:"]')).toHaveCount(7 * 7);
    } },
  { name: "tree", script: "examples/m4/tree_insert.py", title: /Build/, panels: "tree", middle: /^Link node/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-kind="circle"][data-id^="n:"]')).toHaveCount(9);
    } },
];

for (const wl of WORKLOADS) {
  test(`m4 ${wl.name}: structure scene from evidence, deterministic seek, provenance in inspector`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const run = await openRun(page, join(root, wl.script));
    try {
      await expect(page.getByTestId("title")).toHaveText(wl.title);
      expect(await run.exited).toBe(0);
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      const counter = page.getByTestId("counter");
      await expect(counter).toHaveText(/Step \d+ \/ \d+$/);
      const total = Number((await counter.textContent())!.match(/\/ (\d+)/)![1]);
      expect(total).toBeGreaterThan(4);
      await page.getByTestId("play").click();
      await page.keyboard.press("End");
      await expect(page.getByTestId("sentence")).toHaveText(/^Finished( · (\w+ returns .+|last call \w+ returned .+))?$/);
      await expect(page.locator(".engine-wrap")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
      const panels = (await page.locator(".engine-wrap").getAttribute("data-panels")) ?? "";
      for (const k of wl.panels.split(",")) expect(panels.split(",")).toContain(k);
      await wl.check(page);
      // provenance is never on the hero sentence or the operation box
      await expect(page.getByTestId("sentence")).not.toContainText(/inferred|observed|reconstructed|%/);
      await expect(page.getByTestId("operation")).not.toContainText(/inferred|observed|reconstructed|%/);
      // a recognised-op step: inspector shows op, inferred, basis, confidence, evidence seq and the rule
      const mid = await findStep(page, total, Math.floor(total / 3), wl.middle);
      await page.getByTestId("inspector-toggle").click();
      await page.getByTestId("tab-step").click();
      const rop = page.getByTestId("recognised-ops");
      await expect(rop).toContainText("inferred");
      await expect(rop).toContainText(/basis (observed|reconstructed)/);
      await expect(rop).toContainText(/seq \d+/);
      await expect(page.getByTestId("evidence")).toContainText("inferred");
      await expect(page.getByTestId("evidence")).not.toContainText(/Provenance\s*observed/);
      await page.getByTestId("inspector-toggle").click();
      // random seek equals linear playback (rendered stage DOM)
      const seekHtml = await page.getByTestId("stage").innerHTML();
      const seekSentence = await page.getByTestId("sentence").textContent();
      await stepTo(page, mid - 1);
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(mid));
      await page.waitForTimeout(800);
      await expect.poll(() => page.getByTestId("stage").innerHTML()).toBe(seekHtml);
      expect(await page.getByTestId("sentence").textContent()).toBe(seekSentence);
      // op-target highlights on the structure panels (not call-stack frames, which always have a role)
      const hl = await page.locator('g.m-panel:not([data-kind="callstack"]) [data-role]:not([data-role="idle"])').count();
      expect(hl).toBeLessThanOrEqual(4);
      for (const theme of ["dark", "light"] as const) {
        await setTheme(page, theme);
        for (const [label, idx] of [["start", 0], ["middle", mid], ["end", total - 1]] as const) {
          await stepTo(page, idx);
          await shoot(page, `m4-${wl.name}-${label}-${theme}`);
        }
      }
      expect(errors).toEqual([]);
    } finally {
      stopHub(run);
    }
  });
}
