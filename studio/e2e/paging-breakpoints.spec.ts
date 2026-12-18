/** A run to a breakpoint that is not on the page of steps in memory plans the pages beyond it, and returns when nothing is found. */
import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { start, stopHub, waitFor } from "./helpers";

const counter = async (page: Page) => (await page.getByTestId("counter").innerText()).replace(/\s+/g, " ");
const bp = (page: Page, line: number) => page.locator(`.code-line[data-line="${line}"] .ln`);
const onLine = async (page: Page) => Number(await page.locator(".code-line.on").first().getAttribute("data-line"));

// 30,000 turns of a loop: about 60,000 steps, three pages. Line 5 runs once at the start, line 8 once at the end.
const SRC = [
  "from algoverse import trace",
  "",
  "@trace",
  "def run(n):",
  "    a = [0] * 10",
  "    for k in range(n):",
  "        a[k % 10] += 1",
  "    done = sum(a)",
  "    return done",
  "",
  "run(30000)",
  "",
].join("\n");

test("run to a breakpoint across pages, both ways, and back to the start when there is none", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "av-pages-"));
  const script = join(dir, "pages.py");
  writeFileSync(script, SRC);
  // Recording 60,000 steps takes longer than the helper waits for a small program.
  const run = start(script);
  try {
    const url = await waitFor(() => existsSync(run.urlFile) && readFileSync(run.urlFile, "utf8"), 120_000);
    await page.goto(String(url), { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 60_000 });
    await expect(page.getByTestId("counter")).toHaveText(/Step 1 \/ [\d,]+\+$/, { timeout: 60_000 }); // a page, not the whole
    await page.keyboard.press("Home");

    // Forward: line 8 is on the last page.
    await bp(page, 8).click();
    await page.keyboard.press("c");
    await expect.poll(() => counter(page), { timeout: 90_000 }).toMatch(/Step 6\d,\d{3} \/ 6\d,\d{3}$/);
    expect(await onLine(page)).toBe(8);

    // Backward: line 5 ran once, on the first page.
    await bp(page, 8).click();
    await bp(page, 5).click();
    await page.keyboard.press("Shift+C");
    await expect.poll(() => counter(page), { timeout: 90_000 }).toMatch(/^Step \d{1,2} \//);
    expect(await onLine(page)).toBe(5);

    // Nothing ahead: line 5 is behind us. The search returns to where it began.
    await page.keyboard.press("End");
    await expect.poll(() => counter(page), { timeout: 90_000 }).toMatch(/Step 6\d,\d{3} \/ 6\d,\d{3}$/);
    await page.keyboard.press("Home");
    await expect.poll(() => counter(page), { timeout: 90_000 }).toMatch(/^Step 1 \//);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    // Studio animates towards the step the keys asked for; the counter follows it. Sample once it has arrived.
    await expect.poll(() => counter(page), { timeout: 30_000 }).toMatch(/^Step 4 \//);
    const before = await counter(page);
    await page.keyboard.press("c"); // forward from step 4 with a breakpoint only on line 5, already passed
    await page.waitForTimeout(25_000);
    expect(await counter(page)).toBe(before);
  } finally {
    stopHub(run);
  }
});
