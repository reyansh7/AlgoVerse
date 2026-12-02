// src/schema.ts
var TRACE_VERSION_V01 = "0.1";
var TRACE_VERSION_V02 = "0.2";
var TRACE_VERSION = TRACE_VERSION_V02;
var TRACE_VERSIONS = [TRACE_VERSION_V01, TRACE_VERSION_V02];

// src/events.ts
var TRACE_EVENT_TYPES = [
  "assign",
  "write",
  "compare",
  "swap",
  "call",
  "return",
  "line",
  "highlight",
  "node",
  "edge",
  "link",
  "focus",
  "struct"
];
var TRACE_V02_EVENT_TYPES = [
  "node",
  "edge",
  "link",
  "focus",
  "struct"
];

// src/reduce.ts
function emptyHighlights(sorted = []) {
  return {
    nodes: [],
    edges: [],
    indices: [],
    indexKinds: {},
    sorted: [...sorted]
  };
}
function cloneInitialStructures(initial) {
  const out = {};
  if (Array.isArray(initial.array)) out.array = [...initial.array];
  if (Array.isArray(initial.stack)) out.stack = [...initial.stack];
  if (Array.isArray(initial.queue)) out.queue = [...initial.queue];
  if (Array.isArray(initial.heap)) out.heap = [...initial.heap];
  if (Array.isArray(initial.output)) out.output = [...initial.output];
  if (initial.map && typeof initial.map === "object") {
    out.map = { ...initial.map };
  }
  if (initial.table && Array.isArray(initial.table)) {
    out.table = initial.table.map((row) => [...row]);
  }
  if (initial.list && typeof initial.list === "object") {
    const list = initial.list;
    out.list = {
      head: list.head ?? null,
      nodes: (list.nodes ?? []).map((n) => ({ ...n }))
    };
  }
  if (initial.tree && typeof initial.tree === "object") {
    const tree = initial.tree;
    out.tree = {
      root: tree.root ?? null,
      nodes: (tree.nodes ?? []).map((n) => ({ ...n }))
    };
  }
  if (initial.trie && typeof initial.trie === "object") {
    const trie = initial.trie;
    out.trie = {
      root: trie.root,
      nodes: (trie.nodes ?? []).map((n) => ({ ...n }))
    };
  }
  if (initial.graph && typeof initial.graph === "object") {
    const g = initial.graph;
    out.graph = {
      directed: g.directed,
      nodes: (g.nodes ?? []).map((n) => ({ ...n })),
      edges: (g.edges ?? []).map((e) => ({ ...e }))
    };
  }
  if (!out.array && initial.array === void 0 && Object.keys(out).length === 0) {
    out.array = [];
  }
  return out;
}
function createMutableFrame(doc) {
  return {
    line: 0,
    variables: {},
    structures: cloneInitialStructures(doc.metadata.initial),
    highlights: emptyHighlights(),
    links: {},
    operation: "init",
    description: "",
    callStack: []
  };
}
function cloneStructures(structures) {
  const out = { ...structures };
  if (structures.array) out.array = [...structures.array];
  if (structures.stack) out.stack = [...structures.stack];
  if (structures.queue) out.queue = [...structures.queue];
  if (structures.heap) out.heap = [...structures.heap];
  if (structures.map) out.map = { ...structures.map };
  if (structures.table) out.table = structures.table.map((r) => [...r]);
  if (structures.list) {
    out.list = {
      head: structures.list.head,
      nodes: structures.list.nodes.map((n) => ({ ...n }))
    };
  }
  if (structures.tree) {
    out.tree = {
      root: structures.tree.root,
      nodes: structures.tree.nodes.map((n) => ({ ...n }))
    };
  }
  if (structures.trie) {
    out.trie = {
      root: structures.trie.root,
      nodes: structures.trie.nodes.map((n) => ({ ...n }))
    };
  }
  if (structures.graph) {
    out.graph = {
      directed: structures.graph.directed,
      nodes: structures.graph.nodes.map((n) => ({ ...n })),
      edges: structures.graph.edges.map((e) => ({ ...e }))
    };
  }
  return out;
}
function cloneFrame(frame, step, algorithm) {
  return {
    step,
    line: frame.line,
    algorithm,
    variables: { ...frame.variables },
    structures: cloneStructures(frame.structures),
    highlights: {
      nodes: [...frame.highlights.nodes],
      edges: [...frame.highlights.edges],
      indices: [...frame.highlights.indices],
      indexKinds: { ...frame.highlights.indexKinds ?? {} },
      sorted: [...frame.highlights.sorted ?? []]
    },
    focus: frame.focus ? { ...frame.focus } : void 0,
    links: { ...frame.links },
    operation: frame.operation,
    description: frame.description,
    callStack: [...frame.callStack]
  };
}
function parseKinds(kinds) {
  const out = {};
  if (!kinds) return out;
  for (const [k, v] of Object.entries(kinds)) {
    const i = Number(k);
    if (!Number.isNaN(i)) out[i] = v;
  }
  return out;
}
function ensureGraph(frame) {
  if (!frame.structures.graph) {
    frame.structures.graph = { nodes: [], edges: [], directed: false };
  }
  return frame.structures.graph;
}
function ensureTree(frame, key = "tree") {
  if (!frame.structures[key]) {
    frame.structures[key] = { root: void 0, nodes: [] };
  }
  return frame.structures[key];
}
function applyTraceEvent(frame, event) {
  if (event.line !== void 0) frame.line = event.line;
  if (event.description !== void 0) frame.description = event.description;
  frame.operation = event.type;
  switch (event.type) {
    case "assign": {
      const { name, value } = event.data;
      frame.variables[name] = value;
      break;
    }
    case "write": {
      const { i, value } = event.data;
      const nextStructures = { ...frame.structures };
      for (const key of ["array", "heap"]) {
        const vec = nextStructures[key];
        if (Array.isArray(vec) && i >= 0 && i < vec.length) {
          const next = [...vec];
          next[i] = value;
          nextStructures[key] = next;
        }
      }
      frame.structures = nextStructures;
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: [i],
        indexKinds: { [i]: "write" }
      };
      if (!frame.description) frame.description = `Write ${String(value)} at index ${i}.`;
      break;
    }
    case "compare": {
      const { i, j, values, kinds: dataKinds } = event.data;
      frame.variables.__compare = { i, j, values };
      const isScalarCompare = j === -1;
      const indexKinds = dataKinds ? parseKinds(dataKinds) : isScalarCompare ? { [i]: "comparing" } : { [i]: "comparing", [j]: "comparing" };
      const indices = isScalarCompare ? [i] : Object.keys(indexKinds).map(Number).filter((n) => !Number.isNaN(n));
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: indices.length ? indices : isScalarCompare ? [i] : [i, j],
        indexKinds
      };
      if (!frame.description) {
        const source = frame.structures.heap ?? frame.structures.array;
        const left = values?.[0] ?? source?.[i];
        const right = isScalarCompare ? values?.[1] : values?.[1] ?? source?.[j];
        frame.description = `Compare indices ${i} and ${j}` + (left !== void 0 && right !== void 0 ? ` (${String(left)} vs ${String(right)})` : ".");
      }
      break;
    }
    case "swap": {
      const { i, j } = event.data;
      const nextStructures = { ...frame.structures };
      for (const key of ["array", "heap"]) {
        const vec = nextStructures[key];
        if (Array.isArray(vec) && i >= 0 && j >= 0 && i < vec.length && j < vec.length) {
          const next = [...vec];
          const tmp = next[i];
          next[i] = next[j];
          next[j] = tmp;
          nextStructures[key] = next;
        }
      }
      frame.structures = nextStructures;
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        indices: [i, j],
        indexKinds: { [i]: "swapped", [j]: "swapped" }
      };
      if (!frame.description) frame.description = `Swap indices ${i} and ${j}.`;
      break;
    }
    case "call": {
      frame.callStack.push(event.data.frame);
      frame.variables.__callStack = [...frame.callStack];
      if (event.data.args) {
        for (const [k, v] of Object.entries(event.data.args)) {
          frame.variables[k] = v;
        }
      }
      if (!frame.description) frame.description = `Call ${event.data.frame}`;
      break;
    }
    case "return": {
      const idx = frame.callStack.lastIndexOf(event.data.frame);
      if (idx >= 0) frame.callStack.splice(idx, 1);
      else frame.callStack.pop();
      frame.variables.__callStack = [...frame.callStack];
      if (event.data.value !== void 0) {
        frame.variables.result = event.data.value;
        if (Array.isArray(event.data.value)) {
          frame.structures = {
            ...frame.structures,
            output: [...event.data.value]
          };
        }
      }
      if (!frame.description) {
        frame.description = event.data.value !== void 0 ? `Return from ${event.data.frame}: ${JSON.stringify(event.data.value)}` : `Return from ${event.data.frame}`;
      }
      break;
    }
    case "line": {
      frame.line = event.data.line;
      break;
    }
    case "highlight": {
      const { indices, kinds, sorted, clear, nodes, edges } = event.data;
      if (clear) {
        frame.highlights = emptyHighlights(sorted ?? []);
      } else {
        const indexKinds = parseKinds(kinds);
        const idx = indices ?? Object.keys(indexKinds).map(Number).filter((n) => !Number.isNaN(n));
        frame.highlights = {
          nodes: nodes ? [...nodes] : [],
          edges: edges ? [...edges] : [],
          indices: idx,
          indexKinds,
          sorted: sorted ?? frame.highlights.sorted ?? []
        };
      }
      break;
    }
    case "node": {
      const { op, id, value, parent, structure } = event.data;
      const key = structure === "trie" ? "trie" : "tree";
      const useGraph = structure === "graph" || structure === "list";
      if (useGraph || structure === "graph") {
        const g = ensureGraph(frame);
        if (op === "delete") {
          g.nodes = g.nodes.filter((n) => n.id !== id);
          g.edges = g.edges.filter((e) => e.from !== id && e.to !== id);
        } else {
          const existing = g.nodes.find((n) => n.id === id);
          if (existing) {
            if (value !== void 0) existing.value = value;
          } else {
            g.nodes.push({ id, value });
          }
        }
      } else {
        const t = ensureTree(frame, key);
        if (op === "delete") {
          t.nodes = t.nodes.filter((n) => n.id !== id);
          if (t.root === id) t.root = null;
        } else {
          const existing = t.nodes.find((n) => n.id === id);
          if (existing) {
            if (value !== void 0) existing.value = value;
            if (parent !== void 0) {
            }
          } else {
            t.nodes.push({
              id,
              value,
              left: null,
              right: null
            });
            if (!t.root) t.root = id;
            if (parent) {
              const p = t.nodes.find((n) => n.id === parent);
              if (p) {
                if (!p.left) p.left = id;
                else if (!p.right) p.right = id;
                else {
                  p.children = [...p.children ?? [], id];
                }
              }
            }
          }
        }
      }
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        nodes: [id]
      };
      if (!frame.description) frame.description = `${op} node ${id}`;
      break;
    }
    case "edge": {
      const { op, id, from, to, label, structure } = event.data;
      const g = ensureGraph(frame);
      if (op === "delete") {
        g.edges = g.edges.filter((e) => e.id !== id);
      } else {
        const existing = g.edges.find((e) => e.id === id);
        if (existing) {
          existing.from = from;
          existing.to = to;
          if (label !== void 0) existing.label = label;
        } else {
          g.edges.push({ id, from, to, label });
        }
      }
      if (structure === "tree" || structure === "trie") {
        const t = ensureTree(frame, structure === "trie" ? "trie" : "tree");
        const p = t.nodes.find((n) => n.id === from);
        if (p && op !== "delete") {
          if (!p.left) p.left = to;
          else if (!p.right) p.right = to;
        }
      }
      frame.highlights = {
        ...emptyHighlights(frame.highlights.sorted),
        edges: [id],
        nodes: [from, to]
      };
      if (!frame.description) frame.description = `${op} edge ${id}`;
      break;
    }
    case "link": {
      const { name, from, to } = event.data;
      frame.links[name] = { from: from ?? null, to: to ?? null };
      if (!frame.description) {
        frame.description = `Link ${name}: ${String(from)} \u2192 ${String(to)}`;
      }
      break;
    }
    case "focus": {
      frame.focus = {
        entity: event.data.entity,
        structure: event.data.structure,
        index: event.data.index
      };
      if (typeof event.data.index === "number") {
        frame.highlights = {
          ...emptyHighlights(frame.highlights.sorted),
          indices: [event.data.index],
          indexKinds: { [event.data.index]: "focus" }
        };
      } else if (event.data.entity) {
        frame.highlights = {
          ...emptyHighlights(frame.highlights.sorted),
          nodes: [event.data.entity]
        };
      }
      if (!frame.description) frame.description = "Focus";
      break;
    }
    case "struct": {
      const { name, value } = event.data;
      frame.structures = { ...frame.structures, [name]: value };
      if (!frame.description) frame.description = `Update ${name}`;
      break;
    }
    default: {
      const _exhaustive = event;
      void _exhaustive;
    }
  }
}
function reduceTrace(doc) {
  return reduceTraceDetailed(doc).frames;
}
function reduceTraceDetailed(doc) {
  const frame = createMutableFrame(doc);
  const frames = [];
  const stats = {
    comparisons: 0,
    swaps: 0,
    assignments: 0,
    accesses: 0,
    calls: 0,
    returns: 0,
    maxDepth: 0,
    duration: 0,
    eventCount: doc.events.length
  };
  for (let i = 0; i < doc.events.length; i++) {
    const event = doc.events[i];
    applyTraceEvent(frame, event);
    frames.push(cloneFrame(frame, i, doc.algorithm));
    switch (event.type) {
      case "compare":
        stats.comparisons += 1;
        break;
      case "swap":
        stats.swaps += 1;
        break;
      case "assign":
        stats.assignments += 1;
        break;
      case "write":
        stats.accesses += 1;
        break;
      case "call":
        stats.calls += 1;
        break;
      case "return":
        stats.returns += 1;
        break;
      default:
        break;
    }
    stats.maxDepth = Math.max(stats.maxDepth, frame.callStack.length);
  }
  const firstTs = doc.events[0]?.timestamp;
  const lastTs = doc.events[doc.events.length - 1]?.timestamp;
  if (typeof firstTs === "number" && typeof lastTs === "number") {
    stats.duration = Math.max(0, lastTs - firstTs);
  }
  return { frames, stats };
}

