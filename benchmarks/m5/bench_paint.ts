/**
 * Honest 50k Canvas FPS: interpolate + paintFrame measured in Chromium,
 * flushed with getImageData so a queued GPU write cannot masquerade as 60 FPS.
 *
 * Official numbers come from the laptop. This script also runs on the box;
 * those results are labelled unofficial.
 *
 *   cd studio && npx tsx ../benchmarks/m5/bench_paint.ts [out.json]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cpus, platform, release } from "node:os";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const studio = join(here, "..", "..", "studio");
const require = createRequire(pathToFileURL(join(studio, "package.json")).href);

async function bundle(): Promise<string> {
  const esbuild = require(join(studio, "node_modules/esbuild/lib/main.js"));
  const result = await esbuild.build({
    entryPoints: [join(here, "paint-bench-entry.ts")],
    bundle: true,
    format: "iife",
    globalName: "PaintBench",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  return result.outputFiles[0].text as string;
}

async function main() {
  const code = await bundle();
  const { chromium } = require(join(studio, "node_modules/playwright/index.js")) as typeof import("playwright");
  const channel = process.env.PW_CHANNEL; // e2e uses chrome when the bundled headless shell is absent
  const exe = process.env.ALGOVERSE_CHROME;
  const browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : channel ? { channel } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#080b10"><canvas id="c" style="width:1000px;height:560px"></canvas><script>${code}<\/script></body></html>`);
    const ua = await page.evaluate(() => navigator.userAgent);
    const measure = (marks: number, frames: number, moving = 1) =>
      page.evaluate(({ marks, frames, moving }) => {
        const api = (globalThis as { PaintBench?: { measure: Function } }).PaintBench;
        if (!api) throw new Error("PaintBench IIFE missing");
        return api.measure({ marks, frames, width: 1000, height: 560, dpr: 1, moving });
      }, { marks, frames, moving });
    // smaller first so a missing paint path fails quickly
    const realish = await measure(48, 40);
    const svgBudget = await measure(2000, 30);
    const canvas50k = await measure(50_000, 60);
    const canvas50kTypical = await measure(50_000, 60, 0.02);
    const report = {
      official: false,
      note: "Official 50k Canvas FPS is measured on the owner's laptop with this script. Box/CI numbers are unofficial.",
      machine: { platform: platform(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length, userAgent: ua },
      method: "Playwright Chromium, interpolate + paintFrame, getImageData(0,0,1,1) flush after every frame",
      representative_48_marks: realish,
      svg_budget_2k: svgBudget,
      canvas_50k: canvas50k,
      canvas_50k_typical_2pct_moving: canvas50kTypical,
    };
    const json = JSON.stringify(report, null, 2);
    console.log(json);
    const out = process.argv[2];
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, json);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
