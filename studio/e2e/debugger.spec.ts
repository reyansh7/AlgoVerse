/** Breakpoints: click a line number, `c` runs to the next hit, Shift+C runs back to the previous one. */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { openRun, root, stopHub } from "./helpers";

const step = async (page: Page) => Number(await page.getByTestId("stage").getAttribute("data-step"));
const onLine = async (page: Page) => Number(await page.locator(".code-line.on").first().getAttribute("data-line"));

test("breakpoints: continue and run back stop only on the marked line", async ({ page }) => {
  const run = await openRun(page, join(root, "examples/m2/bubble_sort.py"));
  try {
    await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
    await page.getByTestId("play").click(); // pause autoplay
    await page.keyboard.press("Home");
    // Walk to a step deep in the loops and take its line as the breakpoint.
    for (let i = 1; i <= 12; i++) {
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(i));
    }
    const bpLine = await onLine(page);
    await page.keyboard.press("Home");
    await expect.poll(() => step(page)).toBe(0);

    const gutter = page.locator(`.code-line[data-line="${bpLine}"] .ln`);
    await gutter.click();
    await expect(page.locator(`.code-line[data-line="${bpLine}"]`)).toHaveClass(/\bbp\b/);

    await page.keyboard.press("c");
    await expect.poll(() => onLine(page)).toBe(bpLine);
    const first = await step(page);
    expect(first).toBeGreaterThan(0);

    await page.keyboard.press("c");
    await expect.poll(() => step(page)).toBeGreaterThan(first);
    expect(await onLine(page)).toBe(bpLine);
    const second = await step(page);

    await page.keyboard.press("Shift+C");
    await expect.poll(() => step(page)).toBe(first);
    expect(await onLine(page)).toBe(bpLine);
    expect(second).toBeGreaterThan(first);

    // Clearing the breakpoint makes `c` do nothing.
    await gutter.click();
    await expect(page.locator(`.code-line[data-line="${bpLine}"]`)).not.toHaveClass(/\bbp\b/);
    await page.keyboard.press("c");
    await page.waitForTimeout(400);
    expect(await step(page)).toBe(first);
  } finally {
    stopHub(run);
  }
});
