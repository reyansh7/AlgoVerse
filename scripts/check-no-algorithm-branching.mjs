/**
 * Permanent architecture test.
 *
 * Question this encodes: "Can I add a completely new algorithm without
 * touching the visualizer?" If the answer ever becomes no, this fails the build.
 *
 * Consumer layers (reducer, renderers, players, state mapping, explanations)
 * must never branch on algorithm identity. They route on structure presence,
 * event type, and explicit producer intent (`metadata.presentation`) only.
 * `MASTER_SPEC.md` invariant 1; `contracts/RENDERER_API.md`.
 *
 * Producers (sdk/python, sdk/cpp, sdk/java, src/problems, legacy Playground
 * adapters) are NOT scanned — naming an algorithm is their job.
 *
 * Comments are stripped before matching so that prose forbidding the practice
 * does not trip the gate. Tests and fixtures are excluded.
 *
 * Run via: npm run test:architecture
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Layers that must stay algorithm-agnostic. */
const SCANNED_DIRS = [
  "packages/trace/src",
  "studio/src",
  "packages/core/src",
  "packages/scene/src",
  "packages/player-embed/src",
  "src/renderers",
  "src/engine/state",
  "src/engine/explain",
  "src/engine/animation",
  "src/core/trace",
  "src/core/animation",
  "src/panels",
];

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

/**
 * Algorithm identifiers, word-boundary matched. Deliberately specific:
 * `heap`, `merged`, `sorted`, `selected`, `primitives` are legitimate
 * structure/visual vocabulary and must not be flagged.
 */
const ALGORITHM_TOKENS = [
  "bubble[_-]?sort",
  "selection[_-]?sort",
  "insertion[_-]?sort",
  "merge[_-]?sort",
  "quick[_-]?sort",
  "heap[_-]?sort",
  "heapify",
  "counting[_-]?sort",
  "radix[_-]?sort",
  "bucket[_-]?sort",
  "shell[_-]?sort",
  "topological[_-]?sort",
  "binary[_-]?search",
  "linear[_-]?search",
  "jump[_-]?search",
  "interpolation[_-]?search",
  "exponential[_-]?search",
  "bsearch",
  "dijkstra",
  "bellman[_-]?ford",
  "floyd[_-]?warshall",
  "kruskal",
  "prim",
  "bfs",
  "dfs",
  "breadth[_-]?first",
  "depth[_-]?first",
  "kosaraju",
  "tarjan",
  "knapsack",
  "fibonacci",
  "single[_-]?number",
  "matrix[_-]?chain",
];

/**
 * Branching on the algorithm field itself.
 *
 * Only a comparison against a *string literal* is a violation. Comparing two
 * documents' algorithm fields (`prev.algorithm !== doc.algorithm`) detects a
 * document change, and `typeof raw.algorithm !== "string"` is type validation —
 * neither is algorithm-aware behavior.
 */
const IDENTITY_BRANCH_PATTERNS = [
  {
    re: /\balgorithm(Id)?\s*(===|!==|==|!=)\s*["'`]/g,
    why: "compares the algorithm id against a literal",
    skipIfLineHas: /\btypeof\b/,
  },
  {
    re: /\balgorithm(Id)?\s*\.\s*(includes|startsWith|endsWith|match|indexOf)\s*\(/g,
    why: "pattern-matches the algorithm id",
  },
  {
    re: /switch\s*\([^)]*\balgorithm(Id)?\b[^)]*\)/g,
    why: "switches on the algorithm id",
  },
];

/**
 * Known, reviewed exceptions. Each must carry a reason and a removal path —
 * this list is a debt register, not a mute button. Matched on file + token so
 * it survives line movement.
 */
const ALLOWLIST = [
  {
    file: "packages/trace/src/serializer.ts",
    token: "bubble_sort",
    reason:
      "illustrative value inside a validation error message; not a branch. " +
      "Removable once the message cites a neutral id.",
  },
  {
    file: "packages/core/src/types/execution.ts",
    token: "knapsack",
    reason:
      "legacy Playground `ProblemDefinition.inputSchema` union. Real leakage, " +
      "but the Playground catalog is frozen by docs/MIGRATION.md; it leaves " +
      "core when Playground is retired (MIGRATION Phase 6).",
  },
];

