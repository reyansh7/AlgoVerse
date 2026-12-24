import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

/** A language's name, or a test of a source file's extension. */
const NAMES_A_LANGUAGE = /(["'`])(python|py|java|cpp|c\+\+|rust|golang|csharp|ruby|javascript|typescript)\1|\\\.(py|java|cpp|rs|go|cs|rb)\b/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|timing)\.ts$/.test(name) && name !== "language.ts" ? [path] : [];
  });
}

test("only language.ts asks which language a recording is in", () => {
  const found: string[] = [];
  for (const path of sources(fileURLToPath(new URL(".", import.meta.url)))) {
    const code = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).split("\n");
    code.forEach((line, i) => {
      if (NAMES_A_LANGUAGE.test(line.replace(/(^|\s)\/\/.*$/, ""))) found.push(`${path}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
});
