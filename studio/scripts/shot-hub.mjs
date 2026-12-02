import { chromium } from "playwright";

const url = process.env.AV_URL;
const out = process.env.AV_OUT;
const chrome = process.env.AV_CHROME;
if (!url || !out) {
  console.error("AV_URL and AV_OUT required");
  process.exit(2);
}
const browser = await chromium.launch({
  ...(chrome ? { executablePath: chrome } : {}),
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => console.log("CONSOLE", m.type(), m.text()));
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
console.log("status", resp && resp.status());
await page.waitForTimeout(5000);
const title = await page.locator('[data-testid="title"]').textContent().catch(() => "NO_TITLE");
const status = await page.locator('[data-testid="status"]').textContent().catch(() => "NO_STATUS");
const stage = await page.locator('[data-testid="stage"]').count();
console.log("title", JSON.stringify(title));
console.log("status", JSON.stringify(status));
console.log("stageCount", stage);
console.log("bodyText", (await page.locator("body").innerText()).slice(0, 800));
await page.screenshot({ path: out, fullPage: true });
await browser.close();
