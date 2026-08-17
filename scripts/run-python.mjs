/**
 * Run a Python file with sdk/python on PYTHONPATH.
 *
 *   node scripts/run-python.mjs examples/bubble_visualize.py
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sdk = join(root, "sdk", "python");
const script = process.argv[2];
if (!script) {
  console.error("Usage: node scripts/run-python.mjs <script.py> [args...]");
  process.exit(2);
}

const env = {
  ...process.env,
  PYTHONPATH: [sdk, process.env.PYTHONPATH].filter(Boolean).join(
    process.platform === "win32" ? ";" : ":",
  ),
};

const r = spawnSync("python", [resolve(root, script), ...process.argv.slice(3)], {
  cwd: root,
  env,
  encoding: "utf8",
  shell: false,
  stdio: "inherit",
});

process.exit(r.status ?? 1);
