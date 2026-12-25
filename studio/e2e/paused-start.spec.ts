/** Opening a recording must not start it: the first step stays up until the reader plays. */
import { test, expect } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { record, root, serveStudio } from "./helpers";

test("a recording opens paused on its first step; ?autoplay=1 opts in", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "av-paused-"));
  const file = record(join(root, "examples/m2/bubble_sort.py"), join(dir, "bubble.avtrace"));
  const srv = await serveStudio();
  try {
    await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(file);
    // Long enough to open in Overview, on its first card and its first step.
    await expect(page.getByTestId("counter")).toHaveText(/Part 1 \/ \d+$/, { timeout: 30_000 });
    await expect(page.getByTestId("stage")).toHaveAttribute("data-step", "0");
    await expect(page.getByTestId("play")).toHaveAttribute("aria-label", "Play");
    await page.waitForTimeout(2_500);
    await expect(page.getByTestId("counter")).toHaveText(/Part 1 \/ \d+$/);
    await expect(page.getByTestId("stage")).toHaveAttribute("data-step", "0");

    await page.goto(`${srv.url}/?autoplay=1`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(file);
    await expect(page.getByTestId("play")).toHaveAttribute("aria-label", "Pause", { timeout: 30_000 });
  } finally {
    await srv.close();
  }
});
