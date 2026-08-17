/**
 * Dynamic smoke checks for Trace IR + orchestrator (Node, no browser).
 *
 *   node scripts/dynamic-smoke.mjs
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const sdk = join(root, "sdk", "python");

function pythonEnv() {
  return {
    ...process.env,
    ALGOVERSE_NO_PLAYER: "1",
    PYTHONPATH: [sdk, process.env.PYTHONPATH].filter(Boolean).join(
      process.platform === "win32" ? ";" : ":",
    ),
  };
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    shell: true,
    env: { ...process.env, ALGOVERSE_NO_PLAYER: "1", ...opts.env },
    stdio: "inherit",
    ...opts,
  });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (${r.status})`);
  }
}

console.log("0) Ensure Python can import algoverse (PYTHONPATH=sdk/python)");
{
  // shell:false — Windows cmd mangles python -c "import ..." when shell:true
  const r = spawnSync(
    "python",
    ["-c", "import algoverse; print('algoverse', algoverse.__file__)"],
    { cwd: root, env: pythonEnv(), encoding: "utf8", shell: false },
  );
  if (r.status !== 0) {
    console.error(r.stderr || r.stdout);
    throw new Error(
      "Cannot import algoverse. Run: npm run setup:python\n" +
        "(or rely on PYTHONPATH set by npm run test:dynamic)",
    );
  }
  console.log("  ", (r.stdout || "").trim());
}

console.log("1) @algoverse/trace unit tests");
run("npm", ["run", "test", "-w", "@algoverse/trace"]);

console.log("2) orchestrator + array identity + explain");
run("npx", [
  "tsx",
  "--test",
  "src/core/animation/orchestrator.test.ts",
  "src/renderers/array/barIdentity.test.ts",
  "src/engine/explain/explain.test.ts",
]);

console.log("3) conformance golden bubble");
run("node", ["packages/trace/conformance/check.mjs"]);

console.log("4) load Trace fixtures via validate+reduce");
run("npx", ["tsx", "scripts/check-v02-fixtures.mjs"]);

console.log("5) Python dynamic e2e");
run("node", ["scripts/run-python-tests.mjs", "test_dynamic_e2e.py"]);

console.log("6) Python structure plugins");
run("node", ["scripts/run-python-tests.mjs", "test_structure_plugins.py"]);

console.log("\nAll dynamic smoke checks passed.");
