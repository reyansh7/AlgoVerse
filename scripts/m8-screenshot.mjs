// Capture a Studio still from a standalone HTML export, served over loopback
// (file:// often cannot start the inlined worker).
//   PW_CHANNEL=chrome node scripts/m8-screenshot.mjs rec.html out.png
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(root, "studio", "package.json"));
const { chromium } = require("playwright");

const htmlPath = process.argv[2];
const out = process.argv[3];
if (!htmlPath || !out || !existsSync(htmlPath)) {
  console.error("usage: node scripts/m8-screenshot.mjs rec.html out.png");
  process.exit(2);
}
const html = readFileSync(htmlPath);

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
});
await new Promise((res) => server.listen(0, "127.0.0.1", res));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/?autoplay=0`;

const channel = process.env.PW_CHANNEL || undefined;
const browser = await chromium.launch({ channel, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.error("pageerror", e.message));
page.on("console", (m) => { if (m.type() === "error") console.error("console", m.text()); });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForSelector("[data-testid=stage], [data-testid=load-error]", { timeout: 20000 });
const err = await page.locator("[data-testid=load-error]").count();
if (err) {
  const text = await page.locator("[data-testid=load-error]").innerText();
  console.error("load-error", text);
}
const title = await page.locator("[data-testid=title]").innerText();
console.log("title", title);
const next = page.locator("[data-testid=next]");
if (await next.count()) {
  for (let i = 0; i < 12; i++) {
    try { await next.click({ timeout: 1000 }); } catch { break; }
    await page.waitForTimeout(80);
  }
}
await page.waitForTimeout(300);
await page.screenshot({ path: resolve(out), fullPage: true });
await browser.close();
server.close();
console.log(out);
