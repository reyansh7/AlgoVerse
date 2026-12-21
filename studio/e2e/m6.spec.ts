/**
 * M6 production Studio: file open (IR v1 + legacy v0 JSON), reset on a second
 * file, keyboard / fullscreen / 360px layout, HTML export, diagnostics labels,
 * and visual evidence (light/dark × desktop/mobile). Axe runs if
 * @axe-core/playwright is installed; otherwise the labelled-control checks
 * still execute. Served from the production build, not Vite.
 */
import { test, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { EVIDENCE, serveStudio } from "./helpers";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "fixtures");
const M6 = process.env.M6_EVIDENCE ?? resolve(here, "..", "..", "docs", "architecture", "m6-evidence");
mkdirSync(M6, { recursive: true });
mkdirSync(EVIDENCE, { recursive: true });

const V0 = join(fixtures, "bubble.trace.json");
const IR = join(fixtures, "bubble40-limited.avtrace");

test.describe.configure({ mode: "serial" });

let url = "";
let close: () => Promise<void> = async () => undefined;

test.beforeAll(async () => {
  const dist = resolve(here, "..", "dist", "index.html");
  if (!existsSync(dist)) throw new Error("studio/dist is missing; build Studio before e2e");
  const srv = await serveStudio();
  url = srv.url;
  close = srv.close;
});

test.afterAll(async () => {
  await close();
});

async function openStudio(page: Page, theme: "dark" | "light" = "dark") {
  await page.goto(`${url}/?autoplay=0&theme=${theme}&motion=reduce`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("open")).toBeVisible();
}

async function openFile(page: Page, file: string) {
  await page.getByTestId("file").setInputFiles(file);
}

async function ready(page: Page, title: RegExp) {
  await expect(page.getByTestId("title")).toContainText(title, { timeout: 20_000 });
  await expect(page.getByTestId("stage")).toBeVisible();
}

test("opens a legacy v0.x JSON file as an array replay of reconstructed frames", async ({ page }) => {
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  await expect(page.getByTestId("legacy")).toContainText("v0.1");
  await expect(page.getByTestId("status")).toContainText("Local file");
  await expect(page.getByTestId("sentence")).toBeVisible();
  await expect(page.locator("[data-bar-id]")).toHaveCount(4);
  await page.getByTestId("inspector-toggle").click();
  await page.getByTestId("tab-diag").click();
  await expect(page.getByTestId("diagnostics")).toContainText("Legacy v0.x");
  await expect(page.getByTestId("diagnostics").locator('[data-kind="note"]')).toBeVisible();
  await expect(page.getByTestId("diagnostics").locator('[data-kind="confirmed"]')).toHaveCount(0);
  await page.screenshot({ path: join(M6, "v0-bubble-dark-desktop.png") });
});

test("opening a second file resets the worker instead of appending", async ({ page }) => {
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  await openFile(page, IR);
  await ready(page, /Bubble sort|Insert|Sort/);
  await expect(page.getByTestId("legacy")).toHaveCount(0);
  await expect(page.locator("[data-bar-id]")).not.toHaveCount(4);
});

test("opens an IR v1 .avtrace from the Open button", async ({ page }) => {
  await openStudio(page);
  await openFile(page, IR);
  await ready(page, /.+/);
  await expect(page.getByTestId("stage")).toBeVisible();
  await page.screenshot({ path: join(M6, "ir1-open-dark-desktop.png") });
});

test("keyboard: help focus trap, fullscreen class, theme, Escape", async ({ page }) => {
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("help-close")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("help-close")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("f");
  await expect(page.locator(".app")).toHaveClass(/focus-mode/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app")).not.toHaveClass(/focus-mode/);
  await page.keyboard.press("t");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("360px viewport does not overflow horizontally", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  await expect(page.locator("[data-bar-id]").first()).toBeVisible();
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return { scroll: root.scrollWidth, client: root.clientWidth, body: document.body.scrollWidth };
  });
  expect(overflow.scroll, `scrollWidth ${overflow.scroll} > clientWidth ${overflow.client}`).toBeLessThanOrEqual(overflow.client + 1);
  await page.screenshot({ path: join(M6, "v0-bubble-dark-360.png") });
});

