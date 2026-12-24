#!/usr/bin/env node
// IR v1 tracer for JavaScript. Observes a real Node process via the
// inspector protocol (CDP). It does not invent events from the source text.
//
//   node js_trace.mjs --out rec.avtrace [--map map.json] [--entry orig.ts] -- script.js [args...]
//
// The process exit status of the user program is preserved.

import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { resolve, dirname, basename, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const MAX_STEPS = 50_000;
const DEBUG = !!process.env.ALGOVERSE_JS_TRACE;
function dbg(...a) { if (DEBUG) { process.stderr.write("[js_trace] " + a.join(" ") + "\n"); } }

const STR_LEN = 200;
const MAX_ITEMS = 1000;
const MAX_OBJECTS = 2000;
// Node wraps a CommonJS file as (exports, require, module, __filename, __dirname).
// Those bindings are the runtime's, not assignments in the user's source.
const WRAPPER_BINDINGS = new Set(["arguments", "this", "exports", "require", "module", "__filename", "__dirname"]);

// Evaluated once in the traced process, before user code runs, so it holds the
// original intrinsics. It reads own data properties only: no getter, proxy trap
// or user iterator runs. Identity comes from a WeakMap, so lifetimes are unchanged.
function installWalker(maxItems, maxObjects, strLen) {
  const util = require("node:util").types;
  const { EventEmitter } = require("node:events");
  const ids = new WeakMap();
  let next = 1;
  const O = Object, ownKeys = Reflect.ownKeys, apply = Reflect.apply;
  const describe = O.getOwnPropertyDescriptor, protoOf = O.getPrototypeOf, isArray = Array.isArray;
  const isView = ArrayBuffer.isView, mapEntries = Map.prototype.entries, setValues = Set.prototype.values;
  const mapStep = protoOf(new Map().entries()).next, setStep = protoOf(new Set().values()).next;
  const plainProto = O.prototype;
  // Modules a program binds to a name are the runtime's, not its data.
  const builtins = new WeakSet([process, console, ...["assert", "crypto", "events", "fs", "fs/promises", "os",
    "path", "readline", "readline/promises", "util"].map((name) => require(`node:${name}`))]);

  const ioClasses = [require("node:stream"), require("node:readline").Interface,
    require("node:readline/promises").Interface];

  return function walk(...roots) {
    const objs = [], unread = [], queue = [];
    const seen = new Set();
    const note = (name) => { if (!unread.includes(name)) unread.push(name); };
    const className = (x) => {
      let p = protoOf(x);
      const c = p && describe(p, "constructor");
      const n = c && typeof c.value === "function" && describe(c.value, "name");
      return n && typeof n.value === "string" && n.value ? n.value : "Object";
    };
    const machinery = (x) => util.isPromise(x) || util.isGeneratorObject(x) || util.isRegExp(x)
      || util.isMapIterator(x) || util.isSetIterator(x) || util.isModuleNamespaceObject(x)
      || x === globalThis || builtins.has(x) || runtimeEmitter(x);
    // Streams and line readers are I/O. Any other emitter is opaque only while
    // it holds nothing but the emitter's own bookkeeping.
    const emitterKey = (k) => typeof k !== "string" || k === "_events" || k === "_eventsCount"
      || k === "_maxListeners";
    const runtimeEmitter = (x) => x instanceof EventEmitter
      && (ioClasses.some((c) => x instanceof c) || ownKeys(x).every(emitterKey));

    function value(x) {
      if (x === null) return { t: "none" };
      switch (typeof x) {
        case "undefined": return { t: "opaque", type: "undefined" };
        case "boolean": return { t: "bool", v: x };
        case "string":
          return x.length > strLen ? { t: "str", v: x.slice(0, strLen), len: x.length, trunc: true }
            : { t: "str", v: x, len: x.length };
        case "number":
          if (x !== x) return { t: "float", s: "nan" };
          if (x === Infinity || x === -Infinity) return { t: "float", s: x > 0 ? "inf" : "-inf" };
          return Number.isSafeInteger(x) ? { t: "int", v: x } : { t: "float", v: x };
        case "bigint": return { t: "int", s: `${x}` };
        case "function": return { t: "opaque", type: "Function" };
        case "symbol": note("symbol"); return { t: "opaque", type: "symbol" };
        default: return object(x);
      }
    }

    function object(x) {
      if (util.isProxy(x)) { note("Proxy"); return { t: "opaque", type: "Proxy" }; }
      if (machinery(x)) return { t: "opaque", type: className(x) };
      const proto = protoOf(x);
      const container = isArray(x) || isView(x) && !util.isDataView(x) || util.isMap(x) || util.isSet(x);
      if (!container) {
        if (util.isDate(x) || util.isWeakMap(x) || util.isWeakSet(x) || util.isAnyArrayBuffer(x)
            || util.isDataView(x) || util.isBoxedPrimitive(x) || util.isExternal(x)) {
          const name = className(x);
          note(name);
          return { t: "opaque", type: name };
        }
        // An object of functions only is a library or namespace, not data.
        const keys = ownKeys(x);
        if (keys.length && proto === plainProto
            && keys.every((k) => typeof describe(x, k).value === "function")) {
          return { t: "opaque", type: "Object" };
        }
      }
      let id = ids.get(x);
      if (id === undefined) {
        if (next > maxObjects) { note(`more than ${maxObjects} objects`); return { t: "opaque", type: className(x) }; }
        id = next++;
        ids.set(x, id);
      }
      if (!seen.has(id)) { seen.add(id); queue.push([id, x]); }
      return { t: "ref", oid: id };
    }

    function property(x, key, out) {
      const d = describe(x, key);
      if (!d) return { t: "opaque", type: "undefined" };
      if (!("value" in d)) { note(`accessor property of ${out}`); return { t: "opaque", type: "accessor" }; }
      return value(d.value);
    }

    function cap(total, name) {
      if (total <= maxItems) return false;
      note(`items after the first ${maxItems} of a ${name}`);
      return true;
    }

    function snapshot(id, x) {
      const name = className(x);
      if (isArray(x) || isView(x)) {
        const len = x.length;
        const items = [];
        for (let i = 0; i < len && i < maxItems; i++) items.push(property(x, `${i}`, name));
        if (isArray(x) && O.keys(x).some((k) => !(String(k >>> 0) === k && k >>> 0 < len))) {
          note("named properties of an Array");
        }
        return { id, name, kind: "list", items, len, trunc: cap(len, name) };
      }
      if (util.isMap(x) || util.isSet(x)) {
        const isMap = util.isMap(x);
        const it = apply(isMap ? mapEntries : setValues, x, []);
        const step = isMap ? mapStep : setStep;
        const items = [];
        let len = 0;
        for (let r = apply(step, it, []); !r.done; r = apply(step, it, [])) {
          if (len++ < maxItems) items.push(isMap ? [value(r.value[0]), value(r.value[1])] : value(r.value));
        }
        if (ownKeys(x).length) note(`properties of a ${name}`);
        return { id, name, kind: isMap ? "dict" : "set", items, len, trunc: cap(len, name) };
      }
      // An Error's stack is formatted text behind an accessor, not program data.
      const keys = util.isNativeError(x) ? ownKeys(x).filter((k) => k !== "stack")
        : x instanceof EventEmitter ? ownKeys(x).filter((k) => !emitterKey(k)) : ownKeys(x);
      const attrs = {};
      let n = 0;
      for (const k of keys) {
        if (typeof k !== "string") { note(`symbol-keyed properties of ${name}`); continue; }
        if (n++ >= maxItems) break;
        O.defineProperty(attrs, k, { value: property(x, k, name), enumerable: true, writable: true, configurable: true });
      }
      return { id, name, kind: "object", attrs, len: keys.length, trunc: cap(keys.length, name) };
    }

    const out = roots.map(value);
    for (let i = 0; i < queue.length; i++) objs.push(snapshot(queue[i][0], queue[i][1]));
    return { roots: out, objs, unread };
  };
}

function parseArgs(argv) {
  const out = { out: null, map: null, entry: null, script: null, scriptArgs: [], adapter: "algoverse-javascript", lang: "javascript" };
  const args = argv.slice(2);
  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === "--") {
      out.script = args[i + 1];
      out.scriptArgs = args.slice(i + 2);
      return out;
    }
    if (a === "--out") { out.out = args[++i]; i++; continue; }
    if (a === "--map") { out.map = args[++i]; i++; continue; }
    if (a === "--entry") { out.entry = args[++i]; i++; continue; }
    if (a === "--adapter") { out.adapter = args[++i]; i++; continue; }
    if (a === "--lang") { out.lang = args[++i]; i++; continue; }
    if (a.startsWith("-")) {
      console.error(`js_trace: unknown option ${a}`);
      process.exit(2);
    }
    out.script = a;
    out.scriptArgs = args.slice(i + 1);
    return out;
  }
  return out;
}

