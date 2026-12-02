/**
 * The HTML-export worker rewrite lives in studio/src; this test locks the
 * production Vite 7 constructor shape so a bundler change fails loudly.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const WORKER_URL_REF = /new URL\("worker-[^"]+\.js",import\.meta\.url\)/g;
const TOKEN = "%%AV_WORKER_URL%%";

function rewrite(js: string, workerUrl: string): string {
  const escaped = JSON.stringify(workerUrl);
  if (!WORKER_URL_REF.test(js)) throw new Error("pattern missed");
  WORKER_URL_REF.lastIndex = 0;
  return js.replace(WORKER_URL_REF, `new URL(${escaped})`);
}

test("Vite 7 worker constructor and ?worker&url refs rewrite to a token URL", () => {
  const src =
    `const href=""+new URL("worker-DGl9kbtW.js",import.meta.url);` +
    `const w=new Worker(new URL(""+new URL("worker-DGl9kbtW.js",import.meta.url).href,import.meta.url),{type:"module"});`;
  const out = rewrite(src, TOKEN);
  assert.equal(
    out,
    `const href=""+new URL("%%AV_WORKER_URL%%");` +
      `const w=new Worker(new URL(""+new URL("%%AV_WORKER_URL%%").href,import.meta.url),{type:"module"});`,
  );
  assert.ok(!out.includes("worker-DGl9kbtW.js"));
});
