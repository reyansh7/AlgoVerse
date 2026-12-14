/**
 * `algoverse` CLI — run instrumented Python, inspect/verify saved traces,
 * and open the Trace Player.
 *
 * Commands:
 *   run|trace <script.py>   execute → validate → optional player
 *   inspect <trace.json>    summarize a saved document
 *   verify <trace.json>     schema + replay/reduce equivalence
 *   play <trace.json>       open a saved document in the player
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseTrace,
  reduceTrace,
  TraceReplay,
  TraceValidationError,
  type TraceDocument,
} from "@algoverse/trace";
import { openTracePlayer } from "./serve";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const SDK_PYTHON = join(REPO_ROOT, "sdk", "python");
const CLI_VERSION = "0.2.0";

export function printHelp(): void {
  console.log(`AlgoVerse CLI v${CLI_VERSION}

Usage:
  algoverse run <script.py> [options]
  algoverse trace <script.py> [options]
  algoverse inspect <trace.json>
  algoverse verify <trace.json>
  algoverse play <trace.json> [--port <n>]

Options (run / trace / play):
  --out <path>    Trace output path (run/trace)
  --port <n>      Trace Player port (default 3000)
  --no-open       Validate only; do not open a browser (run/trace)
  -h, --help      Show help
  -V, --version   Show version

Environment:
  ALGOVERSE_TRACE_OUT   Output .trace.json path
  ALGOVERSE_PLAYER_URL  Trace Player base (default http://localhost:3000/trace)

Examples:
  algoverse run examples/bubble.py --no-open
  algoverse inspect examples/bubble.trace.json
  algoverse verify legacy/web-app/public/traces/e2e/bubble.trace.json
  algoverse play legacy/web-app/public/traces/e2e/bubble.trace.json
`);
}

function resolveBase(): string {
  return process.env.INIT_CWD || process.env.PWD || process.cwd();
}

function resolvePath(p: string): string {
  return resolve(resolveBase(), p);
}

type RunArgs = {
  kind: "run";
  script: string;
  out?: string;
  port: number;
  open: boolean;
};

type FileArgs = {
  kind: "inspect" | "verify" | "play";
  tracePath: string;
  port: number;
};

type Parsed = RunArgs | FileArgs;

export function parseArgs(argv: string[]): Parsed {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    printHelp();
    process.exit(0);
  }
  if (argv[0] === "-V" || argv[0] === "--version") {
    console.log(`algoverse ${CLI_VERSION}`);
    process.exit(0);
  }

  const cmd = argv[0];
  if (cmd === "inspect" || cmd === "verify" || cmd === "play") {
    const file = argv[1];
    if (!file || file.startsWith("-")) {
      console.error(`Missing trace path.\n`);
      printHelp();
      process.exit(1);
    }
    let port = 3000;
    for (let i = 2; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--port") {
        const v = argv[++i];
        if (!v || v.startsWith("-")) {
          throw new Error("--port requires a number");
        }
        port = Number(v);
        if (!Number.isFinite(port) || port <= 0) {
          throw new Error(`--port must be a positive number (got ${v})`);
        }
      } else if (a === "-h" || a === "--help") {
        printHelp();
        process.exit(0);
      } else {
        throw new Error(`Unknown flag: ${a}`);
      }
    }
    return { kind: cmd, tracePath: resolvePath(file), port };
  }

  if (cmd !== "run" && cmd !== "trace") {
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(1);
  }

  const script = argv[1];
  if (!script || script.startsWith("-")) {
    console.error("Missing script path.\n");
    printHelp();
    process.exit(1);
  }

  let out: string | undefined;
  let port = 3000;
  let openBrowserFlag = true;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") {
      const v = argv[++i];
      if (!v || v.startsWith("-")) {
        throw new Error("--out requires a path argument");
      }
      out = v;
    } else if (a === "--port") {
      const v = argv[++i];
      if (!v || v.startsWith("-")) {
        throw new Error("--port requires a number");
      }
      port = Number(v);
      if (!Number.isFinite(port) || port <= 0) {
        throw new Error(`--port must be a positive number (got ${v})`);
      }
    } else if (a === "--no-open") {
      openBrowserFlag = false;
    } else if (a === "-h" || a === "--help") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${a}`);
    }
  }

  return {
    kind: "run",
    script: resolvePath(script),
    out: out ? resolvePath(out) : undefined,
    port,
    open: openBrowserFlag,
  };
}

function runPython(script: string, outPath: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const env = {
      ...process.env,
      PYTHONPATH: [SDK_PYTHON, process.env.PYTHONPATH]
        .filter(Boolean)
        .join(process.platform === "win32" ? ";" : ":"),
      ALGOVERSE_TRACE_OUT: outPath,
    };

    const py = process.platform === "win32" ? "python" : "python3";
    const child = spawn(py, [script], {
      env,
      cwd: dirname(script),
      stdio: "inherit",
    });

    child.on("error", (err) => {
      reject(
        new Error(
          `Failed to start Python (${py}): ${err.message}\nInstall Python 3 and retry.`,
        ),
      );
    });
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`Python exited with code ${code}`));
    });
  });
}

function findNewestTrace(dir: string, sinceMs: number): string | null {
  if (!existsSync(dir)) return null;
  let best: { path: string; mtime: number } | null = null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".trace.json")) continue;
    const p = join(dir, name);
    try {
      const st = statSync(p);
      if (st.mtimeMs + 50 < sinceMs) continue;
      if (!best || st.mtimeMs > best.mtime) best = { path: p, mtime: st.mtimeMs };
    } catch {
      /* skip */
    }
  }
  return best?.path ?? null;
}

