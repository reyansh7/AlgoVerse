/**
 * Shared E2E helpers. M2 end-to-end: real Python program -> real hub -> built Studio served by the
 * hub (no Vite/Node server). One test per workload plus a live-playback test.
 * Screenshots: <workload>-<start|middle|end>-<dark|light>.png in EVIDENCE_DIR.
 */
import { expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..", "..");
export const EVIDENCE = process.env.EVIDENCE_DIR ?? resolve(here, "..", "test-results", "evidence");
mkdirSync(EVIDENCE, { recursive: true });

export function python(): string {
  if (process.env.ALGOVERSE_PYTHON) return process.env.ALGOVERSE_PYTHON;
  const win = join(root, ".venv", "Scripts", "python.exe");
  const nix = join(root, ".venv", "bin", "python");
  return existsSync(win) ? win : existsSync(nix) ? nix : "python3";
}

export interface Run { proc: ChildProcess; home: string; urlFile: string; out: string[]; exited: Promise<number | null> }

export function start(script: string): Run {
  const home = mkdtempSync(join(tmpdir(), "av-e2e-"));
  const urlFile = join(home, "url.txt");
  const out: string[] = [];
  const proc = spawn(python(), [join(here, "driver.py"), script, urlFile], {
    cwd: root,
    env: {
      ...process.env,
      ALGOVERSE_HOME: home,
      ALGOVERSE_OPEN: "1",
      ALGOVERSE_HUB_IDLE: "60",
      PYTHONPATH: join(root, "sdk", "python"),
      PYTHONUTF8: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout!.on("data", (d) => out.push(String(d)));
  proc.stderr!.on("data", (d) => out.push(String(d)));
  const exited = new Promise<number | null>((res) => proc.on("exit", (c) => res(c)));
  return { proc, home, urlFile, out, exited };
}

export async function waitFor<T>(fn: () => T | undefined | null | false, ms = 20_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export function stopHub(run: Run) {
  const f = join(run.home, "hub.json");
  if (existsSync(f)) {
    try {
      const { pid } = JSON.parse(readFileSync(f, "utf8"));
      process.kill(pid);
    } catch {
      /* already gone */
    }
  }
  if (run.proc.exitCode === null) run.proc.kill();
  setTimeout(() => rmSync(run.home, { recursive: true, force: true }), 500);
}

export async function openRun(page: Page, script: string): Promise<Run> {
  const run = start(script);
  const url = await waitFor(() => existsSync(run.urlFile) && readFileSync(run.urlFile, "utf8"));
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#session=[0-9a-f-]+&token=[A-Za-z0-9_-]{22,}$/);
  await page.goto(url + "", { waitUntil: "domcontentloaded" });
  return run;
}

