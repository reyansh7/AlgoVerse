/**
 * Cross-language Trace conformance (Migration Phase B).
 *
 * For each *.spec.json under packages/trace/conformance/crosslang/, runs the
 * registered language producers (Python / C++ / Java), then checks every
 * produced trace against:
 *
 *   1. the canonical JSON Schemas (own version + v0.2 compatibility),
 *   2. the runtime validator (`parseTrace`),
 *   3. the semantic expectations of the spec: algorithm id, required generic
 *      event types, and — for `kind: "sort"` — final reduced array equals the
 *      sorted bootstrap array.
 *
 * Event sequences are intentionally NOT compared byte-for-byte across
 * languages: programs may differ legitimately (different input data, extra
 * narration). The semantic model must agree.
 *
 * Producers without an available toolchain are SKIPped with a clear message,
 * so local runs stay useful on machines without g++/javac. CI installs all
 * three toolchains and exercises every producer.
 *
 * Run via: npm run test:crosslang
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { parseTrace, reduceTrace } from "@algoverse/trace";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_DIR = join(ROOT, "packages/trace/conformance/crosslang");
const SCHEMA_DIR = join(ROOT, "packages/trace/schema");
const PYTHONPATH_SEP = process.platform === "win32" ? ";" : ":";

const require = createRequire(import.meta.url);
const ajv = new Ajv2020({ strict: false, allErrors: true });
const schemas = {
  "0.1": ajv.compile(require(join(SCHEMA_DIR, "trace-v0.1.json"))),
  "0.2": ajv.compile(require(join(SCHEMA_DIR, "trace-v0.2.json"))),
};

function findTool(exe, winExe = exe) {
  const name = process.platform === "win32" ? winExe : exe;
  const home = process.env.JAVA_HOME;
  if (exe === "javac" && home) {
    const cand = join(home, "bin", process.platform === "win32" ? "javac.exe" : "javac");
    if (existsSync(cand)) return cand;
  }
  const probe = spawnSync(name, ["-version"], { stdio: "ignore", shell: true });
  return probe.status === 0 ? name : null;
}

function run(cmd, args, opts) {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolvePromise({ ok: false, error: e.message }));
    child.on("exit", (code) =>
      resolvePromise({ ok: code === 0, error: code === 0 ? "" : err.slice(-400) }),
    );
  });
}

async function producePython(program, traceOut) {
  const py = process.platform === "win32" ? "python" : "python3";
  return run(py, [join(ROOT, program)], {
    cwd: dirname(join(ROOT, program)),
    env: {
      ...process.env,
      PYTHONPATH: [join(ROOT, "sdk/python"), process.env.PYTHONPATH]
        .filter(Boolean)
        .join(PYTHONPATH_SEP),
      ALGOVERSE_TRACE_OUT: traceOut,
      ALGOVERSE_NO_PLAYER: "1",
    },
  });
}

async function produceCpp(program, workdir, traceOut) {
  const gxx = findTool("g++");
  if (!gxx) return { skipped: "g++ not found" };
  const wd = join(ROOT, workdir);
  const exe = process.platform === "win32" ? "bubble_conformance.exe" : "bubble_conformance";
  const compiled = await run(gxx, ["-I../include", "-std=c++17", program, "-o", exe], { cwd: wd });
  if (!compiled.ok) return { error: `compile failed: ${compiled.error}` };
  try {
    const executed = await run(`./${exe}`, [], { cwd: wd });
    if (!executed.ok) return { error: `run failed: ${executed.error}` };
    return { tracePath: traceOut };
  } finally {
    rmSync(join(wd, exe), { force: true });
  }
}

async function produceJava(program, workdir, traceOut) {
  const javac = findTool("javac");
  if (!javac) return { skipped: "javac not found" };
  const javaBin = javac.replace(/javac(\.exe)?$/i, "java$1");
  const wd = join(ROOT, workdir);
  // Program path relative to the producer workdir (javac runs with cwd=wd).
  const programRel = relative(wd, join(ROOT, program)).replace(/\\/g, "/");
  // Expand the runtime sources explicitly — no shell, so JDK paths with
  // spaces (e.g. C:\Program Files\...) are never split.
  const runtimeSources = readdirSync(join(wd, "src/main/java/dev/algoverse"))
    .filter((f) => f.endsWith(".java"))
    .map((f) => join("src/main/java/dev/algoverse", f));
  const compiled = await run(javac, ["-d", "out", ...runtimeSources, programRel], {
    cwd: wd,
  });
  if (!compiled.ok) return { error: `compile failed: ${compiled.error}` };
  const mainClass = basename(program, ".java");
  const executed = await run(javaBin, ["-cp", "out", mainClass], { cwd: wd });
  if (!executed.ok) return { error: `run failed: ${executed.error}` };
  return { tracePath: traceOut };
}

function checkTrace(label, raw, spec) {
  const problems = [];

  const own = schemas[raw.version];
  if (!own || !own(raw)) {
    problems.push(own ? ajv.errorsText(own.errors) : `unknown version ${raw.version}`);
  }
  if (raw.version === "0.1" && !schemas["0.2"](raw)) {
    problems.push("rejected by v0.2 compatibility schema");
  }
  try {
    parseTrace(JSON.stringify(raw));
  } catch (e) {
    problems.push(`parseTrace: ${e.message}`);
  }

  if (raw.algorithm !== spec.algorithmId) {
    problems.push(`algorithm id ${raw.algorithm} != expected ${spec.algorithmId}`);
  }

  const types = new Set(raw.events.map((e) => e.type));
  for (const t of spec.requiredEventTypes ?? []) {
    if (!types.has(t)) problems.push(`missing required event type "${t}"`);
  }
  if ((raw.events.length ?? 0) < (spec.minEvents ?? 1)) {
    problems.push(`only ${raw.events.length} events (min ${spec.minEvents})`);
  }

  // Semantic check: reduce and compare final state to sorted initial.
  const doc = parseTrace(JSON.stringify(raw));
  const frames = reduceTrace(doc);
  const last = frames[frames.length - 1];
  if (!last) problems.push("reducer produced no frames");
  else if (spec.kind === "sort") {
    const initial = [...(doc.metadata.initial.array ?? [])].sort((a, b) => a - b);
    const finalArr = last.structures?.array;
    if (!Array.isArray(finalArr)) problems.push("final frame has no structures.array");
    else if (JSON.stringify(finalArr) !== JSON.stringify(initial)) {
      problems.push(
        `final array [${finalArr}] != sorted initial [${initial}]`,
      );
    }
  }

  if (problems.length) {
    console.error(`FAIL     ${label}/${spec.name}`);
    for (const p of problems) console.error(`         - ${p}`);
    return false;
  }
  console.log(
    `ok       ${label}/${spec.name} (v${raw.version}, ${raw.events.length} events)`,
  );
  return true;
}

const specs = readdirSync(SPEC_DIR)
  .filter((f) => f.endsWith(".spec.json"))
  .map((f) => JSON.parse(readFileSync(join(SPEC_DIR, f), "utf8")));

if (specs.length === 0) {
  console.error("check-crosslang: no conformance specs found");
  process.exit(1);
}

let failures = 0;
let ran = 0;
let skipped = 0;

for (const spec of specs) {
  for (const [producer, cfg] of Object.entries(spec.producers)) {
    const label = `${producer}`;
    let result;
    if (cfg.language === "python") {
      result = await producePython(cfg.program, join(ROOT, `${spec.name}_${producer}.trace.json`));
    } else if (cfg.language === "cpp") {
      result = await produceCpp(basename(cfg.program), cfg.workdir, cfg.trace);
    } else if (cfg.language === "java") {
      result = await produceJava(cfg.program, cfg.workdir, cfg.trace);
    } else {
      result = { skipped: `unknown language ${cfg.language}` };
    }

    if (result.skipped) {
      skipped++;
      console.log(`skip     ${label}/${spec.name} — ${result.skipped}`);
      continue;
    }
    if (result.error) {
      failures++;
      console.error(`FAIL     ${label}/${spec.name} — producer: ${result.error}`);
      continue;
    }

    const traceFile =
      result.tracePath ?? join(ROOT, `${spec.name}_${producer}.trace.json`);
    if (!existsSync(traceFile)) {
      failures++;
      console.error(`FAIL     ${label}/${spec.name} — no trace written to ${traceFile}`);
      continue;
    }
    ran++;
    const raw = JSON.parse(readFileSync(traceFile, "utf8"));
    if (!checkTrace(label, raw, spec)) failures++;

    // Clean transient artifacts (never fixtures committed on purpose).
    if (!cfg.trace) rmSync(traceFile, { force: true });
  }
}

console.log(
  `\ncheck-crosslang: ${ran} producer trace(s) checked, ${skipped} skipped, ${failures} failed`,
);
if (failures > 0) process.exit(1);