// src/player.ts
var TracePlayer = class {
  constructor() {
    this.doc = null;
    this._frames = [];
    this._index = 0;
  }
  /** Load a validated document and materialize frames. Resets index to 0. */
  load(doc) {
    this.doc = doc;
    this._frames = reduceTrace(doc);
    this._index = 0;
  }
  get document() {
    return this.doc;
  }
  get frames() {
    return this._frames;
  }
  /** Number of frames after reduce (one per event). */
  get length() {
    return this._frames.length;
  }
  /** Current frame index (0-based). */
  get index() {
    return this._index;
  }
  /** Frame at the current index, or null if empty. */
  get current() {
    if (this._frames.length === 0) return null;
    return this._frames[this._index] ?? null;
  }
  /** Alias for {@link current} — public TracePlayer contract. */
  get currentFrame() {
    return this.current;
  }
  /**
   * Frame immediately before the current index (for diff animation).
   * Navigation uses {@link previous}().
   */
  get previousFrame() {
    if (this._index <= 0) return null;
    return this._frames[this._index - 1] ?? null;
  }
  /** Jump to an absolute frame index (clamped). */
  seek(i) {
    if (this._frames.length === 0) {
      this._index = 0;
      return null;
    }
    this._index = Math.max(0, Math.min(i, this._frames.length - 1));
    return this._frames[this._index];
  }
  /** Advance one frame. No-ops at the end. */
  next() {
    return this.step(1);
  }
  /** Step back one frame. No-ops at the start. */
  previous() {
    return this.step(-1);
  }
  /** Step forward (+1) or backward (-1). */
  step(delta = 1) {
    return this.seek(this._index + delta);
  }
  restart() {
    return this.seek(0);
  }
  clear() {
    this.doc = null;
    this._frames = [];
    this._index = 0;
  }
};

