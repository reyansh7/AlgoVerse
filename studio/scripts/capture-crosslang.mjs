import { chromium } from "playwright";
import { createServer } from "http";
import { readFileSync, existsSync, mkdirSync, copyFileSync } from "fs";
import { join, extname, basename } from "path";

const studio = "/workspace/sdk/python/algoverse/_studio";
const out = "/workspace/docs/architecture/engine-overhaul/evidence";
mkdirSync(out, { recursive: true });

const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
};

const server = createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  const path = join(studio, url === "/" ? "index.html" : url);
  if (!existsSync(path)) {
    res.writeHead(404);
    res.end("missing");
    return;
  }
  res.writeHead(200, { "Content-Type": mime[extname(path)] || "application/octet-stream" });
  res.end(readFileSync(path));
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const cases = [
  ["maxscan", "py", "/tmp/av-crosslang/maxscan-py.avtrace"],
  ["maxscan", "cpp", "/tmp/av-crosslang/maxscan-cpp.avtrace"],
  ["maxscan", "java", "/tmp/av-crosslang/maxscan-java.avtrace"],
  ["binsearch", "py", "/tmp/av-crosslang/binsearch-py.avtrace"],
  ["binsearch", "cpp", "/tmp/av-crosslang/binsearch-cpp.avtrace"],
  ["binsearch", "java", "/tmp/av-crosslang/binsearch-java.avtrace"],
  ["squeeze", "py", "/workspace/studio/.fixtures/generic-squeeze.avtrace"],
  ["bubble", "py", "/workspace/studio/.fixtures/bubble10.avtrace"],
];

const notes = [];
for (const [stem, lang, file] of cases) {
  if (!existsSync(file)) {
    notes.push({ stem, lang, error: "missing file" });
    continue;
  }
  await page.goto(`${base}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("file").setInputFiles(file);
  await page.getByTestId("stage").waitFor({ timeout: 30000 });
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  const midPath = join(out, `${stem}-${lang}-mid.png`);
  await page.screenshot({ path: midPath, animations: "disabled" });
  // reverse a few steps then seek to end
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(150);
  await page.keyboard.press("End");
  await page.getByTestId("sentence").waitFor({ timeout: 10000 });
  await page.waitForTimeout(200);
  const endPath = join(out, `${stem}-${lang}-end.png`);
  await page.screenshot({ path: endPath, animations: "disabled" });
  const sentence = (await page.getByTestId("sentence").textContent()) || "";
  const counter = (await page.getByTestId("counter").textContent()) || "";
  const stageOk = await page.getByTestId("stage").isVisible();
  notes.push({ stem, lang, sentence: sentence.trim(), counter: counter.trim(), stageOk, midPath, endPath });
}

await browser.close();
server.close();
console.log(JSON.stringify(notes, null, 2));