function formatValidationError(err: TraceValidationError): string {
  const tip =
    err.path.includes("metadata.initial") ||
    err.message.includes("metadata.initial")
      ? "\nHint: pass metadata={\"initial\": {\"array\": [...]}} to Trace(...). See docs/TRACE.md."
      : "\nHint: see docs/TRACE.md and packages/trace/schema/trace-v0.1.json.";
  return `Invalid TraceDocument — ${err.message}${tip}`;
}

export function loadTraceFile(path: string): { json: string; doc: TraceDocument } {
  if (!existsSync(path)) {
    throw new Error(`Trace file not found: ${path}`);
  }
  const json = readFileSync(path, "utf8");
  try {
    return { json, doc: parseTrace(json) };
  } catch (e) {
    if (e instanceof TraceValidationError) {
      throw new Error(formatValidationError(e));
    }
    throw e;
  }
}

function typeHistogram(doc: TraceDocument): string {
  const counts = new Map<string, number>();
  for (const e of doc.events) {
    counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t, n]) => `${t}:${n}`)
    .join(", ");
}

export function inspectTrace(doc: TraceDocument, path: string): string {
  const lines = [
    `file:     ${path}`,
    `version:  ${doc.version}`,
    `language: ${doc.language}`,
    `id:       ${doc.algorithm}`,
    `events:   ${doc.events.length}`,
    `types:    ${typeHistogram(doc) || "(none)"}`,
  ];
  if (doc.outcome) {
    lines.push(`outcome:  ${doc.outcome.status}`);
    if (doc.outcome.error?.message) {
      lines.push(`error:    ${doc.outcome.error.kind}: ${doc.outcome.error.message}`);
    }
  } else {
    lines.push("outcome:  (not reported)");
  }
  if (doc.source?.path) lines.push(`source:   ${doc.source.path}`);
  const structures = Object.keys(doc.metadata?.initial ?? {}).sort();
  if (structures.length) lines.push(`initial:  ${structures.join(", ")}`);
  return lines.join("\n");
}

function framesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function verifyTrace(doc: TraceDocument): { ok: boolean; message: string } {
  const eager = reduceTrace(doc);
  const replay = new TraceReplay(doc);
  if (eager.length !== replay.length) {
    return {
      ok: false,
      message: `length mismatch: reduceTrace=${eager.length} TraceReplay=${replay.length}`,
    };
  }
  const n = eager.length;
  const indices = new Set<number>();
  if (n > 0) {
    indices.add(0);
    indices.add(n - 1);
    indices.add(Math.floor(n / 2));
  }
  if (n <= 256) {
    for (let i = 0; i < n; i++) indices.add(i);
  } else {
    for (let k = 1; k < 8; k++) {
      indices.add(Math.floor((k * (n - 1)) / 8));
    }
  }
  for (const i of [...indices].sort((a, b) => a - b)) {
    const fromReplay = replay.frameAt(i);
    if (!framesEqual(eager[i], fromReplay)) {
      return {
        ok: false,
        message: `frame ${i} differs between reduceTrace and TraceReplay`,
      };
    }
  }
  return {
    ok: true,
    message: `ok — ${n} events, version ${doc.version}, ${indices.size} frame(s) matched`,
  };
}

async function runScript(args: RunArgs): Promise<void> {
  if (!existsSync(args.script)) {
    throw new Error(`Script not found: ${args.script}`);
  }

  const defaultOut = join(
    dirname(args.script),
    `${basename(args.script, ".py")}.trace.json`,
  );
  const outPath = resolve(args.out ?? process.env.ALGOVERSE_TRACE_OUT ?? defaultOut);

  console.log(`[algoverse] running ${args.script}`);
  const started = Date.now();
  await runPython(args.script, outPath);

  let tracePath = existsSync(outPath) ? outPath : null;
  if (!tracePath) {
    tracePath = findNewestTrace(dirname(args.script), started);
  }
  if (!tracePath || !existsSync(tracePath)) {
    throw new Error(
      `No trace file found. Expected ${outPath}. Ensure the script calls Trace.save().`,
    );
  }

  const { json, doc } = loadTraceFile(tracePath);
  console.log(
    `[algoverse] validated ${tracePath} (${doc.events.length} events, id=${doc.algorithm})`,
  );

  if (args.open) {
    await openTracePlayer({
      tracePath,
      port: args.port,
      json,
    });
  } else {
    console.log(`[algoverse] skip open — load ${tracePath} at /trace`);
  }
}

export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);

  if (args.kind === "inspect") {
    const { doc } = loadTraceFile(args.tracePath);
    console.log(inspectTrace(doc, args.tracePath));
    return;
  }

  if (args.kind === "verify") {
    const { doc } = loadTraceFile(args.tracePath);
    const result = verifyTrace(doc);
    console.log(`[algoverse] ${result.message}`);
    if (!result.ok) {
      throw new Error(result.message);
    }
    return;
  }

  if (args.kind === "play") {
    const { json, doc } = loadTraceFile(args.tracePath);
    console.log(
      `[algoverse] loaded ${args.tracePath} (${doc.events.length} events, version ${doc.version})`,
    );
    await openTracePlayer({
      tracePath: args.tracePath,
      port: args.port,
      json,
    });
    return;
  }

  await runScript(args);
}

const isDirect =
  typeof process.argv[1] === "string" &&
  (process.argv[1].endsWith("run.ts") || process.argv[1].endsWith("run.js"));
if (isDirect) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
