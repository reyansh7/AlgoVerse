/**
 * Run Python SDK tests with sdk/python on PYTHONPATH (no pip install required).
 *
 *   node scripts/run-python-tests.mjs
 *   node scripts/run-python-tests.mjs test_dynamic_e2e.py
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sdk = join(root, "sdk", "python");
const pattern = process.argv[2] || "test_*.py";

const env = {
  ...process.env,
  ALGOVERSE_NO_PLAYER: process.env.ALGOVERSE_NO_PLAYER || "1",
  PYTHONPATH: [sdk, process.env.PYTHONPATH].filter(Boolean).join(
    process.platform === "win32" ? ";" : ":",
  ),
};

const args = [
  "-m",
  "unittest",
  "discover",
  "-s",
  join(root, "sdk", "python", "tests"),
  "-p",
  pattern,
  "-v",
];

const r = spawnSync("python", args, {
  cwd: root,
  env,
  encoding: "utf8",
  shell: false,
  stdio: "inherit",
});

process.exit(r.status ?? 1);
