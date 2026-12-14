/**
 * Executable Trace schema contract (Migration Phase B).
 *
 * Enforces two invariants over every canonical trace document in the repo:
 *
 *   1. Schema contract: each document validates against the JSON Schema for
 *      its own version AND against the latest schema (v0.3 accepts v0.1 and
 *      v0.2 docs — newer schemas are supersets, never rewrites).
 *   2. Serializer parity: the hand-written runtime validator (`parseTrace`)
 *      accepts exactly the documents the schemas accept. If a fixture ever
 *      passes one gate but not the other, schema and validator have diverged
 *      and this script fails.
 *
 * Run via: npm run test:schemas
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { parseTrace, TraceValidationError } from "@algoverse/trace";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_V01 = join(ROOT, "packages/trace/schema/trace-v0.1.json");
const SCHEMA_V02 = join(ROOT, "packages/trace/schema/trace-v0.2.json");
const SCHEMA_V03 = join(ROOT, "packages/trace/schema/trace-v0.3.json");

// Canonical fixture locations. Generated SDK traces are checked when present.
const FIXTURE_DIRS = [
  "packages/trace/fixtures",
  "packages/trace/conformance/golden",
  // Recorded from real instrumented Python. This is the cross-language gate:
  // the TS validator must accept what the Python SDK actually emits.
  "packages/trace/conformance/python",
  "legacy/web-app/public/samples",
  join("legacy", "web-app", "public", "traces", "e2e"),
];
const OPTIONAL_FILES = [
  "sdk/cpp/examples/bubble_cpp.trace.json",
  "sdk/java/bubble_java.trace.json",
];

function listTraces(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((f) => f.endsWith(".trace.json"))
    .map((f) => ({ label: `${dir}/${f}`, path: join(abs, f) }));
}

const ajv = new Ajv2020({ strict: false, allErrors: true });
const validateV01 = ajv.compile(JSON.parse(readFileSync(SCHEMA_V01, "utf8")));
const validateV02 = ajv.compile(JSON.parse(readFileSync(SCHEMA_V02, "utf8")));
const validateV03 = ajv.compile(JSON.parse(readFileSync(SCHEMA_V03, "utf8")));
const BY_VERSION = { "0.1": validateV01, "0.2": validateV02, "0.3": validateV03 };
const LATEST = validateV03;

const files = [
  ...FIXTURE_DIRS.flatMap(listTraces),
  ...OPTIONAL_FILES.map((rel) => ({
    label: rel,
    path: join(ROOT, rel),
    optional: true,
  })),
];

if (files.length === 0) {
  console.error("check-schemas: no trace documents found — nothing to validate");
  process.exit(1);
}

let failures = 0;
let checked = 0;
let passed = 0;

for (const file of files) {
  if (!existsSync(file.path)) {
    if (file.optional) continue;
    console.error(`MISSING  ${file.label}`);
    failures++;
    continue;
  }

  let raw;
  try {
    raw = JSON.parse(readFileSync(file.path, "utf8"));
  } catch (e) {
    console.error(`INVALID  ${file.label} — not JSON: ${e.message}`);
    failures++;
    continue;
  }
  checked++;

  const problems = [];

  // Gate 1a — own-version schema.
  const ownSchema = BY_VERSION[raw.version];
  if (!ownSchema) {
    problems.push(`unknown version ${JSON.stringify(raw.version)} — no schema to check against`);
  } else if (!ownSchema(raw)) {
    problems.push(`schema(v${raw.version}): ${ajv.errorsText(ownSchema.errors)}`);
  }

  // Gate 1b — the latest schema must also accept it (forward compatibility).
  if (ownSchema && ownSchema !== LATEST && !LATEST(raw)) {
    problems.push(`schema(latest compat): ${ajv.errorsText(LATEST.errors)}`);
  }

  // Gate 2 — runtime validator parity.
  let parseError = null;
  try {
    parseTrace(JSON.stringify(raw));
  } catch (e) {
    parseError =
      e instanceof TraceValidationError ? e.message : String(e);
  }
  if (problems.length === 0 && parseError !== null) {
    problems.push(`parseTrace rejects but schema accepts: ${parseError}`);
  }
  // (The inverse — schema rejects but parseTrace accepts — is reported above;
  //  we do not demand parseTrace fail just because the schema does, since the
  //  runtime validator is intentionally more permissive on unknown envelope
  //  fields. Divergence that matters is flagged by 1a/1b/2.)

  if (problems.length > 0) {
    failures++;
    console.error(`FAIL     ${file.label}`);
    for (const p of problems) console.error(`         - ${p}`);
  } else {
    passed++;
    console.log(`ok       ${file.label} (v${raw.version}, ${raw.events.length} events)`);
  }
}

console.log(
  `\ncheck-schemas: ${passed}/${checked} documents passed` +
    (failures ? `, ${failures} failed` : ""),
);

if (failures > 0) process.exit(1);