function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function freePort() {
  const server = createServer();
  await new Promise((res, rej) => server.listen(0, "127.0.0.1", (e) => (e ? rej(e) : res())));
  const port = server.address().port;
  await new Promise((res) => server.close(res));
  return port;
}

async function waitForWs(port, timeoutMs = 8000) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const url = list?.[0]?.webSocketDebuggerUrl;
      if (url) return url;
      last = JSON.stringify(list);
    } catch (err) {
      last = String(err && err.message ? err.message : err);
    }
    await delay(30);
  }
  throw new Error(`inspector did not come up on 127.0.0.1:${port} (${last})`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result || {});
        return;
      }
      if (msg.method) {
        const fn = this.handlers.get(msg.method);
        if (fn) fn(msg.params || {});
      }
    });
    // A killed program closes the socket; nothing will answer what is pending.
    this.ws.addEventListener("close", () => {
      for (const { reject } of this.pending.values()) reject(new Error("the inspector closed"));
      this.pending.clear();
    });
  }
  on(method, fn) { this.handlers.set(method, fn); }
  send(method, params) {
    if (this.ws.readyState > 1) return Promise.reject(new Error("the inspector closed"));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

class Log {
  constructor() {
    this.events = [];
    this.t0 = process.hrtime.bigint();
  }
  add(k, p, fields) {
    const t = Number(process.hrtime.bigint() - this.t0);
    const ev = { seq: this.events.length, k, t, p, ...fields };
    this.events.push(ev);
    return ev;
  }
  save(path) {
    const body = this.events.map((e) => JSON.stringify(e)).join("\n") + "\n";
    writeFileSync(path, body);
  }
}

function encRemote(obj) {
  if (!obj || obj.type === "undefined") return { t: "opaque", type: "undefined" };
  if (obj.type === "function") return { t: "opaque", type: obj.className || "Function" };
  if (obj.subtype === "null" || (obj.type === "object" && obj.value === null && !obj.objectId)) {
    return { t: "none" };
  }
  if (obj.type === "boolean") return { t: "bool", v: !!obj.value };
  if (obj.type === "string") {
    const s = String(obj.value ?? "");
    if (s.length > STR_LEN) return { t: "str", v: s.slice(0, STR_LEN), len: s.length, trunc: true };
    return { t: "str", v: s, len: s.length };
  }
  if (obj.type === "number") {
    const n = obj.value;
    if (typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) {
      return { t: "int", v: n };
    }
    if (typeof n === "number" && Number.isFinite(n)) return { t: "float", v: n };
    const d = String(obj.description || "");
    if (d === "NaN") return { t: "float", s: "nan" };
    if (d === "Infinity") return { t: "float", s: "inf" };
    if (d === "-Infinity") return { t: "float", s: "-inf" };
    return { t: "opaque", type: "number" };
  }
  if (obj.type === "bigint") {
    const s = String(obj.description || obj.value || "0").replace(/n$/, "");
    return { t: "int", s };
  }
  if (obj.objectId) return { t: "opaque", type: obj.className || obj.subtype || "Object" };
  return { t: "opaque", type: obj.type || "unknown" };
}

function loadSourceMap(mapPath) {
  if (!mapPath || !existsSync(mapPath)) return null;
  const map = JSON.parse(readFileSync(mapPath, "utf8"));
  // Simple VLQ mappings: we only need generated line -> original line for a
  // single-file tsc emit (identity-ish or 1:1 after comments). Fall back to
  // the official line table if the `sourcesContent` path is used by tsc.
  return map;
}

// Minimal source-map line remap: tsc's maps are standard VLQ. For a
// first-party single-file emit we decode the mappings enough to map a
// generated (line, col) to an original (line, col). Lines are 0-based here.
function decodeMappings(map) {
  if (!map || !map.mappings) return null;
  const table = []; // table[genLine] = { origLine, origCol, sourceIndex } at col 0+
  const VLQ = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const valOf = (ch) => VLQ.indexOf(ch);
  function decode(str, i, acc) {
    // returns [value, newIndex]
    let result = 0, shift = 0, digit;
    do {
      digit = valOf(str[i++]);
      if (digit < 0) return [0, i];
      result += (digit & 31) << shift;
      shift += 5;
    } while (digit & 32);
    const signed = result & 1 ? -(result >> 1) : (result >> 1);
    return [signed, i];
  }
  let genLine = 0;
  let src = 0, origLine = 0, origCol = 0;
  for (const segment of map.mappings.split(";")) {
    let genCol = 0;
    const entries = [];
    if (segment) {
      let i = 0;
      while (i < segment.length) {
        let d;
        [d, i] = decode(segment, i);
        genCol += d;
        if (i < segment.length && segment[i] !== ",") {
          [d, i] = decode(segment, i); src += d;
          [d, i] = decode(segment, i); origLine += d;
          [d, i] = decode(segment, i); origCol += d;
          // optional name
          if (i < segment.length && segment[i] !== ",") {
            [d, i] = decode(segment, i);
          }
          entries.push({ genCol, sourceIndex: src, origLine, origCol });
        }
        if (segment[i] === ",") i++;
      }
    }
    table[genLine] = entries;
    genLine++;
  }
  return { table, sources: map.sources || [], sourceRoot: map.sourceRoot || "" };
}

function mapLoc(decoder, genLine0, genCol0, fallbackFid) {
  if (!decoder) return { f: fallbackFid, l: genLine0 + 1, c: genCol0 };
  const entries = decoder.table[genLine0] || [];
  let best = null;
  for (const e of entries) {
    if (e.genCol <= genCol0) best = e;
    else break;
  }
  if (!best && entries.length) best = entries[0];
  if (!best) return { f: fallbackFid, l: genLine0 + 1, c: genCol0 };
  return { f: fallbackFid, l: best.origLine + 1, c: best.origCol };
}

function pathFromUrl(url) {
  if (!url) return "";
  if (url.startsWith("file://")) {
    try { return fileURLToPath(url); } catch { return url; }
  }
  return url;
}

function isInternal(url) {
  if (!url) return true;
  if (url.startsWith("node:") || url.startsWith("internal/") || url.startsWith("v8/")) return true;
  if (url.includes("/node_modules/") || url.includes("\\node_modules\\")) return true;
  if (url === "node:internal/main/run_main_module") return true;
  return false;
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.script || !opts.out) {
    console.error("usage: node js_trace.mjs --out rec.avtrace -- script.js [args...]");
    process.exit(2);
  }
  // Node names a script by its real path; through a link (macOS /var) they differ.
  const scriptAbs = realpathSync(resolve(opts.script));
  const entryAbs = resolve(opts.entry || scriptAbs);
  const scriptSrc = readFileSync(scriptAbs, "utf8");
  const entrySrc = existsSync(entryAbs) ? readFileSync(entryAbs, "utf8") : scriptSrc;
  const decoder = loadSourceMap(opts.map) ? decodeMappings(loadSourceMap(opts.map)) : null;
  const lang = opts.lang;
  const userRoot = dirname(scriptAbs);

  const log = new Log();
  const producer = {
    lang,
    runtime: `node ${process.version.replace(/^v/, "")}`,
    adapter: opts.adapter,
    adapter_version: "0.2.0b2",
    backend: "node-inspector",
    capabilities: ["frames", "lines", "var.set", "obj.mut:reconstructed", "exceptions"],
  };
  log.add("session", "observed", {
    schema: "algoverse.ir",
    version: "1.0",
    session: cryptoRandom(),
    created: new Date().toISOString(),
    producer,
    clock: { unit: "ns", kind: "monotonic" },
    requires: [],
    options: { detail: "lines", scope: "files", lens: false },
    limits: { max_events: MAX_STEPS, values: { depth: 3, items: MAX_ITEMS, str_len: STR_LEN } },
    entry: entryAbs,
  });
  const fid = 1;
  log.add("source", "observed", {
    fid,
    path: entryAbs,
    sha256: sha256Text(entrySrc),
    lang,
    text: entrySrc,
  });
  log.add("checkpoint", "reconstructed", { objects: [], lanes: [] });
  log.add("lane.start", "observed", { lane: 0, kind: "main", name: "main" });

  const port = await freePort(); dbg("port", String(port));
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_INSPECTOR_IPC;
  const child = spawn(process.execPath, [`--inspect-brk=127.0.0.1:${port}`, scriptAbs, ...opts.scriptArgs], {
    stdio: ["inherit", "inherit", "pipe"],
    env,
  });
  let childErr = "";
  const banner = /^(Debugger listening on |For help, see: |Debugger attached|Waiting for the debugger to disconnect|Debugger ending on )/;
  let partial = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (s) => {
    childErr += s;
    const lines = (partial + s).split("\n");
    partial = lines.pop();
    for (const line of lines) if (!banner.test(line)) process.stderr.write(`${line}\n`);
    // A prompt without a newline must not wait, unless it may still become a banner.
    if (partial && !"Debugger For help, Waiting for".includes(partial.slice(0, 8))) {
      process.stderr.write(partial);
      partial = "";
    }
  });
  child.stderr.on("end", () => {
    if (partial && !banner.test(partial)) process.stderr.write(partial);
  });
  let childExit = new Promise((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });

  let wsUrl;
  try {
    wsUrl = await waitForWs(port); dbg("ws", wsUrl);
  } catch (err) {
    const exited = await Promise.race([childExit, delay(200).then(() => null)]);
    console.error(`js_trace: ${err.message}`);
    if (childErr.trim()) console.error(childErr.trim());
    process.exit(exited && exited.code != null ? exited.code : 2);
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res);
    ws.addEventListener("error", () => rej(new Error("websocket error")));
  });
  dbg("ws open");
  const cdp = new Cdp(ws);

  const scripts = new Map(); // scriptId -> { url, path }
  cdp.on("Debugger.scriptParsed", (p) => {
    scripts.set(p.scriptId, { url: p.url || "", path: pathFromUrl(p.url || ""), endLine: p.endLine });
  });

  let pauseQueue = [];
  let pauseWait = null;
  cdp.on("Debugger.paused", (p) => {
    if (pauseWait) {
      const fn = pauseWait; pauseWait = null; fn(p);
    } else {
      pauseQueue.push(p);
    }
  });
  // A program may legitimately stay quiet for a long time (slow input, a long
  // builtin call), so a pause is awaited until the program finishes or the
  // user's own --timeout expires, never for a fixed time.
  let finish;
  const finished = new Promise((resolve) => { finish = resolve; });
  cdp.on("Runtime.executionContextDestroyed", () => finish(null));
  childExit.then(() => finish(null));
  let timedOut = false;
  const budget = Number(process.env.ALGOVERSE_RUN_TIMEOUT);
  if (budget > 0) {
    setTimeout(() => {
      timedOut = true;
      finish(null);
      try { child.kill(); } catch {}
    }, budget * 1000).unref();
  }
  function nextPause() {
    if (pauseQueue.length) return Promise.resolve(pauseQueue.shift());
    return Promise.race([new Promise((resolve) => { pauseWait = resolve; }), finished]);
  }

  await cdp.send("Debugger.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Debugger.setSkipAllPauses", { skip: false });
  await cdp.send("Debugger.setPauseOnExceptions", { state: "all" });
  // Blackbox is optional; skipped here because some Node builds stall on it.
  await cdp.send("Runtime.runIfWaitingForDebugger");
  dbg("runIfWaitingForDebugger done");

  let nextFr = 1;
  const frOf = new Map(); // key -> fr
  let stackKeys = [];
  let lastException = null;
  let steps = 0;
  let seenUser = false;
  const pendingReturn = new Map();
  let outcome = "return";
  let uncaught = false;

  function frameKey(frame, depthFromBottom) {
    // callFrameId changes between pauses and must not be part of the identity.
    const loc = frame.functionLocation || frame.location || {};
    const name = frame.functionName || "<module>";
    return `${frame.location?.scriptId || ""}|${name}|${loc.lineNumber ?? 0}|${depthFromBottom}`;
  }

  function isUserFrame(frame) {
    const meta = scripts.get(frame.location?.scriptId);
    const url = meta?.url || frame.url || "";
    if (isInternal(url)) return false;
    const p = meta?.path || pathFromUrl(url);
    if (!p) return false;
    if (p === scriptAbs || p === entryAbs) return true;
    // Allow files in the same directory tree as the entry script (user imports).
    const rel = relative(userRoot, p);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
    if (rel.split(/[\\/]/).includes("node_modules")) return false;
    return true;
  }

  function fnInfo(frame) {
    const raw = frame.functionName && frame.functionName !== "" ? frame.functionName : "";
    const stem = basename(entryAbs).replace(/\.[^.]+$/, "");
    const name = !raw || raw === "<module>" ? (stem || "<module>") : raw;
    const loc = frame.functionLocation || frame.location;
    return { name, qualname: name, fid, line: (loc?.lineNumber ?? 0) + 1 };
  }

  function locOf(frame) {
    const line0 = frame.location?.lineNumber ?? 0;
    const col0 = frame.location?.columnNumber ?? 0;
    return mapLoc(decoder, line0, col0, fid);
  }

  async function props(objectId) {
    if (!objectId) return [];
    try {
      const r = await cdp.send("Runtime.getProperties", {
        objectId,
        ownProperties: true,
        generatePreview: false,
      });
      return r.result || [];
    } catch {
      return [];
    }
  }

  let walkerId = null;
  const known = new Map(); // oid -> last snapshot
  const reported = new Set();

  function reportUnread(names) {
    for (const name of names) {
      if (reported.has(name)) continue;
      reported.add(name);
      log.add("gap", "observed", { reason: "unsupported", scope: "values", detail: `not recorded: ${name}` });
    }
  }

  function toSnapshot(o) {
    const s = { kind: o.kind, len: o.len };
    if (o.kind === "object") s.attrs = o.attrs;
    else if (o.kind === "dict") s.entries = o.items;
    else s.items = o.items;
    if (o.kind === "set") s.unordered = true;
    if (o.trunc) s.trunc = true;
    return s;
  }

  function emitDiff(oid, prev, snap, loc, fr) {
    const mut = (op, fields) => log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op, ...fields });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (snap.trunc || prev.trunc || prev.kind !== snap.kind) return mut("replace", { snap });
    if (snap.kind === "object") {
      for (const [k, v] of Object.entries(snap.attrs)) {
        const had = Object.prototype.hasOwnProperty.call(prev.attrs, k);
        if (had && same(prev.attrs[k], v)) continue;
        mut("attr.set", { path: [{ t: "str", v: k }], v, ...(had ? { old: prev.attrs[k] } : {}) });
      }
      for (const [k, old] of Object.entries(prev.attrs)) {
        if (!Object.prototype.hasOwnProperty.call(snap.attrs, k)) mut("attr.del", { path: [{ t: "str", v: k }], old });
      }
    } else if (snap.kind === "dict") {
      const before = new Map(prev.entries.map(([k, v]) => [JSON.stringify(k), { k, v }]));
      const after = new Set(snap.entries.map(([k]) => JSON.stringify(k)));
      for (const [k, v] of snap.entries) {
        const old = before.get(JSON.stringify(k));
        if (!old || !same(old.v, v)) mut("set", { path: [k], v, ...(old ? { old: old.v } : {}) });
      }
      for (const [id, rec] of before) if (!after.has(id)) mut("delete", { path: [rec.k], old: rec.v });
    } else if (snap.kind === "set") {
      const before = new Set(prev.items.map((v) => JSON.stringify(v)));
      const after = new Set(snap.items.map((v) => JSON.stringify(v)));
      for (const v of snap.items) if (!before.has(JSON.stringify(v))) mut("insert", { v });
      for (const v of prev.items) if (!after.has(JSON.stringify(v))) mut("delete", { old: v });
    } else if (snap.len === prev.len + 1 && same(snap.items.slice(0, prev.len), prev.items)) {
      mut("append", { path: [prev.len], v: snap.items[prev.len] });
    } else if (snap.len === prev.len) {
      snap.items.forEach((v, i) => {
        if (!same(v, prev.items[i])) mut("set", { path: [i], v, old: prev.items[i] });
      });
    } else {
      mut("replace", { snap });
    }
  }

  // The IR values of the given remote objects, after recording what changed in
  // everything reachable from them.
  async function values(remotes, loc, fr) {
    const at = remotes.map((r, i) => (r && r.type === "object" && r.objectId ? i : -1)).filter((i) => i >= 0);
    const out = remotes.map((r) => encRemote(r));
    if (!at.length) return out;
    const reply = await cdp.send("Runtime.callFunctionOn", {
      objectId: walkerId,
      functionDeclaration: "function(...roots){return this(...roots)}",
      arguments: at.map((i) => ({ objectId: remotes[i].objectId })),
      returnByValue: true,
      silent: true,
    });
    if (reply.exceptionDetails || !reply.result?.value) {
      reportUnread(["values that could not be read"]);
      return out;
    }
    const { roots, objs, unread } = reply.result.value;
    // Referenced objects first, so a new object's references already exist.
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      const snap = toSnapshot(o);
      const prev = known.get(o.id);
      if (!prev) {
        const kind = o.kind;
        log.add("obj.new", "reconstructed", {
          lane: 0, fr, loc, oid: o.id, gen: 1, type: { name: o.name, kind }, snap,
        });
      } else if (JSON.stringify(prev) !== JSON.stringify(snap)) {
        emitDiff(o.id, prev, snap, loc, fr);
      }
      known.set(o.id, snap);
    }
    reportUnread(unread);
    at.forEach((i, n) => { out[i] = roots[n]; });
    return out;
  }

  const bound = new Map(); // fr -> name -> last recorded value

  async function emitScopes(frame, fr) {
    const loc = locOf(frame);
    if (!fr) return;
    const names = [], remotes = [];
    for (const scope of frame.scopeChain || []) {
      if (scope.type === "global" || scope.type === "module") continue;
      const scopeName = scope.type === "closure" ? "nonlocal" : "local";
      const ps = await props(scope.object?.objectId);
      for (const p of ps) {
        if (!p.value || p.configurable === false && p.name.startsWith("arguments")) continue;
        if (WRAPPER_BINDINGS.has(p.name)) continue;
        names.push([scopeName, p.name]);
        remotes.push(p.value);
      }
    }
    const encoded = await values(remotes, loc, fr);
    let last = bound.get(fr);
    if (!last) bound.set(fr, (last = new Map()));
    names.forEach(([scope, name], i) => {
      const key = `${scope} ${name}`;
      const text = JSON.stringify(encoded[i]);
      if (last.get(key) === text) return;
      last.set(key, text);
      log.add("var.set", "reconstructed", { lane: 0, fr, loc, scope, name, v: encoded[i] });
    });
  }

  async function argList(frame, fr) {
    const names = [], remotes = [];
    for (const scope of frame.scopeChain || []) {
      if (scope.type !== "local" && scope.type !== "closure") continue;
      const ps = await props(scope.object?.objectId);
      for (const p of ps) {
        if (!p.value) continue;
        if (WRAPPER_BINDINGS.has(p.name)) continue;
        names.push(p.name);
        remotes.push(p.value);
        if (names.length >= 16) break;
      }
      if (names.length) break;
    }
    const encoded = await values(remotes, locOf(frame), fr);
    return names.map((name, i) => ({ name, v: encoded[i] }));
  }

  // Drive the program.
  try {
    // First pause is at the first statement (--inspect-brk).
    dbg("waiting first pause");
    let paused = await nextPause();
    dbg("first pause", paused && paused.reason, String((paused.callFrames||[]).length));
    const installed = await cdp.send("Runtime.evaluate", {
      expression: `(${installWalker})(${MAX_ITEMS}, ${MAX_OBJECTS}, ${STR_LEN})`,
      includeCommandLineAPI: true,
    });
    if (installed.exceptionDetails) throw new Error("could not install the value reader");
    walkerId = installed.result.objectId;
    if (/(\bthis\.#|^\s*(static\s+)?#)[A-Za-z_$]/m.test(entrySrc)) reportUnread(["private class fields"]);
    let armed = false;
    let resumedReported = false;
    while (paused) {
      steps++;
      if (armed && !resumedReported && /\b(await|yield)\b/.test(entrySrc) && (paused.callFrames || []).some(isUserFrame)) {
        resumedReported = true;
        log.add("gap", "observed", {
          reason: "unsupported", from_seq: log.events.length ? log.events[log.events.length - 1].seq : 0,
          dropped_events: 0, scope: "events", detail: "a resumed async function appears as a new call",
        });
      }
      if (steps > MAX_STEPS) {
        log.add("gap", "observed", {
          reason: "max_events", from_seq: log.events.length ? log.events[log.events.length - 1].seq : 0,
          dropped_events: 0, scope: "events", detail: `stopped stepping after ${MAX_STEPS} pauses`,
        });
        await cdp.send("Debugger.setSkipAllPauses", { skip: true }).catch(() => {});
        await cdp.send("Debugger.resume").catch(() => {});
        break;
      }

      const userFrames = (paused.callFrames || []).filter(isUserFrame);
      const reason = paused.reason || "";
      const newKeys = userFrames.map((frame, i) => frameKey(frame, userFrames.length - 1 - i));

      function keyStem(key) {
        return String(key).split("|").slice(0, 3).join("|");
      }
      function stemOf(frame) {
        const loc = frame.functionLocation || frame.location || {};
        return `${frame.location?.scriptId || ""}|${frame.functionName || "<module>"}|${loc.lineNumber ?? 0}`;
      }
      for (const f of paused.callFrames || []) {
        if (f.returnValue) {
          const [v] = await values([f.returnValue], locOf(f), frOf.get(newKeys[0]) || 1);
          pendingReturn.set(stemOf(f), v);
        }
      }

      if (reason === "exception" || reason === "promiseRejection") {
        const desc = paused.data || {};
        const typ = desc.className || desc.subtype || "Error";
        const top = userFrames[0] || paused.callFrames?.[0];
        const fr = (userFrames[0] && frOf.get(newKeys[0])) || nextFr;
        const loc = top ? locOf(top) : undefined;
        const exc = { type: typ, module: "javascript", args: desc.description ? [{ t: "str", v: String(desc.description).slice(0, STR_LEN) }] : [] };
        log.add("exc.raise", "observed", { lane: 0, fr, loc, exc });
        lastException = { type: typ, fr };
        if (desc.uncaught) {
          uncaught = true;
          outcome = "exception";
        }
      }

      // Exits: keys that disappeared from the stack.
      for (let i = 0; i < stackKeys.length; i++) {
        const key = stackKeys[i];
        if (!newKeys.includes(key)) {
          const fr = frOf.get(key);
          const raw = (paused.callFrames || []).find((f) => f.returnValue && stemOf(f) === keyStem(key));
          let how = "return";
          let v = { t: "none" };
          if (raw && raw.returnValue) {
            [v] = await values([raw.returnValue], locOf(raw), fr);
          } else if (pendingReturn.has(keyStem(key))) {
            v = pendingReturn.get(keyStem(key));
          } else if (uncaught && lastException) {
            how = "throw";
            v = { t: "opaque", type: lastException.type };
          }
          if (fr) {
            log.add("frame.exit", "observed", { lane: 0, fr, how, v });
          }
          frOf.delete(key); // the next call at this depth is a new frame
        }
      }

      // Enters: new keys, from the bottom of the user stack up.
      for (let i = newKeys.length - 1; i >= 0; i--) {
        const key = newKeys[i];
        if (!frOf.has(key)) {
          const frame = userFrames[i];
          const fr = nextFr++;
          frOf.set(key, fr);
          const parentKey = newKeys[i + 1];
          const parent = parentKey && frOf.has(parentKey) ? frOf.get(parentKey) : undefined;
          const args = await argList(frame, fr);
          const ev = { lane: 0, fr, fn: fnInfo(frame), args };
          if (parent) ev.parent = parent;
          ev.loc = locOf(frame);
          log.add("frame.enter", "observed", ev);
        }
      }

      const top = userFrames[0];
      if (top) {
        const fr = frOf.get(newKeys[0]);
        log.add("line", "observed", { lane: 0, fr, loc: locOf(top) });
        await emitScopes(top, fr);
        if (lastException && reason !== "exception" && reason !== "promiseRejection") {
          log.add("exc.handled", "observed", { lane: 0, fr, exc: { type: lastException.type } });
          lastException = null;
        }
      }

      stackKeys = newKeys;
      const topRaw = (paused.callFrames || [])[0];
      const topIsUser = !!(topRaw && isUserFrame(topRaw));
      if (userFrames.length) seenUser = true;

      // Parent user frames stay on the stack while we are inside a builtin
      // (e.g. console.log). Only step into when the *top* frame is user code;
      // otherwise step out, or resume once the user program has left.
      if (topIsUser) {
        dbg("stepInto", fnInfo(topRaw).name, locOf(topRaw).l);
        await cdp.send("Debugger.stepInto");
      } else if (userFrames.length || !seenUser) {
        dbg("stepOut");
        await cdp.send("Debugger.stepOut");
      } else {
        // The script has returned, but timers, promises and event handlers may
        // still run user code: stop on every line of it from here on.
        if (!armed) {
          armed = true;
          let refused = 0;
          for (const [scriptId, meta] of scripts) {
            if (!isUserFrame({ location: { scriptId }, url: meta.url })) continue;
            for (let line = 0; line <= meta.endLine; line++) {
              await cdp.send("Debugger.setBreakpoint", { location: { scriptId, lineNumber: line } }).catch((error) => {
                // A blank or comment line has no place of its own, or one that is already set.
                if (!/already exists|Could not resolve/.test(String(error?.message ?? error))) refused++;
              });
            }
          }
          if (refused) {
            log.add("gap", "observed", {
              reason: "unsupported", from_seq: log.events.length ? log.events[log.events.length - 1].seq : 0,
              dropped_events: 0, scope: "events",
              detail: "callbacks run after the script returned may not be recorded line by line",
            });
          }
        }
        await cdp.send("Debugger.resume");
      }

      paused = await nextPause();
    }
  } catch (err) {
    if (!timedOut) log.add("diag", "observed", {
      level: "error",
      code: "tracer_error",
      message: String(err && err.message ? err.message : err),
      component: "adapter",
      data: { category: "runtime", certainty: "confirmed" },
    });
  }

  dbg("closing inspector, waiting for child");
  try { await cdp.send("Debugger.resume"); } catch {}
  try { ws.close(); } catch {}
  // Closing the socket lets a finished program exit. One that is still running
  // is left to run, as it would untraced, up to the user's --timeout.
  const exited = await childExit;
  dbg("child exited", JSON.stringify(exited));
  log.add("lane.end", "observed", { lane: 0 });
  const code = exited.code == null ? (exited.signal ? 1 : 0) : exited.code;
  if (code !== 0 && outcome === "return") {
    // A non-zero exit without an uncaught exception is still a completed run.
    outcome = "return";
  }
  if (uncaught) outcome = "exception";
  if (timedOut) {
    outcome = "timeout";
    log.add("gap", "observed", {
      reason: "timeout", from_seq: log.events.length ? log.events[log.events.length - 1].seq : 0,
      dropped_events: 0, scope: "events", detail: `stopped the program after ${budget}s (--timeout)`,
    });
  }
  const hasGap = log.events.some((e) => e.k === "gap");
  log.add("session.end", "observed", {
    outcome,
    complete: !hasGap,
    events: log.events.length + 1,
    dropped: 0,
    exit_code: timedOut ? 124 : code,
  });
  log.save(opts.out);
  process.exit(timedOut ? 124 : code);
}

function cryptoRandom() {
  // RFC4122-ish session id without depending on crypto.randomUUID (always present on 22+).
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(16)}-js-session`;
}

main().catch((err) => {
  console.error(`js_trace: ${err.stack || err}`);
  process.exit(2);
});
