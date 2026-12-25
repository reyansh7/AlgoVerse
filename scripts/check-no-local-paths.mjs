/**
 * No tracked text file may name somebody's home folder: it leaks an account name
 * and only works on that machine. Use `<repo>`, `<home>` or the placeholder
 * account `user`.
 *
 *   node scripts/check-no-local-paths.mjs
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Instruction files hold working local commands and are edited only by the maintainer. */
const EXEMPT = new Set(["CLAUDE.md"]);
/** Names that are placeholders or shared CI accounts, not a person. */
const PLACEHOLDER = /^(user|you|name|me|runner|runneradmin|public|default|alice|bob|example|x|u)$/i;

const HOME = [
  /(?:\b[A-Za-z]:|\/mnt\/[a-z]|file:\/\/\/[A-Za-z]:)(?:\\{1,4}|\/)+Users(?:\\{1,4}|\/)+([A-Za-z0-9._-]+)/g,
  /(?<![\w.])\/(?:home|Users)\/([a-z][a-z0-9._-]*)/g,
  /\bC--Users-([A-Za-z0-9._]+)/g,
];

const tracked = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter((path) => path && !EXEMPT.has(path));

const found = [];
for (const path of tracked) {
  let data;
  try {
    data = readFileSync(resolve(root, path));
  } catch (error) {
    if (error.code === "ENOENT") continue; // deleted but not yet staged
    throw error;
  }
  if (data.subarray(0, 8000).includes(0)) continue; // binary
  const text = data.toString("utf8");
  for (const pattern of HOME) {
    for (const match of text.matchAll(pattern)) {
      if (PLACEHOLDER.test(match[1]) || /^\.+$/.test(match[1])) continue;
      found.push(`${path}:${text.slice(0, match.index).split("\n").length}: ${match[0]}`);
    }
  }
}

if (found.length) {
  console.error(`Home folder paths in tracked files (${found.length}):`);
  for (const line of found.slice(0, 40)) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`No home folder paths in ${tracked.length} tracked files.`);
