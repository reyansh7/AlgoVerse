import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const built = readFileSync(join(root, "packages/player-embed/dist/player.global.js"));
const committed = readFileSync(
  join(root, "sdk/python/algoverse/viewer/dist/player.js"),
);
const a = createHash("sha256").update(built).digest("hex");
const b = createHash("sha256").update(committed).digest("hex");
if (a !== b) {
  console.error(
    "Embedded player drift: sdk/python/algoverse/viewer/dist/player.js does not match packages/player-embed/dist/player.js. Run: npm run build:embed",
  );
  process.exit(1);
}
console.log("embed drift check ok");
