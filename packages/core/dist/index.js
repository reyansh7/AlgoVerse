// src/errors.ts
var AlgoVerseError = class extends Error {
  constructor(message, code = "ALGOVERSE") {
    super(message);
    this.name = "AlgoVerseError";
    this.code = code;
  }
};
var ExecutionError = class extends AlgoVerseError {
  constructor(message) {
    super(message, "EXECUTION");
    this.name = "ExecutionError";
  }
};
var VisualizationError = class extends AlgoVerseError {
  constructor(message) {
    super(message, "VISUALIZATION");
    this.name = "VisualizationError";
  }
};
var AnimationError = class extends AlgoVerseError {
  constructor(message) {
    super(message, "ANIMATION");
    this.name = "AnimationError";
  }
};
var RendererError = class extends AlgoVerseError {
  constructor(message) {
    super(message, "RENDERER");
    this.name = "RendererError";
  }
};
var ConfigurationError = class extends AlgoVerseError {
  constructor(message) {
    super(message, "CONFIGURATION");
    this.name = "ConfigurationError";
  }
};
var ValidationError = class extends AlgoVerseError {
  constructor(message, path = "") {
    super(path ? `${path}: ${message}` : message, "VALIDATION");
    this.path = path;
    this.name = "ValidationError";
  }
};

// src/swap.ts
function detectPairSwap(prev, next, eq = (a, b) => a === b) {
  if (!prev || !next || prev.length !== next.length) return null;
  const diffs = [];
  for (let i = 0; i < prev.length; i++) {
    if (!eq(prev[i], next[i])) diffs.push(i);
  }
  if (diffs.length !== 2) return null;
  const [a, b] = diffs;
  if (eq(prev[a], next[b]) && eq(prev[b], next[a])) {
    return [a, b];
  }
  return null;
}
function swapIdentities(ids, swap) {
  if (!swap) return ids.slice();
  const next = ids.slice();
  const [a, b] = swap;
  const tmp = next[a];
  next[a] = next[b];
  next[b] = tmp;
  return next;
}
function freshIdentities(n, prefix = "e") {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
}

// src/stats.ts
var EMPTY_STATS = {
  comparisons: 0,
  swaps: 0,
  assignments: 0,
  accesses: 0,
  calls: 0,
  returns: 0,
  maxDepth: 0,
  duration: 0,
  eventCount: 0
};
function emptyStats() {
  return { ...EMPTY_STATS };
}

// src/plugins.ts
var algorithms = /* @__PURE__ */ new Map();
var visualizers = /* @__PURE__ */ new Map();
var themes = /* @__PURE__ */ new Map();
var renderers = /* @__PURE__ */ new Map();
function defineAlgorithm(spec) {
  if (!spec.id) throw new ConfigurationError("defineAlgorithm requires id");
  registerAlgorithm(spec);
  return spec;
}
function registerAlgorithm(spec) {
  algorithms.set(spec.id, spec);
}
function registerVisualizer(id, fn) {
  visualizers.set(id, fn);
}
function registerTheme(id, tokens) {
  themes.set(id, tokens);
}
function registerRenderer(plugin) {
  renderers.set(plugin.id, plugin);
}
function getAlgorithm(id) {
  return algorithms.get(id);
}
function getTheme(id) {
  return themes.get(id);
}
function getRenderer(id) {
  return renderers.get(id);
}
function listAlgorithms() {
  return [...algorithms.values()];
}

