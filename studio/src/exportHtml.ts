/**
 * Standalone HTML export (M6): a single file that replays the current trace
 * offline, with no hub and no network. CSS, the Studio bundle, and the worker
 * are inlined. Blob URLs for the module worker are created when the file is
 * opened, not at export time, so the file stays portable.
 */
/**
 * Vite emits `new URL("worker-HASH.js", import.meta.url)` for both the Worker constructor and `?worker&url`.
 * Any quote, `./` and spacing are read, as the CLI export reads them (fixtures/worker-url-cases.json).
 */
const WORKER_URL_REF = /new\s+URL\(\s*(["'`])(?:\.\/)?worker-[^"'`]+\.js\1\s*,\s*import\.meta\.url\s*,?\s*\)/g;
export const WORKER_TOKEN = "%%AV_WORKER_URL%%";

export function rewriteWorkerConstructor(js: string, workerUrl: string): string {
  const escaped = JSON.stringify(workerUrl);
  if (!WORKER_URL_REF.test(js)) {
    throw new Error("could not locate the Studio worker URL in the bundle; HTML export needs a production build");
  }
  WORKER_URL_REF.lastIndex = 0;
  return js.replace(WORKER_URL_REF, `new URL(${escaped})`);
}

function jsString(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export async function exportStandaloneHtml(opts: { trace: string; title: string; theme: "dark" | "light"; workerHref: string }): Promise<string> {
  const cssHref = (document.querySelector('link[rel="stylesheet"]') as HTMLLinkElement | null)?.href;
  const jsHref = (document.querySelector('script[type="module"]') as HTMLScriptElement | null)?.src;
  if (!cssHref || !jsHref) {
    throw new Error("HTML export needs the built Studio stylesheet and module script (open Studio from the hub or a production build, not a bare page)");
  }
  const [css, js, worker] = await Promise.all([
    (await fetch(cssHref)).text(),
    (await fetch(jsHref)).text(),
    (await fetch(opts.workerHref)).text(),
  ]);
  const rewritten = rewriteWorkerConstructor(js, WORKER_TOKEN);
  const title = (opts.title || "Algoverse replay").replace(/[<>&]/g, "");
  // Boot script creates blob URLs at open-time so the file works later.
  const boot = `(() => {
  const workerUrl = URL.createObjectURL(new Blob([${jsString(worker)}], { type: "text/javascript" }));
  const main = ${jsString(rewritten)}.split(${jsString(WORKER_TOKEN)}).join(workerUrl);
  const mainUrl = URL.createObjectURL(new Blob([main], { type: "text/javascript" }));
  const s = document.createElement("script");
  s.type = "module";
  s.src = mainUrl;
  document.body.appendChild(s);
})();`;
  return `<!doctype html>
<html lang="en" data-theme="${opts.theme}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark light" />
    <title>${title} — Algoverse</title>
    <style>${css.replace(/<\/style/gi, "<\\/style")}</style>
  </head>
  <body>
    <div id="root"></div>
    <script>window.__AV_TRACE__=${jsString(opts.trace)};window.__AV_THEME__=${jsString(opts.theme)};</script>
    <script>${boot}</script>
  </body>
</html>
`;
}

export function downloadText(filename: string, text: string, mime = "text/html;charset=utf-8") {
  const blob = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = blob;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blob), 2000);
}