function isAllowed(rel, token) {
  return ALLOWLIST.some(
    (a) => a.file === rel && a.token.toLowerCase() === token.toLowerCase(),
  );
}

const tokenRe = new RegExp(`\\b(${ALGORITHM_TOKENS.join("|")})\\b`, "gi");

function isExcluded(rel) {
  return (
    /\.test\.[cm]?[jt]sx?$/.test(rel) ||
    /[\\/](__tests__|fixtures|conformance|dist|node_modules)[\\/]/.test(rel)
  );
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      walk(abs, out);
    } else if (EXTENSIONS.some((e) => entry.endsWith(e))) {
      out.push(abs);
    }
  }
  return out;
}

/**
 * Blank out comments and preserve line/column offsets so reported line numbers
 * stay accurate. `://` is left alone so URLs inside strings are not mangled.
 */
function stripComments(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const two = src.slice(i, i + 2);
    if (two === "/*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      for (let k = i; k < stop; k++) out += src[k] === "\n" ? "\n" : " ";
      i = stop;
    } else if (two === "//" && src[i - 1] !== ":") {
      const end = src.indexOf("\n", i);
      const stop = end === -1 ? src.length : end;
      out += " ".repeat(stop - i);
      i = stop;
    } else {
      out += src[i];
      i++;
    }
  }
  return out;
}

function lineOf(src, index) {
  return src.slice(0, index).split("\n").length;
}

const violations = [];
let scanned = 0;
let allowed = 0;

for (const dir of SCANNED_DIRS) {
  for (const abs of walk(join(ROOT, dir))) {
    const rel = relative(ROOT, abs).split(sep).join("/");
    if (isExcluded(rel)) continue;
    scanned++;

    const raw = readFileSync(abs, "utf8");
    const code = stripComments(raw);

    const lines = raw.split("\n");

    for (const m of code.matchAll(tokenRe)) {
      if (isAllowed(rel, m[0])) {
        allowed++;
        continue;
      }
      const line = lineOf(code, m.index);
      violations.push({
        rel,
        line,
        text: lines[line - 1]?.trim() ?? "",
        why: `references algorithm "${m[0]}"`,
      });
    }

    for (const { re, why, skipIfLineHas } of IDENTITY_BRANCH_PATTERNS) {
      re.lastIndex = 0;
      for (const m of code.matchAll(re)) {
        const line = lineOf(code, m.index);
        const text = lines[line - 1] ?? "";
        if (skipIfLineHas?.test(text)) continue;
        violations.push({ rel, line, text: text.trim(), why });
      }
    }
  }
}

if (scanned === 0) {
  console.error(
    "check-no-algorithm-branching: scanned 0 files — SCANNED_DIRS is stale",
  );
  process.exit(1);
}

if (violations.length > 0) {
  console.error("\nAlgorithm-specific logic found in an algorithm-agnostic layer:\n");
  for (const v of violations) {
    console.error(`  ${v.rel}:${v.line} — ${v.why}`);
    console.error(`      ${v.text}`);
  }
  console.error(
    `\n${violations.length} violation(s).\n\n` +
      "Consumer layers route on structure presence, event type, and explicit\n" +
      "`metadata.presentation` intent — never on which algorithm produced the\n" +
      "trace. If a new algorithm needs special handling here, the trace is\n" +
      "missing an event or a structure, not the renderer a branch.\n" +
      "See docs/MASTER_SPEC.md invariant 1.\n",
  );
  process.exit(1);
}

console.log(
  `check-no-algorithm-branching: ${scanned} files clean across ` +
    `${SCANNED_DIRS.length} layers` +
    (allowed ? `, ${allowed} allowlisted exception(s)` : ""),
);
for (const a of ALLOWLIST) {
  console.log(`  allowlisted  ${a.file} :: ${a.token} — ${a.reason}`);
}
