import { test, expect } from "@playwright/test";

const STAGES = [
  { name: "array", src: "/traces/e2e/bubble.trace.json" },
  { name: "graph", src: "/traces/e2e/graph-bfs.trace.json" },
  { name: "tree", src: "/traces/e2e/tree-insert.trace.json" },
  { name: "heap", src: "/traces/e2e/heap.trace.json" },
  { name: "queue", src: "/traces/e2e/graph-bfs.trace.json" },
] as const;

test.describe("structure stage visual regression", () => {
  for (const stage of STAGES) {
    test(`${stage.name} stage at a fixed step`, async ({ page }) => {
      await page.goto(`/trace?src=${stage.src}`);
      await page.waitForSelector("[data-testid='structure-stage'], main, [class*='Structure']", {
        timeout: 15_000,
      });
      await page.waitForTimeout(600);
      await expect(page).toHaveScreenshot(`${stage.name}-stage.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0.08,
      });
    });
  }
});
