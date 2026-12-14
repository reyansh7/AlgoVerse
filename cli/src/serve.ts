/**
 * Open the archived Next.js Trace Player with the generated document.
 *
 * The player now lives in legacy/web-app (archived, unsupported; see its
 * README). Writes validated JSON under legacy/web-app/public/traces/ and opens
 * http://localhost:PORT/trace?src=/traces/<name>
 *
 * The supported viewer is `algoverse open` (Studio) from the Python package.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function openBrowser(url: string): void {
  const platform = process.platform;
  let child;
  if (platform === "win32") {
    child = spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
  } else if (platform === "darwin") {
    child = spawn("open", [url], { detached: true, stdio: "ignore" });
  } else {
    child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
  }
  // Surface (don't swallow) the case where no opener exists (e.g. headless Linux).
  child.on("error", () => {
    console.log(`[algoverse] could not launch a browser automatically — open ${url}`);
  });
}

async function probePlayer(port: number): Promise<boolean> {
  const url = `http://127.0.0.1:${port}/trace`;
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 800);
    const res = await fetch(url, { signal: ac.signal, method: "GET" });
    clearTimeout(t);
    return res.ok || res.status === 404 || res.status < 500;
  } catch {
    return false;
  }
}

export async function openTracePlayer(opts: {
  tracePath: string;
  port: number;
  json: string;
}): Promise<void> {
  const publicDir = join(REPO_ROOT, "legacy", "web-app", "public", "traces");
  mkdirSync(publicDir, { recursive: true });

  const name = basename(opts.tracePath).replace(/\.json$/i, "") + ".json";
  const dest = join(publicDir, name);
  writeFileSync(dest, opts.json, "utf8");

  const base =
    process.env.ALGOVERSE_PLAYER_URL ??
    `http://localhost:${opts.port}/trace`;
  const url = `${base}?src=/traces/${encodeURIComponent(name)}&t=${Date.now()}`;

  console.log(`[algoverse] opening ${url}`);
  console.log(`[algoverse] served file ${dest}`);

  if (!process.env.ALGOVERSE_PLAYER_URL) {
    const up = await probePlayer(opts.port);
    if (!up) {
      console.log(
        `[algoverse] tip: the archived Trace Player is not running on :${opts.port}. ` +
          `It is unsupported and has known vulnerable dependencies (see legacy/web-app/README.md); ` +
          `prefer \`algoverse open <trace>\` (Studio) from the Python package.`,
      );
    }
  }

  openBrowser(url);
}
