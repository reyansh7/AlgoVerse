/**
 * Shared E2E helpers. M2 end-to-end: real Python program -> real hub -> built Studio served by the
 * hub (no Vite/Node server). One test per workload plus a live-playback test.
 * Screenshots: <workload>-<start|middle|end>-<dark|light>.png in EVIDENCE_DIR.
 */
import { expect, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { extname as extOf } from "node:path";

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

/** `query` goes before the fragment: `detail=semantic` for a test that counts single steps, which a long run does not open in. */
export async function openRun(page: Page, script: string, query?: string): Promise<Run> {
  const run = start(script);
  const url = await waitFor(() => existsSync(run.urlFile) && readFileSync(run.urlFile, "utf8"));
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#session=[0-9a-f-]+&code=[A-Za-z0-9_-]{32}$/);
  await page.goto(query ? `${url}`.replace("/#", `/?${query}#`) : `${url}`, { waitUntil: "domcontentloaded" });
  return run;
}


const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
};

/** Serve the production Studio build (studio/dist) for file-open / export tests. */
export function serveStudio(rootDir = resolve(here, "..", "dist")): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const raw = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    const rel = raw === "/" ? "index.html" : raw.replace(/^\//, "");
    const file = resolve(rootDir, rel);
    if (!file.startsWith(resolve(rootDir))) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (!existsSync(file) || !statSyncSafe(file)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extOf(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  });
  return new Promise((resolveP, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("bind failed"));
        return;
      }
      resolveP({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function statSyncSafe(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Trace one program of any language with the shipped CLI and return the recording's path. */
export function record(file: string, out: string, extra: string[] = []): string {
  const r = spawnSync(python(), ["-m", "algoverse", "run", "--no-open", "--save", out, ...extra, file], {
    cwd: root,
    env: {
      ...process.env,
      ALGOVERSE_OPEN: "0",
      PYTHONPATH: join(root, "sdk", "python"),
      PYTHONUTF8: "1",
      // Cap a hung debugger so Playwright's own timeout is not spent entirely in GDB.
      ALGOVERSE_RUN_TIMEOUT: process.env.ALGOVERSE_RUN_TIMEOUT ?? "45",
    },
    input: "",
    // Keep this near ALGOVERSE_RUN_TIMEOUT so a stuck gdb cannot eat the whole Playwright test budget.
    timeout: 60_000,
  });
  if (!existsSync(out)) throw new Error(`no recording for ${file}: ${String(r.stderr)}`);
  return out;
}
