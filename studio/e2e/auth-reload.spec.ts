/**
 * The launch code is one-shot and the tab has no token until it is redeemed.
 * A reload in between must not lose the only copy of the code.
 */
import { test, expect } from "@playwright/test";
import { join } from "node:path";
import { openRun, root, stopHub } from "./helpers";

test("a reload before the launch code reaches the hub still authorises the tab", async ({ page }) => {
  let sent!: () => void;
  const requested = new Promise<void>((resolve) => (sent = resolve));
  // Hold the first redemption so it never reaches the hub.
  let calls = 0;
  await page.route("**/v1/redeem", (route) => (calls++ ? route.continue() : sent()));
  const run = await openRun(page, join(root, "examples/m2/bubble_sort.py"));
  try {
    await requested;
    await page.reload({ waitUntil: "domcontentloaded" });
    // The recording itself: the status chip also says "Local session" with no token.
    await expect(page.locator(".engine-wrap")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    await expect(page.locator(".code-line", { hasText: "def bubble_sort" })).toBeVisible();
    expect(page.url(), "a redeemed code does not stay in the address bar").not.toMatch(/code=|token=/);
  } finally {
    stopHub(run);
  }
});
