/**
 * Local lint entry point (also what CI's "lint" job runs).
 *
 *   node scripts/lint.mjs
 *
 * Requires: `ruff` on PATH (or `python -m ruff`). Studio typecheck is
 * skipped when studio/node_modules is missing; run `cd studio && npm ci`.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
let failed = 0;

function run(label, command, args, cwd = root) {
  console.log(`\n==> ${label}`);
  const r = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: win,
    env: process.env,
  });
  const status = r.status ?? 1;
  if (status !== 0) {
    console.error(`${label} failed (exit ${status})`);
    failed = 1;
  }
}

function ruffCmd() {
  const tries = [
    ["ruff", ["--version"]],
    ["python", ["-m", "ruff", "--version"]],
    ["python3", ["-m", "ruff", "--version"]],
  ];
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, args, { encoding: "utf8", shell: win, env: process.env });
    if ((r.status ?? 1) === 0) {
      return cmd === "ruff" ? ["ruff"] : [cmd, "-m", "ruff"];
    }
  }
  return null;
}

const ruff = ruffCmd();
if (!ruff) {
  console.error(
    "ruff is not installed. Install it with:  pip install ruff\n" +
      "or:  pip install -e \"./sdk/python[dev]\"",
  );
  failed = 1;
} else {
  run("ruff check", ruff[0], [...ruff.slice(1), "check"]);
}

run("architecture gate (no algorithm branching)", "node", [
  "scripts/check-no-algorithm-branching.mjs",
]);
run("no home folder paths in tracked files", "node", ["scripts/check-no-local-paths.mjs"]);

if (existsSync(resolve(root, "node_modules/typescript"))) {
  run("engine typecheck (tests included)", win ? "npm.cmd" : "npm", ["run", "typecheck", "-w", "@algoverse/trace"]);
} else {
  console.log("\n==> engine typecheck skipped (node_modules missing; run: npm ci)");
}

if (existsSync(resolve(root, "studio/node_modules"))) {
  run("studio typecheck", win ? "npm.cmd" : "npm", ["run", "lint"], resolve(root, "studio"));
} else {
  console.log(
    "\n==> studio typecheck skipped (studio/node_modules missing; run: cd studio && npm ci)",
  );
}

process.exit(failed);
