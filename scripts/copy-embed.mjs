import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "packages/player-embed/dist/player.global.js");
const destDir = join(root, "sdk/python/algoverse/viewer/dist");
const pkgDest = join(root, "packages/player-embed/dist/player.js");
mkdirSync(destDir, { recursive: true });
copyFileSync(src, join(destDir, "player.js"));
copyFileSync(src, pkgDest);
console.log("copied embed bundle → sdk/python/algoverse/viewer/dist/player.js");
