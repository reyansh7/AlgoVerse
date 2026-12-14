/**
 * Back-compatibility corpus.
 *
 * Pins the reduced output of every canonical trace document in the repo.
 * Any change to `reduceTrace` / `applyTraceEvent` / structure bootstrap that
 * alters how an EXISTING trace replays will fail here, with a field-level diff
 * naming the first frame that moved.
 *
 * This is the safety net for the v0.3 IR work: new event types and new
 * capabilities are free, but old documents must keep reducing identically.
 *
 *   npm run test:corpus            verify
 *   npm run test:corpus -- --update   re-record (review the git diff!)
 *
 * Frames are stored in full rather than hashed so that a regression shows up
 * as a readable diff instead of an opaque digest change.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrace, reduceTraceDetailed } from "@algoverse/trace";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORPUS = join(ROOT, "packages/trace/conformance/corpus");

/**
 * Committed fixtures only. Benchmark outputs (`benchmarks/results`), ad-hoc
 * demo traces, and gitignored generated traces (`legacy/web-app/public/traces/qa`)
 * are excluded — the corpus must mean the same thing on a fresh clone as it does
 * locally.
 *
 * `legacy/web-app/public/traces/qa/*` holds the richest traces in the repo (heap 55 events,
 * bfs 53, quick 51, merge 48) but is gitignored as generated output. Promoting
 * those to tracked fixtures would deepen regression coverage considerably.
 */
const SOURCE_DIRS = [
  "packages/trace/fixtures",
  "packages/trace/conformance/golden",
  "legacy/web-app/public/samples",
  "legacy/web-app/public/traces/e2e",
];

const update = process.argv.includes("--update");

function listTraces(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((f) => f.endsWith(".trace.json"))
    .sort()
    .map((f) => ({ label: `${dir}/${f}`, path: join(abs, f) }));
}

function slugOf(label) {
  return label.replace(/\.trace\.json$/, "").replace(/[\\/]/g, "__");
}

/** Deterministic key ordering so recorded JSON is stable across runs. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  }
  return value;
}

function record(doc) {
  const { frames, stats } = reduceTraceDetailed(doc);
  return canonical({
    version: doc.version,
    language: doc.language,
    algorithm: doc.algorithm,
    eventCount: doc.events.length,
    frameCount: frames.length,
    stats,
    frames,
  });
}

/** First differing path between two canonical JSON values. */
function firstDiff(a, b, path = "") {
  if (a === b) return null;
  const ta = a === null ? "null" : Array.isArray(a) ? "array" : typeof a;
  const tb = b === null ? "null" : Array.isArray(b) ? "array" : typeof b;
  if (ta !== tb) return { path, expected: a, actual: b };
  if (ta === "array") {
    if (a.length !== b.length) {
      return { path: `${path}.length`, expected: a.length, actual: b.length };
    }
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (ta === "object") {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      const d = firstDiff(a[k], b[k], path ? `${path}.${k}` : k);
      if (d) return d;
    }
    return null;
  }
  return { path, expected: a, actual: b };
}

function brief(v) {
  const s = JSON.stringify(v);
  return s === undefined ? "undefined" : s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

const files = SOURCE_DIRS.flatMap(listTraces);
if (files.length === 0) {
  console.error("check-trace-corpus: no trace documents found — SOURCE_DIRS is stale");
  process.exit(1);
}

if (update) mkdirSync(CORPUS, { recursive: true });

let failures = 0;
let passed = 0;
let written = 0;

for (const file of files) {
  const slug = slugOf(file.label);
  const recordPath = join(CORPUS, `${slug}.frames.json`);

  let actual;
  try {
    actual = record(parseTrace(readFileSync(file.path, "utf8")));
  } catch (e) {
    console.error(`FAIL     ${file.label} — reduce threw: ${e.message}`);
    failures++;
    continue;
  }

  if (update) {
    writeFileSync(recordPath, `${JSON.stringify(actual, null, 2)}\n`, "utf8");
    written++;
    console.log(`recorded ${file.label} (${actual.frameCount} frames)`);
    continue;
  }

  if (!existsSync(recordPath)) {
    console.error(
      `FAIL     ${file.label} — no corpus record. ` +
        `New fixture? Run: npm run test:corpus -- --update`,
    );
    failures++;
    continue;
  }

  const expected = JSON.parse(readFileSync(recordPath, "utf8"));
  const diff = firstDiff(expected, actual);
  if (diff) {
    failures++;
    console.error(`FAIL     ${file.label} — reduction changed`);
    console.error(`         at  ${diff.path}`);
    console.error(`         was ${brief(diff.expected)}`);
    console.error(`         now ${brief(diff.actual)}`);
  } else {
    passed++;
    console.log(`ok       ${file.label} (${actual.frameCount} frames)`);
  }
}

/**
 * A recorded document whose source has vanished would otherwise shrink coverage
 * silently. Treat it as a failure so the corpus can only ever be reduced on
 * purpose.
 */
const expectedSlugs = new Set(files.map((f) => slugOf(f.label)));
const orphaned = existsSync(CORPUS)
  ? readdirSync(CORPUS)
      .filter((f) => f.endsWith(".frames.json"))
      .map((f) => f.replace(/\.frames\.json$/, ""))
      .filter((slug) => !expectedSlugs.has(slug))
  : [];

if (update) {
  for (const slug of orphaned) {
    rmSync(join(CORPUS, `${slug}.frames.json`));
    console.log(`removed  ${slug} (source no longer present)`);
  }
  console.log(`\ncheck-trace-corpus: recorded ${written} document(s) into packages/trace/conformance/corpus`);
  console.log("Review the git diff before committing — it is the record of what changed.");
  process.exit(failures > 0 ? 1 : 0);
}

for (const slug of orphaned) {
  console.error(
    `FAIL     ${slug} — corpus record exists but its source trace is gone. ` +
      `Coverage must not shrink silently; re-record with --update if intended.`,
  );
  failures++;
}

console.log(
  `\ncheck-trace-corpus: ${passed}/${files.length} documents replay identically` +
    (failures ? `, ${failures} changed` : ""),
);
if (failures > 0) {
  console.error(
    "\nAn existing trace no longer reduces the way it used to.\n" +
      "If this is intentional, re-record with:\n" +
      "  npm run test:corpus -- --update\n" +
      "and justify the change in the PR — it is a compatibility break.\n",
  );
  process.exit(1);
}
