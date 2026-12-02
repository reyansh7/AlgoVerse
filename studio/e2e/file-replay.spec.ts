/**
 * Standalone HTML opened as file:// must play. HTTP playback is not this test:
 * a module worker's blob origin is null under file:// and used to stay on
 * "Waiting for a trace".
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const fixture = path.join(repo, "studio", ".fixtures", "bubble10.avtrace");
if (process.env.ALGOVERSE_CHROME) test.use({ launchOptions: { executablePath: process.env.ALGOVERSE_CHROME } });

test("double-clicked HTML plays the embedded trace", async ({ page }) => {
  const dir = mkdtempSync(path.join(tmpdir(), "av-file-"));
  const html = path.join(dir, "bubble.html");
  const py = process.env.PYTHON || "python";
  execFileSync(py, ["-c", `
from pathlib import Path
from algoverse.standalone import export_standalone_html
trace = Path(${JSON.stringify(fixture)}).read_text(encoding="utf-8")
Path(${JSON.stringify(html)}).write_text(export_standalone_html(trace, title="Bubble", theme="dark"), encoding="utf-8")
`], {
    cwd: repo,
    env: { ...process.env, PYTHONPATH: path.join(repo, "sdk", "python") },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(html).href);
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("title")).toContainText(/bubble/i);
  await expect(page.getByTestId("title")).not.toContainText("Waiting for a trace");
  expect(errors).toEqual([]);
});