test("HTML export is a standalone file that boots the same trace", async ({ page }) => {
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export").click()]);
  const dest = join(M6, "export-bubble.html");
  await download.saveAs(dest);
  const html = readFileSync(dest, "utf8");
  expect(html).toContain("window.__AV_TRACE__");
  expect(html).toContain("%%AV_WORKER_URL%%");
  expect(html.length).toBeGreaterThan(50_000);
  // serve the exported file as a static page and confirm it boots
  const tmp = join(tmpdir(), "av-m6-export-serve");
  mkdirSync(tmp, { recursive: true });
  writeFileSync(join(tmp, "index.html"), html);
  const srv = await serveStudio(tmp);
  try {
    await page.goto(`${srv.url}/?autoplay=0`, { waitUntil: "domcontentloaded" });
    await ready(page, /Bubble sort/);
    await expect(page.getByTestId("legacy")).toContainText("v0.1");
    await page.screenshot({ path: join(M6, "export-replay.png") });
  } finally {
    await srv.close();
  }
});

test("visual evidence: light/dark × desktop/mobile", async ({ page }) => {
  const shots: { name: string; theme: "dark" | "light"; w: number; h: number }[] = [
    { name: "bubble-dark-desktop", theme: "dark", w: 1440, h: 900 },
    { name: "bubble-light-desktop", theme: "light", w: 1440, h: 900 },
    { name: "bubble-dark-mobile", theme: "dark", w: 390, h: 844 },
    { name: "bubble-light-mobile", theme: "light", w: 390, h: 844 },
  ];
  for (const s of shots) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await openStudio(page, s.theme);
    await openFile(page, V0);
    await ready(page, /Bubble sort/);
    await page.keyboard.press("End");
    await expect(page.getByTestId("sentence")).toBeVisible();
    // Too small a change for the pixel tolerance: the phone drops the repeated card and keeps the controls on screen.
    if (s.w < 520) {
      await expect(page.getByTestId("operation")).toBeHidden();
      await expect(page.getByTestId("play")).toBeInViewport({ ratio: 1 });
    }
    await page.mouse.move(2, 2);
    const file = join(M6, `${s.name}.png`);
    await page.screenshot({ path: file, animations: "disabled" });
    // Best-effort pixel baseline: generated on first run, compared afterwards.
    const snapDir = join(here, "m6.spec.ts-snapshots");
    mkdirSync(snapDir, { recursive: true });
    await expect.soft(page).toHaveScreenshot(`${s.name}.png`, {
      maxDiffPixelRatio: 0.03,
      animations: "disabled",
    });
  }
});

test("axe: no serious or critical violations when a trace is loaded", async ({ page }) => {
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  await expect(page.getByTestId("open")).toHaveAttribute("aria-label", /open/i);
  await expect(page.getByTestId("export")).toHaveAttribute("aria-label", /export/i);
  await expect(page.getByTestId("fullscreen")).toHaveAttribute("aria-label", /fullscreen/i);
  await expect(page.getByTestId("theme")).toHaveAttribute("aria-label", /theme/i);
  await expect(page.getByTestId("help")).toHaveAttribute("aria-label", /shortcut/i);
  await expect(page.getByTestId("scrubber")).toHaveAttribute("aria-label", /timeline/i);
  let axeMod: { AxeBuilder?: new (p: { page: Page }) => { analyze: () => Promise<{ violations: { impact?: string; id: string; help: string }[] }> } } | null = null;
  try {
    const req = createRequire(import.meta.url);
    axeMod = await import(req.resolve("@axe-core/playwright"));
  } catch {
    axeMod = null;
    test.info().annotations.push({ type: "note", description: "@axe-core/playwright is not installed; labelled-control checks ran, full axe did not." });
  }
  if (axeMod?.AxeBuilder) {
    const results = await new axeMod.AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious, serious.map((v) => `${v.id}: ${v.help}`).join("\n")).toEqual([]);
    writeFileSync(join(M6, "axe.json"), JSON.stringify(results.violations, null, 2));
  }
});

test("the playback controls stay inside their panel on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStudio(page);
  await openFile(page, V0);
  await ready(page, /Bubble sort/);
  const panel = (await page.locator(".stage-panel").boundingBox())!;
  for (const part of [".ctl-left", ".ctl-mid", ".ctl-right"]) {
    const box = (await page.locator(part).boundingBox())!;
    expect(box.x, part).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width, part).toBeLessThanOrEqual(panel.x + panel.width);
  }
});
