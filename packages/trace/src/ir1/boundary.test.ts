/**
 * The layer boundaries of ADR-0018: the engine depends on nothing above it, and
 * Studio reaches it only through the modules listed here. A new entry is a
 * deliberate widening of the engine's public surface.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const engine = dirname(fileURLToPath(import.meta.url));
const studio = resolve(engine, "../../../../studio/src");

const PUBLIC = new Set([
  "classify", "fault", "legacyV0", "replay", "scene", "semantics", "stream", "types",
  "engine/marks", "engine/outline",
]);

const sources = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.(test|timing)\.tsx?$/.test(f))
    .map((f) => resolve(root, f));

const specifiers = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].map((m) => m[1]);

const posix = (path: string) => path.split("\\").join("/");

test("Studio imports the engine only through its public modules", () => {
  const reached: string[] = [];
  for (const file of sources(studio)) {
    for (const spec of specifiers(file)) {
      let target: string | null = null;
      if (spec.startsWith("@ir1/")) target = spec.slice("@ir1/".length);
      else if (spec.startsWith(".")) {
        const inside = posix(relative(engine, resolve(dirname(file), spec)));
        if (!inside.startsWith("..")) target = inside;
      }
      if (target && !PUBLIC.has(target.replace(/\.tsx?$/, ""))) reached.push(`${posix(relative(studio, file))} -> ${spec}`);
    }
  }
  assert.deepEqual(reached, []);
});

test("the engine imports nothing from Studio, a UI framework or Node", () => {
  const offending: string[] = [];
  for (const file of sources(engine)) {
    for (const spec of specifiers(file)) {
      const outsidePackage = spec.startsWith(".") && posix(relative(resolve(engine, ".."), resolve(dirname(file), spec))).startsWith("..");
      if (outsidePackage || /^(react|node:|vite|@ir1\/)/.test(spec) || spec.includes("studio")) {
        offending.push(`${posix(relative(engine, file))} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(offending, []);
});
