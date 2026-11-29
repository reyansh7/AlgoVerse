// ADR-0007: the built Studio must be valid UTF-8 and free of mojibake
// (UTF-8 text decoded as cp1252/latin-1 and re-encoded). Fails the build.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const dist = new URL("../dist/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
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
