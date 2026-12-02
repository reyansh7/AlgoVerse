// M9 gallery: run programs through the real CLI, export standalone HTML, and capture Studio stills
// (and an optional recording) over loopback. Usage:
//   PW_CHANNEL=chrome node scripts/m9-gallery.mjs <outdir> [--video] [--w=1440 --h=900] <program ...>
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(root, "studio", "package.json"));
const { chromium } = require("playwright");
const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith("--")).map((a) => { const [k, v] = a.slice(2).split("="); return [k, v ?? true]; }));
const pos = args.filter((a) => !a.startsWith("--"));
const out = resolve(pos[0]);
const progs = pos.slice(1);
mkdirSync(out, { recursive: true });
const W = Number(flags.w || 1440), H = Number(flags.h || 900);
const py = process.env.ALGOVERSE_PYTHON || (existsSync(join(root, ".venv", "Scripts", "python.exe")) ? join(root, ".venv", "Scripts", "python.exe") : join(root, ".venv", "bin", "python"));
const env = { ...process.env, PYTHONPATH: join(root, "sdk", "python"), ALGOVERSE_OPEN: "0", ALGOVERSE_QUIET: "1", PYTHONUTF8: "1" };
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, headless: true });
const stamps = (flags.at || "0,0.25,0.5,0.75,1").split(",").map(Number);
for (const prog of progs) {
  const name = basename(prog, extname(prog));
  const rec = join(out, name + ".avtrace"), html = join(out, name + ".html");
  let r = spawnSync(py, ["-m", "algoverse", "run", prog, "--save", rec], { env, cwd: root, encoding: "utf8" });
  if (!existsSync(rec)) { console.error(name, "no trace", r.stderr); continue; }
  r = spawnSync(py, ["-m", "algoverse", "export", rec, "--html", "-o", html], { env, cwd: root, encoding: "utf8" });
  const body = readFileSync(html);
  const server = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(body); });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const url = `http://127.0.0.1:${server.address().port}/?autoplay=0`;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, ...(flags.video ? { recordVideo: { dir: out, size: { width: W, height: H } } } : {}) });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-testid=stage]", { timeout: 20000 });
  await page.waitForTimeout(500);
  const max = Number(await page.getByTestId("scrubber").getAttribute("max")) || 0;
  for (const f of stamps) {
    const idx = Math.round(max * f);
    await page.getByTestId("scrubber").fill(String(idx));
    await page.mouse.move(2, 2);
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(out, `${name}-${String(Math.round(f * 100)).padStart(3, "0")}.png`) });
  }
  if (flags.video) {
    await page.getByTestId("scrubber").fill("0");
    await page.waitForTimeout(300);
    const play = page.getByTestId("play");
    if (await play.count()) await play.click();
    await page.waitForTimeout(Number(flags.playms || 6000));
  }
  const video = page.video();
  await ctx.close();
  if (video) { try { renameSync(await video.path(), join(out, name + ".webm")); } catch (e) { console.error("video", e.message); } }
  server.close();
  console.log(name, "steps", max, errs.length ? errs.slice(0, 3) : "ok");
}
await browser.close();
