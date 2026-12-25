/**
 * The layer boundaries of ADR-0018: the engine depends on nothing above it, and
 * Studio reaches it only through the modules listed here. A new entry is a
 * deliberate widening of the engine's public surface.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const engine = dirname(fileURLToPath(import.meta.url));
const library = resolve(engine, "..");
const studio = resolve(engine, "../../../../studio/src");

const PUBLIC = new Set([
  "classify", "fault", "legacyV0", "replay", "scene", "semantics", "stream", "types",
  "engine/marks", "engine/outline",
]);

const CODE = /\.[cm]?[jt]sx?$/;
const sources = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => CODE.test(f) && !/\.(test|timing)\.[cm]?[jt]sx?$/.test(f))
    .map((f) => resolve(root, f));

/** Every module a file names: static, dynamic, `require`, `export from` and `import("x").T`, as the compiler reads them. */
const specifiers = (file: string): string[] =>
  ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles.map((f) => f.fileName);

const posix = (path: string) => path.split("\\").join("/");
const within = (root: string, path: string) => !posix(relative(root, path)).startsWith("..");

/** The file a relative specifier stands for, if it is source. */
const fileFor = (base: string): string | undefined =>
  [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts")].find((c) => CODE.test(c) && existsSync(c) && statSync(c).isFile());

test("Studio imports the engine only through its public modules", () => {
  const reached: string[] = [];
  for (const file of sources(studio)) {
    for (const spec of specifiers(file)) {
      let target: string | null = null;
      if (spec.startsWith("@ir1/")) target = spec.slice("@ir1/".length);
      else if (spec.startsWith("@algoverse/")) target = spec;
      else if (spec.startsWith(".")) {
        const path = resolve(dirname(file), spec);
        // Anything under packages/ is the library, whether or not it is inside ir1.
        if (within(resolve(library, "../.."), path)) target = posix(relative(engine, path));
      }
      if (target !== null && !PUBLIC.has(target.replace(/\.tsx?$/, ""))) reached.push(`${posix(relative(studio, file))} -> ${spec}`);
    }
  }
  assert.deepEqual(reached, []);
});

test("the engine, and all it imports, stays inside the library", () => {
  const offending: string[] = [];
  const queue = sources(engine);
  const seen = new Set(queue);
  for (const file of queue) {
    for (const spec of specifiers(file)) {
      // No package and no Node built-in: the engine runs in a worker, a page or a test alike.
      const path = spec.startsWith(".") ? resolve(dirname(file), spec) : null;
      if (path === null || !within(library, path)) {
        offending.push(`${posix(relative(library, file))} -> ${spec}`);
        continue;
      }
      const next = fileFor(path);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  assert.ok(queue.some((f) => !within(engine, f)), "what the engine imports from outside ir1 is followed");
  assert.deepEqual(offending, []);
});
