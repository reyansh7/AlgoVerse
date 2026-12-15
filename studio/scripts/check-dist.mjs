// ADR-0007: the built Studio must be valid UTF-8 and free of mojibake
// (UTF-8 text decoded as cp1252/latin-1 and re-encoded). Fails the build.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

// pathname leaves spaces as %20 and keeps a leading slash on Windows.
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const TEXT = new Set([".html", ".js", ".css", ".svg", ".json", ".map"]);
// Typical mojibake sequences: Ã + latin-1, Â + nbsp/punct, â€ (from ’ “ ” – —), ðŸ (emoji), ï»¿ (BOM as text)
const MOJIBAKE = /Ã[\u0080-\u00BF]|Â[\u00A0-\u00BF]|â€[\u0090-\u00BF\u2018-\u203A]|â€[™œ“”¦]|ðŸ|ï»¿|\uFFFD/;
const dec = new TextDecoder("utf-8", { fatal: true });
let bad = 0;
let files = 0;
function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (TEXT.has(extname(n))) {
      files++;
      let text;
      try {
        text = dec.decode(readFileSync(p));
      } catch {
        console.error(`not valid UTF-8: ${p}`);
        bad++;
        continue;
      }
      const m = MOJIBAKE.exec(text);
      if (m) {
        console.error(`mojibake in ${p} near: ${JSON.stringify(text.slice(Math.max(0, m.index - 30), m.index + 30))}`);
        bad++;
      }
    }
  }
}
walk(dist);
if (!files) {
  console.error("no built files found in dist/");
  process.exit(1);
}
if (bad) process.exit(1);
console.log(`check-dist: ${files} text files are valid UTF-8 with no mojibake`);

// Initial (non-worker) gzip budget, M6: <= 300 KB. The worker is lazy-loaded.
const assets = join(dist, "assets");
let initial = 0;
const parts = [];
if (statSync(assets).isDirectory()) {
  for (const n of readdirSync(assets)) {
    if (!/^index-.*\.(js|css)$/.test(n)) continue;
    const raw = readFileSync(join(assets, n));
    const gz = gzipSync(raw, { level: 9 }).length;
    parts.push(`${n}: raw=${raw.length} gzip=${gz}`);
    initial += gz;
  }
}
const budget = 300 * 1024;
console.log(`initial bundle gzip: ${initial} bytes (${parts.join(", ")})`);
if (initial > budget) {
  console.error(`initial gzip ${initial} exceeds ${budget} (${(initial / 1024).toFixed(1)} KB > 300 KB)`);
  process.exit(1);
}
