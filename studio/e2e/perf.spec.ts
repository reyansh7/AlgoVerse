/**
 * First-animation latency (M2 AC): wall clock from spawning the REAL shipped
 * example `python examples/m2/bubble_sort.py` to (a) the production
 * `webbrowser.open` request (driver writes the URL) and (b) the first rendered
 * step in Chromium. 5 runs; medians written to perf-first-step.json in the
 * evidence folder. Machine/OS recorded alongside.
 */
import { test, expect } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { cpus, platform, release } from "node:os";
import { join } from "node:path";
import { EVIDENCE, root, start, stopHub, waitFor } from "./helpers";
import { existsSync, readFileSync } from "node:fs";

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test("perf: spawn -> browser request -> first rendered step", async ({ page }) => {
  test.setTimeout(180_000);
  const rows: { url_ms: number; first_step_ms: number }[] = [];
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    const run = start(join(root, "examples", "m2", "bubble_sort.py"));
    try {
      const url = await waitFor(() => existsSync(run.urlFile) && readFileSync(run.urlFile, "utf8"));
      const tUrl = performance.now();
      await page.goto(url, { waitUntil: "commit" });
      await expect(page.getByTestId("stage")).toHaveAttribute("data-step", /\d+/, { timeout: 20_000 });
      const tFirst = performance.now();
      rows.push({ url_ms: +(tUrl - t0).toFixed(1), first_step_ms: +(tFirst - t0).toFixed(1) });
      await run.exited;
    } finally {
      stopHub(run);
      await page.goto("about:blank");
    }
  }
  const out = {
    method: "Playwright Chromium; t0 = spawn of `python examples/m2/bubble_sort.py` (interpreter start included); url = production webbrowser.open request observed by the driver; first_step = stage shows a step",
    machine: { platform: platform(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length },
    runs: rows,
    median_url_ms: median(rows.map((r) => r.url_ms)),
    median_first_step_ms: median(rows.map((r) => r.first_step_ms)),
  };
  writeFileSync(join(EVIDENCE, "perf-first-step.json"), JSON.stringify(out, null, 2));
  expect(rows.length).toBe(5);
});