// src/theme.ts
var darkHighlights = {
  comparing: "#fb923c",
  swapped: "#2ee6a6",
  selected: "#fbbf24",
  sorted: "#34d399",
  pivot: "#c084fc",
  found: "#34d399",
  current: "#60a5fa",
  searching: "#60a5fa",
  left: "#60a5fa",
  right: "#60a5fa",
  merged: "#34d399",
  minimum: "#fbbf24",
  active: "#60a5fa",
  visited: "#34d399",
  write: "#2ee6a6",
  focus: "#60a5fa"
};
var THEMES = {
  dark: {
    name: "dark",
    highlights: darkHighlights,
    defaultBar: "#3a4a63",
    stage: "#0b1220",
    text: "#e8eef7",
    muted: "#94a3b8"
  },
  light: {
    name: "light",
    highlights: {
      ...darkHighlights,
      swapped: "#0d9488",
      sorted: "#059669",
      current: "#2563eb"
    },
    defaultBar: "#cbd5e1",
    stage: "#f8fafc",
    text: "#0f172a",
    muted: "#64748b"
  },
  "high-contrast": {
    name: "high-contrast",
    highlights: {
      comparing: "#ffb000",
      swapped: "#00ff88",
      selected: "#ffff00",
      sorted: "#00ff88",
      pivot: "#ff66ff",
      found: "#00ff88",
      current: "#66ccff",
      searching: "#66ccff",
      left: "#66ccff",
      right: "#66ccff",
      merged: "#00ff88",
      minimum: "#ffff00",
      active: "#66ccff",
      visited: "#00ff88",
      write: "#00ff88",
      focus: "#66ccff"
    },
    defaultBar: "#666666",
    stage: "#000000",
    text: "#ffffff",
    muted: "#dddddd"
  },
  "color-blind": {
    name: "color-blind",
    highlights: {
      comparing: "#e69f00",
      swapped: "#56b4e9",
      selected: "#f0e442",
      sorted: "#009e73",
      pivot: "#cc79a7",
      found: "#009e73",
      current: "#0072b2",
      searching: "#0072b2",
      left: "#0072b2",
      right: "#0072b2",
      merged: "#009e73",
      minimum: "#f0e442",
      active: "#0072b2",
      visited: "#009e73",
      write: "#56b4e9",
      focus: "#0072b2"
    },
    defaultBar: "#999999",
    stage: "#0b1220",
    text: "#e8eef7",
    muted: "#94a3b8"
  }
};
var DEFAULT_THEME = "dark";
function getTheme2(name = DEFAULT_THEME) {
  return THEMES[name] ?? THEMES.dark;
}

// src/animation/diff.ts
function arraySwapHint(prev, curr) {
  return detectPairSwap(prev, curr);
}
function vectorSwapHint(prev, curr) {
  if (curr.operation === "swap" && curr.highlights.indices.length === 2) {
    const [a, b] = curr.highlights.indices;
    return [a, b];
  }
  return arraySwapHint(prev?.structures.array, curr.structures.array) ?? arraySwapHint(prev?.structures.heap, curr.structures.heap);
}
function entityIdsFromStructures(s) {
  const ids = /* @__PURE__ */ new Set();
  if (!s) return ids;
  if (s.graph) {
    for (const n of s.graph.nodes) ids.add(n.id);
    for (const e of s.graph.edges) ids.add(e.id);
  }
  if (s.linkedList) {
    for (const n of s.linkedList.nodes) ids.add(n.id);
  }
  return ids;
}
function focusFromState(curr) {
  const nodes = curr.highlights.nodes;
  if (nodes.length === 1) {
    return { entity: nodes[0], structure: curr.structures.graph ? "graph" : "tree" };
  }
  const indices = curr.highlights.indices;
  if (indices.length >= 1 && (curr.operation === "focus" || curr.operation === "compare" || curr.operation === "swap")) {
    const structure = curr.presentation?.primaryStructure === "heap" && curr.structures.heap ? "heap" : curr.structures.heap && !curr.structures.array ? "heap" : curr.structures.array ? "array" : curr.structures.heap ? "heap" : void 0;
    return { index: indices[0], structure };
  }
  if (typeof curr.variables.__focus === "string") {
    return { entity: curr.variables.__focus };
  }
  return null;
}
function diffStates(prev, curr) {
  if (!curr) return null;
  const previousHighlights = prev?.highlights ?? {
    nodes: [],
    edges: [],
    indices: []
  };
  const variableChanges = [];
  const prevVars = prev?.variables ?? {};
  for (const key of /* @__PURE__ */ new Set([
    ...Object.keys(prevVars),
    ...Object.keys(curr.variables)
  ])) {
    if (JSON.stringify(prevVars[key]) !== JSON.stringify(curr.variables[key])) {
      variableChanges.push(key);
    }
  }
  const structureKeysChanged = Object.keys(curr.structures).filter((key) => {
    return JSON.stringify(prev?.structures[key]) !== JSON.stringify(curr.structures[key]);
  });
  const prevIds = entityIdsFromStructures(prev?.structures);
  const currIds = entityIdsFromStructures(curr.structures);
  const createdEntityIds = [];
  const deletedEntityIds = [];
  for (const id of currIds) {
    if (!prevIds.has(id)) createdEntityIds.push(id);
  }
  for (const id of prevIds) {
    if (!currIds.has(id)) deletedEntityIds.push(id);
  }
  return {
    stepFrom: prev?.step ?? -1,
    stepTo: curr.step,
    operation: curr.operation,
    description: curr.description,
    highlights: curr.highlights,
    previousHighlights,
    variableChanges,
    structureKeysChanged,
    arrayChanged: structureKeysChanged.includes("array") || structureKeysChanged.includes("heap"),
    swappedIndices: vectorSwapHint(prev, curr),
    createdEntityIds,
    deletedEntityIds,
    focus: focusFromState(curr)
  };
}

