/**
 * Validate + reduce Trace IR v0.2 fixtures.
 *   node --import tsx scripts/check-v02-fixtures.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateTrace, reduceTrace } from "../packages/trace/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = ["graph-bfs.trace.json", "tree-insert.trace.json", "bubble.trace.json"];

for (const name of fixtures) {
  const path = join(root, "packages/trace/fixtures", name);
  const doc = validateTrace(JSON.parse(readFileSync(path, "utf8")));
  const frames = reduceTrace(doc);
  if (!frames.length) throw new Error(`${name}: no frames`);
  const last = frames[frames.length - 1];
  console.log(`ok ${name} v=${doc.version} frames=${frames.length} op=${last.operation}`);
}
