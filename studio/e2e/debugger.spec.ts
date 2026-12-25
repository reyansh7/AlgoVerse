/** Breakpoints: click a line number, `c` runs to the next hit, Shift+C runs back to the previous one. */
import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRun, record, root, serveStudio, stopHub } from "./helpers";

const step = async (page: Page) => Number(await page.getByTestId("stage").getAttribute("data-step"));
const onLine = async (page: Page) => Number(await page.locator(".code-line.on").first().getAttribute("data-line"));

test("breakpoints: continue and run back stop only on the marked line", async ({ page }) => {
  const run = await openRun(page, join(root, "examples/m2/bubble_sort.py"), "detail=semantic");
  try {
    await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
    await expect(page.getByTestId("counter")).toHaveText(/Step 1 \/ \d{2,}$/); // loaded, and paused
    await page.keyboard.press("Home");
    // Walk to a step deep in the loops and take its line as the breakpoint.
    for (let i = 1; i <= 12; i++) {
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(i));
    }
    const bpLine = await onLine(page);
    await page.keyboard.press("Home");
    await expect.poll(() => step(page)).toBe(0);

    const gutter = page.locator(`.code-line[data-line="${bpLine}"] .ln`);
    await gutter.click();
    await expect(page.locator(`.code-line[data-line="${bpLine}"]`)).toHaveClass(/\bbp\b/);

    await page.keyboard.press("c");
    await expect.poll(() => onLine(page)).toBe(bpLine);
    const first = await step(page);
    expect(first).toBeGreaterThan(0);

    await page.keyboard.press("c");
    await expect.poll(() => step(page)).toBeGreaterThan(first);
    expect(await onLine(page)).toBe(bpLine);
    const second = await step(page);

    await page.keyboard.press("Shift+C");
    await expect.poll(() => step(page)).toBe(first);
    expect(await onLine(page)).toBe(bpLine);
    expect(second).toBeGreaterThan(first);

    // Clearing the breakpoint makes `c` do nothing.
    await gutter.click();
    await expect(page.locator(`.code-line[data-line="${bpLine}"]`)).not.toHaveClass(/\bbp\b/);
    await page.keyboard.press("c");
    await page.waitForTimeout(400);
    expect(await step(page)).toBe(first);

    // A long recording opens in Overview: the same runs stop on the same steps there.
    await page.getByTestId("grain").selectOption("overview");
    await expect(page.getByTestId("counter")).toHaveText(/Part/);
    await gutter.click();
    await page.keyboard.press("Home");
    await expect.poll(() => step(page)).toBeLessThan(first);
    await page.keyboard.press("c");
    await expect.poll(() => step(page)).toBe(first);
    await page.keyboard.press("c");
    await expect.poll(() => step(page)).toBe(second);
    expect(await onLine(page)).toBe(bpLine);
    await page.keyboard.press("Shift+C");
    await expect.poll(() => step(page)).toBe(first);
    expect(await onLine(page)).toBe(bpLine);
  } finally {
    stopHub(run);
  }
});

// An uncaught exception ends the recording on the line that threw it, marked as an error.
const THROWERS = {
  "Boom.java": {
    src: [
      "public class Boom {",
      "  static int pick(int[] a, int i) {",
      "    if (i >= a.length) {",
      '      throw new IllegalStateException("index " + i);',
      "    }",
      "    return a[i];",
      "  }",
      "  public static void main(String[] x) {",
      "    int[] a = {4, 5, 6};",
      "    int s = 0;",
      "    for (int i = 0; i < 5; i++) s += pick(a, i);",
      "    System.out.println(s);",
      "  }",
      "}",
    ],
    line: 4,
  },
  "boom.cpp": {
    src: [
      "#include <stdexcept>",
      "#include <vector>",
      "int pick(const std::vector<int>& a, int i) {",
      "  if (i >= (int)a.size()) {",
      '    throw std::runtime_error("index");',
      "  }",
      "  return a[i];",
      "}",
      "int main() {",
      "  std::vector<int> a{4, 5, 6};",
      "  int s = 0;",
      "  for (int i = 0; i < 5; i++) s += pick(a, i);",
      "  return s;",
      "}",
    ],
    line: 5,
  },
} as const;

for (const [name, t] of Object.entries(THROWERS)) {
  test(`exception: ${name} ends on the throwing line, marked as an error`, async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), "av-throw-"));
    const file = join(dir, name);
    writeFileSync(file, t.src.join("\n") + "\n");
    const rec = record(file, join(dir, "rec.avtrace"));
    const srv = await serveStudio();
    try {
      await page.goto(`${srv.url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("file").setInputFiles(rec);
      const stage = page.getByTestId("stage");
      await expect(stage).toBeVisible({ timeout: 20_000 });
      // Wait until the plan includes the terminal error step (file open is async).
      await expect(stage).toHaveAttribute("data-tone", /.+/);
      await stage.click();
      // Prefer the control over End: a focused <select> swallows keyboard End.
      await page.getByRole("button", { name: "Last step" }).click();
      await expect(stage).toHaveAttribute("data-tone", "error", { timeout: 20_000 });
      await expect(page.locator(".code-line.on.err")).toHaveAttribute("data-line", String(t.line), { timeout: 20_000 });
    } finally {
      await srv.close();
    }
  });
}
