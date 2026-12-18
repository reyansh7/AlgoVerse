/** A read-only Java array highlights the statement that wrote a value, including a max that does not change. */
import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { here, record, root, serveStudio } from "./helpers";

async function seekSentence(page: import("@playwright/test").Page, part: string) {
  const sentence = page.getByTestId("sentence");
  const stage = page.getByTestId("stage");
  for (let i = 0; i < 80; i++) {
    const text = await sentence.innerText();
    if (text.includes(part)) return text;
    // Engine can emit consecutive steps with the same sentence; advance by step index.
    const step = await stage.getAttribute("data-step");
    await page.getByTestId("next").click();
    if (step !== null) {
      try {
        await expect(stage).not.toHaveAttribute("data-step", step, { timeout: 4_000 });
      } catch {
        throw new Error(`seekSentence: no further steps while looking for ${JSON.stringify(part)}; last=${JSON.stringify(text)}`);
      }
    } else {
      await expect(sentence).not.toHaveText(text, { timeout: 4_000 });
    }
  }
  throw new Error(`seekSentence: not found ${JSON.stringify(part)}`);
}

test("Java jump highlights the causing statement and explains an unchanged maximum", async ({ page }) => {
  const source = join(root, "studio", "fixtures", "java-jump", "Main.java");
  test.skip(!existsSync(source), "studio/fixtures/java-jump/Main.java is missing");
  const rec = record(source, join(process.env.TEMP ?? "/tmp", "av-causal-java.avtrace"));
  const srv = await serveStudio();
  try {
    await page.goto(`${srv.url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(rec);
    await expect(page.getByTestId("stage")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("stage").click();
    const kept = await seekSentence(page, "stays 4");
    expect(kept).toContain("2 + 1 = 3");
    expect(kept).toContain("max keeps 4");
    await expect(page.locator(".op-value")).not.toContainText("Inspect edge");
    await expect(page.locator(".op-value")).toContainText("Keep");
    await expect(page.locator(".code-line.on")).toContainText("Math.max");
    await expect(page.getByTestId("stage")).toHaveAttribute("data-line", "13");
    await expect(page.locator("[data-cursor='i']")).toBeVisible();
    // Jump Game keeps both [l,r] and [r,n] windows live on the Keep step.
    await expect(page.getByTestId("index-span").first()).toBeVisible();
    await expect(page.getByTestId("index-span")).toHaveCount(2);
    await page.screenshot({ path: join(here, "..", "test-results", "java-jump-keep.png") });
    // Structured plan narrates the store as a value change; the code line is the cause.
    const moved = await seekSentence(page, "l changes from 1 to 3");
    expect(moved).toContain("l changes from 1 to 3");
    await expect(page.locator(".code-line.on")).toContainText("l = r + 1");
    await expect(page.locator(".code-line.on")).not.toContainText("r = farthest");
  } finally {
    await srv.close();
  }
});