// src/serializer.ts
var TraceValidationError = class extends Error {
  constructor(message, path = "") {
    super(path ? `${path}: ${message}` : message);
    this.path = path;
    this.name = "TraceValidationError";
  }
};
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
var STRUCTURE_KEYS = [
  "array",
  "list",
  "stack",
  "queue",
  "map",
  "tree",
  "heap",
  "graph",
  "trie",
  "table",
  "output"
];
function assertEvent(raw, path) {
  if (!isObject(raw)) {
    throw new TraceValidationError(
      "event must be an object \u2014 each events[] item needs type, timestamp, and data",
      path
    );
  }
  const type = raw.type;
  if (typeof type !== "string" || !TRACE_EVENT_TYPES.includes(type)) {
    throw new TraceValidationError(
      `type must be one of: ${TRACE_EVENT_TYPES.join(", ")}`,
      `${path}.type`
    );
  }
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) {
    throw new TraceValidationError(
      "timestamp must be a finite number (emitter clock)",
      `${path}.timestamp`
    );
  }
  if (raw.line !== void 0 && typeof raw.line !== "number") {
    throw new TraceValidationError("optional line must be a number (1-based)", `${path}.line`);
  }
  if (raw.description !== void 0 && typeof raw.description !== "string") {
    throw new TraceValidationError("optional description must be a string", `${path}.description`);
  }
  if (!isObject(raw.data)) {
    throw new TraceValidationError("data must be an object", `${path}.data`);
  }
  const data = raw.data;
  switch (type) {
    case "assign":
      if (typeof data.name !== "string") {
        throw new TraceValidationError(
          "assign requires data.name (string)",
          `${path}.data.name`
        );
      }
      if (!("value" in data)) {
        throw new TraceValidationError("assign requires data.value", `${path}.data.value`);
      }
      break;
    case "write":
      if (typeof data.i !== "number" || !("value" in data)) {
        throw new TraceValidationError(
          "write requires numeric data.i and data.value",
          `${path}.data`
        );
      }
      break;
    case "compare":
    case "swap":
      if (typeof data.i !== "number" || typeof data.j !== "number") {
        throw new TraceValidationError(
          `${type} requires numeric data.i and data.j`,
          `${path}.data`
        );
      }
      break;
    case "call":
    case "return":
      if (typeof data.frame !== "string") {
        throw new TraceValidationError(
          `${type} requires data.frame (string)`,
          `${path}.data.frame`
        );
      }
      break;
    case "line":
      if (typeof data.line !== "number") {
        throw new TraceValidationError(
          "line event requires data.line",
          `${path}.data.line`
        );
      }
      break;
    case "highlight":
      break;
    case "node":
      if (typeof data.id !== "string" || typeof data.op !== "string") {
        throw new TraceValidationError(
          "node requires data.op and data.id",
          `${path}.data`
        );
      }
      break;
    case "edge":
      if (typeof data.id !== "string" || typeof data.op !== "string" || typeof data.from !== "string" || typeof data.to !== "string") {
        throw new TraceValidationError(
          "edge requires data.op, data.id, data.from, data.to",
          `${path}.data`
        );
      }
      break;
    case "link":
      if (typeof data.name !== "string") {
        throw new TraceValidationError("link requires data.name", `${path}.data.name`);
      }
      break;
    case "focus":
      break;
    case "struct":
      if (typeof data.name !== "string" || !("value" in data)) {
        throw new TraceValidationError(
          "struct requires data.name and data.value",
          `${path}.data`
        );
      }
      break;
  }
  return raw;
}
function hasBootstrap(initial, version) {
  if (version === "0.1") {
    return Array.isArray(initial.array);
  }
  return STRUCTURE_KEYS.some((k) => initial[k] !== void 0);
}
function validateTrace(raw) {
  if (!isObject(raw)) {
    throw new TraceValidationError(
      "trace must be a JSON object with version, language, algorithm, metadata, and events"
    );
  }
  const version = raw.version;
  if (typeof version !== "string" || !TRACE_VERSIONS.includes(version)) {
    throw new TraceValidationError(
      `version must be one of ${TRACE_VERSIONS.join(", ")} (got ${JSON.stringify(version)}) \u2014 see docs/TRACE_IR.md`,
      "version"
    );
  }
  const ver = version;
  if (typeof raw.language !== "string" || !raw.language) {
    throw new TraceValidationError(
      "language must be a non-empty string (metadata only; renderers ignore it)",
      "language"
    );
  }
  if (typeof raw.algorithm !== "string" || !raw.algorithm) {
    throw new TraceValidationError(
      'algorithm must be a non-empty string id, e.g. "bubble_sort"',
      "algorithm"
    );
  }
  if (!Array.isArray(raw.events)) {
    throw new TraceValidationError("events must be an array of Trace events", "events");
  }
  const events = raw.events.map((e, i) => assertEvent(e, `events[${i}]`));
  const meta = isObject(raw.metadata) ? raw.metadata : void 0;
  const initial = meta && isObject(meta.initial) ? meta.initial : void 0;
  if (!initial || !hasBootstrap(initial, ver)) {
    throw new TraceValidationError(
      ver === "0.1" ? "v0.1 requires metadata.initial.array \u2014 see docs/TRACE.md" : "v0.2 requires metadata.initial with at least one structure key (array|list|stack|queue|map|tree|heap|graph|trie|table) \u2014 see docs/TRACE_IR.md",
      "metadata.initial"
    );
  }
  const doc = {
    version: ver,
    language: raw.language,
    algorithm: raw.algorithm,
    metadata: meta,
    events
  };
  if (isObject(raw.source)) {
    const locationsRaw = raw.source.locations;
    const locations = Array.isArray(locationsRaw) ? locationsRaw.filter(isObject).map((loc) => ({
      path: typeof loc.path === "string" ? loc.path : void 0,
      line: typeof loc.line === "number" ? loc.line : void 0,
      column: typeof loc.column === "number" ? loc.column : void 0,
      endLine: typeof loc.endLine === "number" ? loc.endLine : void 0,
      endColumn: typeof loc.endColumn === "number" ? loc.endColumn : void 0
    })) : void 0;
    doc.source = {
      path: typeof raw.source.path === "string" ? raw.source.path : void 0,
      code: typeof raw.source.code === "string" ? raw.source.code : void 0,
      locations
    };
  }
  if (isObject(raw.runtime)) {
    doc.runtime = {
      name: typeof raw.runtime.name === "string" ? raw.runtime.name : void 0,
      version: typeof raw.runtime.version === "string" ? raw.runtime.version : void 0
    };
  }
  return doc;
}
function parseTrace(json) {
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    throw new TraceValidationError(
      `invalid JSON: ${e instanceof Error ? e.message : String(e)} \u2014 expected a TraceDocument object`
    );
  }
  return validateTrace(raw);
}
function serializeTrace(doc, pretty = true) {
  return pretty ? JSON.stringify(doc, null, 2) : JSON.stringify(doc);
}

