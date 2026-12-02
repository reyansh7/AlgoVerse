/**
 * Benchmark suite entry point.
 *
 *   npm run bench                  # all suites
 *   npm run bench -- replay        # one suite
 *
 * Prefer `npm run bench:mem` (adds --expose-gc) when memory numbers matter.
 */

import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));

const SUITES = [
  { name: "replay", file: "replay.mjs", about: "eager reduction vs checkpointed replay" },
  {
    name: "instrumentation",
    file: "instrumentation.py",
    about: "execution overhead and trace size of Python instrumentation",
  },
];

const requested = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const selected = requested.length
  ? SUITES.filter((s) => requested.includes(s.name))
  : SUITES;

if (selected.length === 0) {
  console.error(`unknown suite. available: ${SUITES.map((s) => s.name).join(", ")}`);
  process.exit(1);
}

for (const suite of selected) {
  const path = join(here, suite.file);
  if (!existsSync(path)) {
    console.error(`missing benchmark file: ${path}`);
    process.exit(1);
  }
  if (path.endsWith(".py")) {
    // Python suites measure the SDK in its own runtime; timing them from Node
    // would only measure the bridge.
    const python = process.env.PYTHON || "python";
    const result = spawnSync(python, [path], { stdio: "inherit" });
    if (result.error || result.status !== 0) {
      console.error(
        `benchmark ${suite.name} failed` +
          (result.error ? `: ${result.error.message}` : ` (exit ${result.status})`),
      );
      process.exitCode = 1;
    }
  } else {
    await import(pathToFileURL(path).href);
  }
  console.log();
}
