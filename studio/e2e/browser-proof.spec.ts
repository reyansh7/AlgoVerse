/**
 * Owner gate: play unfamiliar programs (not in the crosslang corpus) in a real
 * browser across py/java/cpp — forward, seek, reverse, reduced motion — and
 * capture screenshots. Matching scenes alone is not enough.
 */
import { test, expect } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { record, root, serveStudio } from "./helpers";

const OUT = join(root, "docs/architecture/engine-overhaul/evidence/browser-proof");
mkdirSync(OUT, { recursive: true });

const CASES = [
  { id: "map_reach-py", source: "examples/m9/unfamiliar/map_reach.py" },
  { id: "map_reach-cpp", source: "examples/m9/unfamiliar/map_reach.cpp" },
  { id: "mapreach-java", source: "examples/m9/unfamiliar/MapReach.java" },
  { id: "ring_rotate-py", source: "examples/m9/unfamiliar/ring_rotate.py" },
  { id: "ring_rotate-cpp", source: "examples/m9/unfamiliar/ring_rotate.cpp" },
  { id: "ringrotate-java", source: "examples/m9/unfamiliar/RingRotate.java" },
];

test("unfamiliar programs: forward / seek / reverse under reduced motion", async ({ page }) => {
  test.setTimeout(600_000);
  const dir = mkdtempSync(join(tmpdir(), "av-browser-proof-"));
  const srv = await serveStudio();
  const notes: Record<string, unknown>[] = [];
  try {
    for (const c of CASES) {
      const file = record(join(root, c.source), join(dir, `${c.id}.avtrace`));
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(`${srv.url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("file").setInputFiles(file);
      await expect(page.getByTestId("stage")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("stage").click();

      for (let i = 0; i < 10; i++) {
        await page.getByTestId("next").click();
        await page.waitForTimeout(80);
      }
      const mid = join(OUT, `${c.id}-mid.png`);
      await page.screenshot({ path: mid, fullPage: false });

      const scrub = page.locator('input[type="range"]').first();
      if (await scrub.count()) {
        const box = await scrub.boundingBox();
        if (box) await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
        await page.waitForTimeout(250);
      }
      const seek = join(OUT, `${c.id}-seek.png`);
      await page.screenshot({ path: seek, fullPage: false });

      for (let i = 0; i < 6; i++) {
        await page.getByTestId("prev").click();
        await page.waitForTimeout(80);
      }
      const rev = join(OUT, `${c.id}-reverse.png`);
      await page.screenshot({ path: rev, fullPage: false });

      const diag = await page.evaluate(() => {
        const stage = document.querySelector<HTMLElement>('[data-testid="stage"]');
        const sentence = document.querySelector<HTMLElement>('[data-testid="sentence"]');
        const on = document.querySelector<HTMLElement>(".code-line.on");
        const generic = document.querySelector('[data-testid="generic-stage"]');
        const drawn =
          (stage?.querySelectorAll("svg, [data-bar-id], canvas").length ?? 0) +
          (generic && (generic.textContent || "").trim().length > 0 ? 1 : 0);
        return {
          step: stage?.getAttribute("data-step"),
          line: stage?.getAttribute("data-line"),
          sentence: (sentence?.textContent || "").trim().slice(0, 200),
          sourceOn: (on?.textContent || "").trim().slice(0, 120),
          drawn,
          blank: drawn === 0,
        };
      });
      notes.push({ id: c.id, shots: [mid, seek, rev], errors: errors.slice(0, 5), ...diag });
      expect(diag.blank, `${c.id} blank stage`).toBe(false);
      expect(diag.sentence.length, `${c.id} narration`).toBeGreaterThan(0);
    }
  } finally {
    writeFileSync(join(OUT, "NOTES.json"), JSON.stringify(notes, null, 2));
    await srv.close();
  }
});
