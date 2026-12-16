/**
 * M9 first-meaningful-animation latency on heavier workloads. t0 = spawn of the real `@trace` program;
 * "first step" = Studio stage reports a step; "meaningful" = the stage draws evidence-backed values
 * or operations from the trace (engine marks / real generic vars / structure bars) — not a placeholder chip.
 * The program is still running at that point for the heavy workloads (progressive streaming);
 * `run_total_ms` is when the program finished.
 */
import { test, expect } from "@playwright/test";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EVIDENCE, root, start, stopHub, waitFor } from "./helpers";

const ALL = ["examples/m2/bubble_sort.py", "examples/m9/latency/sort_heavy.py", "examples/m9/latency/recursion_heavy.py", "examples/m9/latency/scalar_heavy.py"];
const WORK = process.env.LAT_WORK ? process.env.LAT_WORK.split(",") : ALL;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Evidence-backed visualization: real marks/values/ops — never data-placeholder or data-meaningful=0. */
async function hasMeaningfulViz(page: { evaluate: (fn: () => boolean) => Promise<boolean> }): Promise<boolean> {
  return page.evaluate(() => {
    const marks = Number(document.querySelector("[data-marks]")?.getAttribute("data-marks") ?? 0);
    if (marks >= 2) return true;
    const meaningfulGeneric = document.querySelector('[data-testid="generic-stage"][data-meaningful="1"]');
    if (meaningfulGeneric) {
      const evidenceVars = meaningfulGeneric.querySelectorAll(".gx-var[data-evidence='1'], .gx-tile, .sr-card");
      if (evidenceVars.length >= 1) return true;
    }
    // Structure/array bars (exclude muted empty placeholders if tagged).
    const rects = document.querySelectorAll('[data-testid="stage"] svg rect:not([data-placeholder])');
    return rects.length > 2;
  });
}

test("latency: spawn -> first step -> first meaningful evidence-backed viz, heavy workloads", async ({ page }) => {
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
        // Measured as before: time until playback reaches something drawn.
        const following = new URL(url as string);
        following.searchParams.set("autoplay", "1");
        await page.goto(following.toString(), { waitUntil: "commit" });
        await expect(page.getByTestId("stage")).toHaveAttribute("data-step", /\d+/, { timeout: 60_000 });
        const tStep = performance.now() - t0;
        // Must not pass on GenericStage loading/running placeholders alone.
        await expect.poll(async () => hasMeaningfulViz(page), { timeout: 60_000 }).toBe(true);
        const tMarks = performance.now() - t0;
        rows.push({ url_ms: +tUrl.toFixed(0), step_ms: +tStep.toFixed(0), marks_ms: +tMarks.toFixed(0), run_total_ms: done === null ? null : +(done as number).toFixed(0), still_running_at_marks: run.proc.exitCode === null });
        await run.exited;
      } finally {
        stopHub(run);
        await page.goto("about:blank");
      }
    }
    out[w] = { runs: rows, median_marks_ms: median(rows.map((r) => r.marks_ms)), median_url_ms: median(rows.map((r) => r.url_ms)), gate: "evidence-backed-meaningful" };
  }
  writeFileSync(join(EVIDENCE, "latency-heavy.json"), JSON.stringify(out, null, 2));
});
