/**
 * Conformance: golden bubble Trace reduces to sorted [2,3,4,5].
 * Language emitters should produce semantically equivalent event streams.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Use compiled-less path via tsx in CI; here we JSON-parse + minimal reduce for arrays.

const __dirname = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(
  readFileSync(join(__dirname, "golden/bubble.trace.json"), "utf8"),
);

function reduceArray(doc) {
  let arr = [...doc.metadata.initial.array];
  for (const e of doc.events) {
    const d = e.data || {};
    if (e.type === "swap") {
      const t = arr[d.i];
      arr[d.i] = arr[d.j];
      arr[d.j] = t;
    } else if (e.type === "write") {
      arr[d.i] = d.value;
    }
  }
  return arr;
}

const final = reduceArray(golden);
const expected = [2, 3, 4, 5];
if (JSON.stringify(final) !== JSON.stringify(expected)) {
  console.error("conformance failed", final);
  process.exit(1);
}
console.log("conformance ok: bubble →", final.join(","));
