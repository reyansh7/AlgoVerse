/**
 * M9 first-meaningful-animation latency on heavier workloads. t0 = spawn of the real `@trace` program;
 * "first step" = Studio stage reports a step; "meaningful" = the stage actually draws marks
 * (bars / nodes / tiles / sparklines), not an empty frame. The program is still running at that point
 * for the heavy workloads (progressive streaming); `run_total_ms` is when the program finished.
 */
import { test, expect } from "@playwright/test";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EVIDENCE, root, start, stopHub, waitFor } from "./helpers";

const ALL = ["examples/m2/bubble_sort.py", "examples/m9/latency/sort_heavy.py", "examples/m9/latency/recursion_heavy.py", "examples/m9/latency/scalar_heavy.py"];
const WORK = process.env.LAT_WORK ? process.env.LAT_WORK.split(",") : ALL;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test("latency: spawn -> first step -> first drawn marks, heavy workloads", async ({ page }) => {
  test.setTimeout(600_000);
  const out: Record<string, unknown> = {};
  for (const w of WORK) {
    const rows: { url_ms: number; step_ms: number; marks_ms: number; run_total_ms: number | null; still_running_at_marks: boolean }[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const run = start(join(root, w));
      let done: number | null = null;
      void run.exited.then(() => { done = performance.now() - t0; });
      try {
        const url = await waitFor(() => existsSync(run.urlFile) && readFileSync(run.urlFile, "utf8"), 60_000);
        const tUrl = performance.now() - t0;
        await page.goto(url, { waitUntil: "commit" });
        await expect(page.getByTestId("stage")).toHaveAttribute("data-step", /\d+/, { timeout: 60_000 });
        const tStep = performance.now() - t0;
        await expect.poll(async () => page.evaluate(() => { const m = Number(document.querySelector('[data-marks]')?.getAttribute('data-marks') ?? 0); const g = document.querySelectorAll('[data-testid="generic-stage"] :is(.gx-tile, .sr-card, .gx-var)').length; const r = document.querySelectorAll('[data-testid="stage"] svg rect').length; return m >= 2 || g >= 1 || r > 2; }), { timeout: 60_000 }).toBe(true);
        const tMarks = performance.now() - t0;
        rows.push({ url_ms: +tUrl.toFixed(0), step_ms: +tStep.toFixed(0), marks_ms: +tMarks.toFixed(0), run_total_ms: done === null ? null : +(done as number).toFixed(0), still_running_at_marks: run.proc.exitCode === null });
        await run.exited;
      } finally {
        stopHub(run);
        await page.goto("about:blank");
      }
    }
    out[w] = { runs: rows, median_marks_ms: median(rows.map((r) => r.marks_ms)), median_url_ms: median(rows.map((r) => r.url_ms)) };
  }
  writeFileSync(join(EVIDENCE, "latency-heavy.json"), JSON.stringify(out, null, 2));
});

