/** The program's stdout and stderr in Studio, in a replay and in an exported standalone file. */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { record, serveStudio } from "./helpers";

const PROGRAM = [
  "import sys",
  "def helper(x):",
  "    return x + 1",
  "print('<img src=x onerror=alert(1)> & <b>bold</b>')",
  "sys.stderr.write('warning: \\x1b[31mred\\x1b[0m\\r\\n')",
  "r = helper(4)",
  "print('result', r)",
  "",
].join("\n");

async function openRecording(page: Page, base: string, rec: string) {
  await page.goto(`${base}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("file").setInputFiles(rec);
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 20_000 });
}

async function showOutput(page: Page) {
  if (!(await page.getByTestId("tab-output").isVisible())) await page.getByTestId("inspector-toggle").click();
  await page.getByTestId("tab-output").click();
}

async function expectOutput(page: Page) {
  await showOutput(page);
  const out = page.getByTestId("output-stdout").locator("pre");
  await expect(out).toHaveText("<img src=x onerror=alert(1)> & <b>bold</b>\nresult 5\n");
  // It is text. Nothing in it became an element, and no script ran.
  await expect(page.getByTestId("output-stdout").locator("img, b")).toHaveCount(0);
  // Colour codes are removed and CRLF reads as one line break.
  await expect(page.getByTestId("output-stderr").locator("pre")).toHaveText("warning: red\n");
  await expect(page.getByTestId("output-stdout")).toContainText("bytes");
}

test("output tab shows stdout and stderr of a replayed recording, and markup stays text", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); void d.dismiss(); });
  const dir = mkdtempSync(join(tmpdir(), "av-out-"));
  const file = join(dir, "prog.py");
  writeFileSync(file, PROGRAM);
  const rec = record(file, join(dir, "rec.avtrace"));
  const srv = await serveStudio();
  try {
    await openRecording(page, srv.url, rec);
    await expectOutput(page);
    expect(dialogs).toEqual([]);
  } finally {
    await srv.close();
  }
});

test("the exported standalone file shows the same output with no network", async ({ page, context }) => {
  const dir = mkdtempSync(join(tmpdir(), "av-out-exp-"));
  const file = join(dir, "prog.py");
  writeFileSync(file, PROGRAM);
  const rec = record(file, join(dir, "rec.avtrace"));
  const srv = await serveStudio();
  let html = "";
  try {
    await openRecording(page, srv.url, rec);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export").click()]);
    const dest = join(dir, "export.html");
    await download.saveAs(dest);
    html = readFileSync(dest, "utf8");
  } finally {
    await srv.close();
  }
  // The recording, output included, is inside the file.
  expect(html).toContain("window.__AV_TRACE__");
  expect(html).toContain("result 5");
  const serve = join(dir, "serve");
  mkdirSync(serve, { recursive: true });
  writeFileSync(join(serve, "index.html"), html);
  const exported = await serveStudio(serve);
  // Only requests that go over a network count; blob: and data: URLs are the page's own.
  const hosts = new Set<string>();
  context.on("request", (r) => {
    const u = new URL(r.url());
    if (/^(https?|wss?):$/.test(u.protocol)) hosts.add(u.host);
  });
  try {
    await page.goto(`${exported.url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("stage")).toBeVisible({ timeout: 20_000 });
    await expectOutput(page);
    expect(hosts.size).toBeGreaterThan(0); // the file itself was fetched, so the listener works
    expect([...hosts].filter((h) => !h.startsWith("127.0.0.1"))).toEqual([]);
  } finally {
    await exported.close();
  }
});

test("a recording with no output says so, and the finished step points at the last line that ran", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "av-out-none-"));
  const file = join(dir, "quiet.py");
  writeFileSync(file, ["def helper(x):", "    return x + 1", "r = helper(4)", "total = r * 2", ""].join("\n"));
  const rec = record(file, join(dir, "rec.avtrace"));
  const srv = await serveStudio();
  try {
    await openRecording(page, srv.url, rec);
    await showOutput(page);
    await expect(page.getByTestId("output-empty")).toHaveText("No output was recorded for this run.");
    await page.keyboard.press("End");
    await expect(page.getByTestId("sentence")).toHaveText(/^(Finished|Return)/);
    // `total = r * 2` is line 4 and the last line that ran; the helper's `return` is line 2.
    await expect(page.locator(".code-line.on").first()).toHaveAttribute("data-line", /^[34]$/);
  } finally {
    await srv.close();
  }
});
