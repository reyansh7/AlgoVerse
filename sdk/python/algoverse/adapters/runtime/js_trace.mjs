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
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, basename, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const MAX_STEPS = 50_000;
const DEBUG = !!process.env.ALGOVERSE_JS_TRACE;
function dbg(...a) { if (DEBUG) { process.stderr.write("[js_trace] " + a.join(" ") + "\n"); } }

const STR_LEN = 200;
const MAX_ITEMS = 32;
// Node wraps a CommonJS file as (exports, require, module, __filename, __dirname).
// Those bindings are the runtime's, not assignments in the user's source.
const WRAPPER_BINDINGS = new Set(["arguments", "this", "exports", "require", "module", "__filename", "__dirname"]);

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
  }
  on(method, fn) { this.handlers.set(method, fn); }
  send(method, params) {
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

function encRemote(obj, oids) {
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
  if (obj.subtype === "array" && oids && obj.objectId && oids.has(obj.objectId)) {
    return { t: "ref", oid: oids.get(obj.objectId) };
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
  const scriptAbs = resolve(opts.script);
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
    adapter_version: "0.2.0",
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
  child.stderr.on("data", (buf) => {
    const s = buf.toString();
    // Forward user stderr, but drop the inspector banner lines.
    const filtered = s
      .split(/\r?\n/)
      .filter((line) => {
        if (/^Debugger listening on /.test(line)) return false;
        if (/^For help, see: /.test(line)) return false;
        if (/^Debugger attached/.test(line)) return false;
        if (/^Waiting for the debugger to disconnect/.test(line)) return false;
        return true;
      })
      .join("\n");
    // Keep a trailing newline if the original chunk ended with one and anything remains.
    if (filtered.trim() !== "" || (filtered.includes("\n") && s.endsWith("\n") && filtered.length)) {
      process.stderr.write(filtered.startsWith("\n") && !s.startsWith("\n") ? filtered.slice(1) : filtered);
    }
    childErr += s;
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
    scripts.set(p.scriptId, { url: p.url || "", path: pathFromUrl(p.url || "") });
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
  function nextPause(ms = 8000) {
    if (pauseQueue.length) return Promise.resolve(pauseQueue.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pauseWait = null;
        reject(new Error("timed out waiting for Debugger.paused"));
      }, ms);
      pauseWait = (p) => { clearTimeout(timer); resolve(p); };
    });
  }

  await cdp.send("Debugger.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Debugger.setSkipAllPauses", { skip: false });
  await cdp.send("Debugger.setPauseOnExceptions", { state: "all" });
  // Blackbox is optional; skipped here because some Node builds stall on it.
  await cdp.send("Runtime.runIfWaitingForDebugger");
  dbg("runIfWaitingForDebugger done");

  const oids = new Map(); // objectId -> oid
  const stableOids = new Map(); // frame+name -> oid
  let nextOid = 1;
  const arraySnap = new Map(); // oid -> primitive values[]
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

  async function arrayValues(objectId) {
    const ps = await props(objectId);
    let len = 0;
    const byIndex = [];
    for (const p of ps) {
      if (p.name === "length" && p.value?.type === "number") len = p.value.value;
      else if (/^\d+$/.test(p.name)) byIndex[Number(p.name)] = encRemote(p.value, oids);
    }
    const items = [];
    const n = Math.min(len, MAX_ITEMS);
    for (let i = 0; i < n; i++) items.push(byIndex[i] || { t: "opaque", type: "unknown" });
    return { len, items, trunc: len > MAX_ITEMS };
  }

  async function trackArray(objectId, loc, fr, stableKey) {
    if (!objectId) return null;
    if (stableKey && stableOids.has(stableKey)) {
      oids.set(objectId, stableOids.get(stableKey));
    }
    if (!oids.has(objectId)) {
      const oid = nextOid++;
      oids.set(objectId, oid);
      if (stableKey) stableOids.set(stableKey, oid);
      const snap = await arrayValues(objectId);
      log.add("obj.new", "reconstructed", {
        lane: 0,
        fr,
        loc,
        oid,
        gen: 1,
        type: { name: "Array", kind: "list" },
        snap: { kind: "list", items: snap.items, len: snap.len, trunc: snap.trunc || undefined },
      });
      arraySnap.set(oid, snap);
      return oid;
    }
    const oid = oids.get(objectId);
    const prev = arraySnap.get(oid);
    const snap = await arrayValues(objectId);
    if (!prev) {
      arraySnap.set(oid, snap);
      return oid;
    }
    if (snap.len === prev.len + 1 && JSON.stringify(snap.items.slice(0, prev.len)) === JSON.stringify(prev.items)) {
      log.add("obj.mut", "reconstructed", {
        lane: 0, fr, loc, oid, op: "append", path: [prev.len], v: snap.items[prev.len] || { t: "none" },
      });
    } else if (snap.len === prev.len) {
      for (let i = 0; i < snap.items.length; i++) {
        if (JSON.stringify(snap.items[i]) !== JSON.stringify(prev.items[i])) {
          log.add("obj.mut", "reconstructed", {
            lane: 0, fr, loc, oid, op: "set", path: [i], v: snap.items[i], old: prev.items[i],
          });
        }
      }
    } else {
      log.add("obj.mut", "reconstructed", {
        lane: 0, fr, loc, oid, op: "replace",
        snap: { kind: "list", items: snap.items, len: snap.len, trunc: snap.trunc || undefined },
      });
    }
    arraySnap.set(oid, snap);
    return oid;
  }

  function encJson(value) {
    if (value === null) return { t: "none" };
    if (typeof value === "boolean") return { t: "bool", v: value };
    if (typeof value === "string") {
      if (value.length > STR_LEN) return { t: "str", v: value.slice(0, STR_LEN), len: value.length, trunc: true };
      return { t: "str", v: value, len: value.length };
    }
    if (typeof value === "number") {
      if (Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) return { t: "int", v: value };
      if (Number.isFinite(value)) return { t: "float", v: value };
      return { t: "opaque", type: "number" };
    }
    return { t: "opaque", type: typeof value };
  }

  // Built-in Map and Set only. A subclass can override iteration, so it stays opaque.
  // The snapshot is the entries iteration produced, not the hash-table internals.
  async function collectionValues(objectId, className) {
    const source = className === "Map"
      ? "function(){const entries=[];let i=0;for(const pair of this){if(i>=32)break;entries.push([pair[0],pair[1]]);i++;}return{size:this.size,entries};}"
      : "function(){const items=[];let i=0;for(const value of this){if(i>=32)break;items.push(value);i++;}return{size:this.size,items};}";
    try {
      const remote = await cdp.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: source,
        returnByValue: true,
        silent: true,
      });
      if (remote.exceptionDetails) return null;
      const value = remote.result?.value;
      if (!value || typeof value.size !== "number") return null;
      if (className === "Map") {
        const entries = Array.isArray(value.entries) ? value.entries.map((pair) => [encJson(pair[0]), encJson(pair[1])]) : [];
        return { kind: "dict", size: value.size, entries, trunc: value.size > entries.length };
      }
      const items = Array.isArray(value.items) ? value.items.map(encJson) : [];
      return { kind: "list", size: value.size, items, trunc: value.size > items.length };
    } catch {
      return null;
    }
  }

  function collectionSnap(snap) {
    if (snap.kind === "dict") {
      return { kind: "dict", entries: snap.entries, len: snap.size, trunc: snap.trunc || undefined };
    }
    return { kind: "list", items: snap.items, len: snap.size, trunc: snap.trunc || undefined, unordered: true };
  }

  function emitCollectionDiff(oid, loc, fr, prev, snap) {
    if (snap.trunc || prev.trunc || prev.kind !== snap.kind) {
      log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op: "replace", snap: collectionSnap(snap) });
      return;
    }
    if (snap.kind === "dict") {
      const before = new Map(prev.entries.map(([key, val]) => [JSON.stringify(key), { key, val }]));
      const after = new Map(snap.entries.map(([key, val]) => [JSON.stringify(key), { key, val }]));
      for (const [id, rec] of after) {
        const old = before.get(id);
        if (!old) {
          log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op: "set", path: [rec.key], v: rec.val });
        } else if (JSON.stringify(old.val) !== JSON.stringify(rec.val)) {
          log.add("obj.mut", "reconstructed", {
            lane: 0, fr, loc, oid, op: "set", path: [rec.key], v: rec.val, old: old.val,
          });
        }
      }
      for (const [id, rec] of before) {
        if (!after.has(id)) {
          log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op: "delete", path: [rec.key], old: rec.val });
        }
      }
      return;
    }
    const before = new Map(prev.items.map((item) => [JSON.stringify(item), item]));
    const after = new Map(snap.items.map((item) => [JSON.stringify(item), item]));
    for (const [id, item] of after) {
      if (!before.has(id)) log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op: "insert", v: item });
    }
    for (const [id, item] of before) {
      if (!after.has(id)) log.add("obj.mut", "reconstructed", { lane: 0, fr, loc, oid, op: "delete", old: item });
    }
  }

  async function trackCollection(objectId, className, loc, fr, stableKey) {
    const snap = await collectionValues(objectId, className);
    if (!snap) return null;
    if (stableKey && stableOids.has(stableKey)) oids.set(objectId, stableOids.get(stableKey));
    if (!oids.has(objectId)) {
      const oid = nextOid++;
      oids.set(objectId, oid);
      if (stableKey) stableOids.set(stableKey, oid);
      log.add("obj.new", "reconstructed", {
        lane: 0, fr, loc, oid, gen: 1,
        type: { name: className, kind: snap.kind },
        snap: collectionSnap(snap),
      });
      arraySnap.set(oid, snap);
      return oid;
    }
    const oid = oids.get(objectId);
    const prev = arraySnap.get(oid);
    if (prev && JSON.stringify(prev) !== JSON.stringify(snap)) emitCollectionDiff(oid, loc, fr, prev, snap);
    arraySnap.set(oid, snap);
    return oid;
  }

  async function emitScopes(frame, fr) {
    const loc = locOf(frame);
    if (!fr) return;
    for (const scope of frame.scopeChain || []) {
      if (scope.type === "global" || scope.type === "module") continue;
      const scopeName = scope.type === "block" ? "local" : (scope.type === "closure" ? "nonlocal" : "local");
      const ps = await props(scope.object?.objectId);
      for (const p of ps) {
        if (!p.value || p.configurable === false && p.name.startsWith("arguments")) continue;
        if (WRAPPER_BINDINGS.has(p.name)) continue;
        if ((p.value.className === "Map" || p.value.className === "Set") && p.value.objectId) {
          const oid = await trackCollection(p.value.objectId, p.value.className, loc, fr, `${fr}:${p.name}`);
          log.add("var.set", "reconstructed", {
            lane: 0, fr, loc, scope: scopeName, name: p.name, v: oid ? { t: "ref", oid } : encRemote(p.value, oids),
          });
        } else if (p.value.subtype === "array" && p.value.objectId) {
          const oid = await trackArray(p.value.objectId, loc, fr, `${fr}:${p.name}`);
          log.add("var.set", "reconstructed", {
            lane: 0, fr, loc, scope: scopeName, name: p.name, v: oid ? { t: "ref", oid } : encRemote(p.value, oids),
          });
        } else {
          log.add("var.set", "reconstructed", {
            lane: 0, fr, loc, scope: scopeName, name: p.name, v: encRemote(p.value, oids),
          });
        }
      }
    }
  }

  async function argList(frame) {
    const args = [];
    for (const scope of frame.scopeChain || []) {
      if (scope.type !== "local" && scope.type !== "closure") continue;
      const ps = await props(scope.object?.objectId);
      for (const p of ps) {
        if (!p.value) continue;
        if (WRAPPER_BINDINGS.has(p.name)) continue;
        args.push({ name: p.name, v: encRemote(p.value, oids) });
        if (args.length >= 16) return args;
      }
      if (args.length) break;
    }
    return args;
  }

  // Drive the program.
  try {
    // First pause is at the first statement (--inspect-brk).
    dbg("waiting first pause");
    let paused = await nextPause();
    dbg("first pause", paused && paused.reason, String((paused.callFrames||[]).length));
    while (paused) {
      steps++;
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
        if (f.returnValue) pendingReturn.set(stemOf(f), encRemote(f.returnValue, oids));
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
            v = encRemote(raw.returnValue, oids);
          } else if (pendingReturn.has(keyStem(key))) {
            v = pendingReturn.get(keyStem(key));
          } else if (uncaught && lastException) {
            how = "throw";
            v = { t: "opaque", type: lastException.type };
          }
          if (fr) {
            log.add("frame.exit", "observed", { lane: 0, fr, how, v });
          }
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
          const args = await argList(frame);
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
        dbg("resume and leave");
        await cdp.send("Debugger.resume");
        break;
      }

      try {
        paused = await nextPause(15000);
      } catch {
        paused = null;
      }
    }
  } catch (err) {
    log.add("diag", "observed", {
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
  const exited = await Promise.race([
    childExit,
    delay(8000).then(() => { try { child.kill(); } catch {} return { code: child.exitCode, signal: "timeout" }; }),
  ]);
  dbg("child exited", JSON.stringify(exited));
  log.add("lane.end", "observed", { lane: 0 });
  const code = exited.code == null ? (exited.signal ? 1 : 0) : exited.code;
  if (code !== 0 && outcome === "return") {
    // A non-zero exit without an uncaught exception is still a completed run.
    outcome = "return";
  }
  if (uncaught) outcome = "exception";
  const hasGap = log.events.some((e) => e.k === "gap");
  log.add("session.end", "observed", {
    outcome,
    complete: !hasGap,
    events: log.events.length + 1,
    dropped: 0,
  });
  log.save(opts.out);
  process.exit(code);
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