// src/animation/orchestrator.ts
var EMPTY = {
  phases: [],
  pulseIndices: [],
  pulseNodes: [],
  pulseEdges: [],
  swap: null,
  createIds: [],
  deleteIds: [],
  structureKeysChanged: [],
  focus: null,
  emphasizeOperation: "",
  highlightOnly: true
};
function defaultPhases(plan) {
  if (plan.swap) {
    return [
      { id: "anticipate", weight: 0.15 },
      { id: "highlight", weight: 0.2 },
      { id: "action", weight: 0.45 },
      { id: "settle", weight: 0.2 }
    ];
  }
  if (plan.createIds.length || plan.deleteIds.length) {
    return [
      { id: "anticipate", weight: 0.1 },
      { id: "action", weight: 0.55 },
      { id: "settle", weight: 0.35 }
    ];
  }
  if (plan.structureKeysChanged.length > 0 && !plan.highlightOnly) {
    return [
      { id: "highlight", weight: 0.25 },
      { id: "action", weight: 0.5 },
      { id: "settle", weight: 0.25 }
    ];
  }
  if (plan.pulseIndices.length || plan.pulseNodes.length || plan.pulseEdges.length) {
    return [
      { id: "highlight", weight: 0.7 },
      { id: "settle", weight: 0.3 }
    ];
  }
  return [{ id: "settle", weight: 1 }];
}
function planAnimation(diff) {
  if (!diff) return { ...EMPTY };
  const highlightOnly = !diff.arrayChanged && !diff.swappedIndices && diff.structureKeysChanged.length === 0 && (diff.operation === "compare" || diff.operation === "highlight" || diff.operation === "focus" || diff.operation === "line");
  const base = {
    pulseIndices: [...diff.highlights.indices],
    pulseNodes: [...diff.highlights.nodes],
    pulseEdges: [...diff.highlights.edges],
    swap: diff.swappedIndices,
    createIds: [...diff.createdEntityIds],
    deleteIds: [...diff.deletedEntityIds],
    structureKeysChanged: diff.structureKeysChanged.map(String),
    focus: diff.focus,
    emphasizeOperation: diff.operation,
    highlightOnly
  };
  return {
    ...base,
    phases: defaultPhases(base)
  };
}
function planPhaseWeight(plan) {
  return plan.phases.reduce((s, p) => s + p.weight, 0) || 1;
}
function phaseDurationSec(plan, phaseId, stepBudget) {
  const phase = plan.phases.find((p) => p.id === phaseId);
  if (!phase) return 0;
  return phase.weight / planPhaseWeight(plan) * stepBudget;
}

// src/scheduler.ts
var BASE_STEP_MS = 900;
function stepIntervalMs(speed) {
  if (!Number.isFinite(speed) || speed <= 0) return BASE_STEP_MS;
  const s = Math.min(speed, 32);
  return Math.max(16, BASE_STEP_MS / s);
}
function clampStep(step, length) {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(step, length - 1));
}
export {
  AlgoVerseError,
  AnimationError,
  BASE_STEP_MS,
  ConfigurationError,
  DEFAULT_THEME,
  EMPTY_STATS,
  ExecutionError,
  RendererError,
  THEMES,
  ValidationError,
  VisualizationError,
  clampStep,
  defineAlgorithm,
  detectPairSwap,
  diffStates,
  emptyStats,
  freshIdentities,
  getAlgorithm,
  getTheme as getRegisteredTheme,
  getRenderer,
  getTheme2 as getTheme,
  listAlgorithms,
  phaseDurationSec,
  planAnimation,
  planPhaseWeight,
  registerAlgorithm,
  registerRenderer,
  registerTheme,
  registerVisualizer,
  stepIntervalMs,
  swapIdentities
};
//# sourceMappingURL=index.js.map