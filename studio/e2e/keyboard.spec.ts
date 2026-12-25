/** Space plays and pauses after mouse use; a button or line number reached by keyboard keeps its own keys. */
import { test, expect } from "@playwright/test";
import { join } from "node:path";
import { openRun, root, stopHub } from "./helpers";

test("space, buttons and breakpoint lines by keyboard", async ({ page }) => {
  const run = await openRun(page, join(root, "examples/m2/bubble_sort.py"), "detail=semantic");
  try {
    await expect(page.getByTestId("counter")).toHaveText(/Step 1 \/ \d{2,}$/, { timeout: 20_000 });
    const play = page.getByTestId("play");

    // A mouse click does not leave the button holding Space.
    await page.getByTestId("theme").click();
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Pause");
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Play");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);

    // Nor does the help dialog's button, once the mouse has closed it again.
    await page.getByTestId("help").click();
    await page.getByTestId("help-close").click();
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Pause");
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Play");

    // A clicked line number does not keep Home for itself, however soon the key comes.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("counter")).not.toHaveText(/^Step 1 /);
    await page.locator(".code-line .ln").first().click();
    await page.keyboard.press("Home");
    await expect(page.getByTestId("counter")).toHaveText(/^Step 1 \/ /);

    // A control that had focus gives it up when a button is clicked.
    await page.getByTestId("grain").focus();
    await page.getByTestId("theme").click();
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Pause");
    await page.keyboard.press("Space");
    await expect(play).toHaveAttribute("aria-label", "Play");
    await page.getByTestId("theme").click(); // back to the theme the next check expects

    // A button focused by keyboard is pressed by Space.
    await page.getByTestId("theme").focus();
    await page.keyboard.press("Space");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(theme);
    await expect(play).toHaveAttribute("aria-label", "Play");

    // One line number is in the tab order; arrows move between lines without stepping.
    const lines = page.locator(".code-line .ln");
    await expect(page.locator('.code-line .ln[tabindex="0"]')).toHaveCount(1);
    await lines.first().focus();
    const at = await page.getByTestId("stage").getAttribute("data-step");
    await page.keyboard.press("ArrowDown");
    await expect(lines.nth(1)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.locator(".code-line").nth(1)).toHaveClass(/\bbp\b/);
    expect(await page.getByTestId("stage").getAttribute("data-step")).toBe(at);
  } finally {
    stopHub(run);
  }
});
