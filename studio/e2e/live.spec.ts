/** Live playback: the Studio follows a program that has not returned yet (recorded). */
import { test, expect } from "@playwright/test";
import { join } from "node:path";
import { EVIDENCE, here, openRun, stopHub } from "./helpers";

test.use({ video: { mode: "on", size: { width: 1440, height: 900 } } });

test("live: steps appear while the program is still running", async ({ page }) => {
    const run = await openRun(page, join(here, "live_bubble.py"));
    try {
      // Following a live run is something the reader asks for; the Studio opens paused.
      // Copy the address only once the one-time code has been redeemed and removed.
      await expect(page).not.toHaveURL(/code=/);
      const url = new URL(page.url());
      url.searchParams.set("autoplay", "1");
      await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("counter")).toHaveText(/Step \d+ \/ \d+\+$/, { timeout: 15_000 });
      await expect(page.getByTestId("status")).toHaveText("Live");
      expect(run.proc.exitCode).toBeNull(); // program has not returned yet
      const c = await page.getByTestId("stage").getAttribute("data-step");
      expect(Number(c)).toBeGreaterThanOrEqual(0);
      await expect.poll(async () => Number(await page.getByTestId("stage").getAttribute("data-step")), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
      expect(run.proc.exitCode).toBeNull();
      await page.screenshot({ path: join(EVIDENCE, "live-while-running.png") });
      expect(await run.exited).toBe(0);
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      await page.waitForTimeout(4000);
    } finally {
      const video = page.video();
      await page.close();
      if (video) await video.saveAs(join(EVIDENCE, "live-playback.webm"));
      stopHub(run);
    }
  });