// src/recorder.ts
var TraceRecorder = class {
  constructor(opts) {
    this.events = [];
    this.t = 0;
    this.algorithm = opts.algorithm;
    this.language = opts.language ?? "typescript";
    this.source = opts.source;
    this.runtime = opts.runtime;
    this.version = opts.version ?? TRACE_VERSION_V01;
    this.metadata = opts.metadata;
  }
  nextTs() {
    this.t += 1;
    return this.t;
  }
  assign(name, value, opts) {
    this.events.push({
      type: "assign",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { name, value }
    });
    return this;
  }
  write(i, value, opts) {
    this.events.push({
      type: "write",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, value, phase: opts?.phase }
    });
    return this;
  }
  compare(i, j, opts) {
    this.events.push({
      type: "compare",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, j, values: opts?.values, kinds: opts?.kinds, phase: opts?.phase }
    });
    return this;
  }
  swap(i, j, opts) {
    this.events.push({
      type: "swap",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, j, phase: opts?.phase }
    });
    return this;
  }
  call(frame, opts) {
    this.events.push({
      type: "call",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { frame, args: opts?.args, phase: opts?.phase }
    });
    return this;
  }
  return(frame, opts) {
    this.events.push({
      type: "return",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { frame, value: opts?.value, phase: opts?.phase }
    });
    return this;
  }
  line(line, opts) {
    this.events.push({
      type: "line",
      timestamp: this.nextTs(),
      line,
      description: opts?.description,
      data: { line }
    });
    return this;
  }
  highlight(opts) {
    this.events.push({
      type: "highlight",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        indices: opts.indices,
        kinds: opts.kinds,
        sorted: opts.sorted,
        clear: opts.clear,
        nodes: opts.nodes,
        edges: opts.edges,
        phase: opts.phase
      }
    });
    return this;
  }
  node(opts) {
    this.events.push({
      type: "node",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        op: opts.op,
        id: opts.id,
        structure: opts.structure,
        value: opts.value,
        parent: opts.parent,
        phase: opts.phase
      }
    });
    return this;
  }
  edge(opts) {
    this.events.push({
      type: "edge",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        op: opts.op,
        id: opts.id,
        from: opts.from,
        to: opts.to,
        structure: opts.structure,
        label: opts.label,
        phase: opts.phase
      }
    });
    return this;
  }
  link(opts) {
    this.events.push({
      type: "link",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        name: opts.name,
        from: opts.from,
        to: opts.to,
        phase: opts.phase
      }
    });
    return this;
  }
  focus(opts) {
    this.events.push({
      type: "focus",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        entity: opts.entity,
        structure: opts.structure,
        index: opts.index,
        phase: opts.phase
      }
    });
    return this;
  }
  struct(name, value, opts) {
    this.events.push({
      type: "struct",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { name, value, phase: opts?.phase }
    });
    return this;
  }
  toDocument() {
    return {
      version: this.version,
      language: this.language,
      algorithm: this.algorithm,
      source: this.source,
      runtime: this.runtime,
      metadata: this.metadata,
      events: [...this.events]
    };
  }
  toJSON(pretty = true) {
    return serializeTrace(this.toDocument(), pretty);
  }
  getEvents() {
    return [...this.events];
  }
};
export {
  TRACE_EVENT_TYPES,
  TRACE_V02_EVENT_TYPES,
  TRACE_VERSION,
  TRACE_VERSIONS,
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TracePlayer,
  TraceRecorder,
  TraceValidationError,
  applyTraceEvent,
  parseTrace,
  reduceTrace,
  reduceTraceDetailed,
  serializeTrace,
  validateTrace
};
//# sourceMappingURL=index.js.map