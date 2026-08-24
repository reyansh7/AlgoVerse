/**
 * Embedded Trace Player — vanilla DOM renderer over @algoverse/trace.
 */
import { reduceTrace } from "@algoverse/trace";
import { detectPairSwap as detectSwap } from "@algoverse/core";

const EVENT_TITLES = {
  compare: "Compare",
  swap: "Swap",
  write: "Write",
  assign: "Assign",
  call: "Enter",
  return: "Return",
  line: "Line",
  highlight: "Highlight",
  focus: "Focus",
  struct: "Structure",
};

const KIND_COLORS = {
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
  focus: "#60a5fa",
};

const DEFAULT_BAR = "#3a4a63";
const BASE_MS = 900;
const GAP = 6;
const CELL_W = 42;
const SLOT = CELL_W + GAP;
const TRACK_H = 200;
const HEAP_W = 640;
const HEAP_H = 320;
const HEAP_R = 22;

/** Escape untrusted trace strings before interpolating into HTML/SVG. */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clearChildren(el) {
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
}

function appendTextEl(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.appendChild(node);
  return node;
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function emptyFrame(algorithm, initial) {
  const structures = {};
  if (Array.isArray(initial?.array)) structures.array = clone(initial.array);
  if (Array.isArray(initial?.heap)) structures.heap = clone(initial.heap);
  if (Array.isArray(initial?.stack)) structures.stack = clone(initial.stack);
  if (Array.isArray(initial?.queue)) structures.queue = clone(initial.queue);
  if (Array.isArray(initial?.output)) structures.output = clone(initial.output);
  if (initial?.graph && typeof initial.graph === "object") {
    structures.graph = clone(initial.graph);
  }
  if (initial?.tree && typeof initial.tree === "object") {
    structures.tree = clone(initial.tree);
  }
  if (initial?.list && typeof initial.list === "object") {
    structures.list = clone(initial.list);
  }
  // Only invent an empty array when no other structure is present.
  if (
    !structures.array &&
    !structures.heap &&
    !structures.graph &&
    !structures.tree &&
    !structures.list &&
    !structures.queue &&
    !structures.stack
  ) {
    structures.array = [];
  }
  return {
    step: -1,
    line: 0,
    algorithm,
    variables: {},
    structures,
    highlights: { indices: [], indexKinds: {}, sorted: [], nodes: [], edges: [] },
    links: {},
    operation: "init",
    description: "",
    callStack: [],
  };
}

function parseKinds(kinds) {
  const out = {};
  if (!kinds || typeof kinds !== "object") return out;
  for (const [k, v] of Object.entries(kinds)) {
    const i = Number(k);
    if (!Number.isNaN(i)) out[i] = v;
  }
  return out;
}

/** Apply index mutation to every dense vector of sufficient length. */
function mutateVectors(structures, i, j, mode, value) {
  for (const key of ["array", "heap"]) {
    const vec = structures[key];
    if (!Array.isArray(vec)) continue;
    if (mode === "write") {
      if (i >= 0 && i < vec.length) vec[i] = value;
    } else if (mode === "swap") {
      if (i >= 0 && j >= 0 && i < vec.length && j < vec.length) {
        const tmp = vec[i];
        vec[i] = vec[j];
        vec[j] = tmp;
      }
    }
  }
}

function applyEvent(frame, event) {
  const f = clone(frame);
  f.operation = event.type;
  if (typeof event.line === "number") f.line = event.line;
  if (typeof event.description === "string") f.description = event.description;
  else f.description = "";

  const d = event.data || {};
  switch (event.type) {
    case "assign":
      f.variables[d.name] = d.value;
      break;
    case "write": {
      const i = Number(d.i);
      mutateVectors(f.structures, i, null, "write", d.value);
      f.highlights.indexKinds = { [i]: "write" };
      f.highlights.indices = Number.isInteger(i) ? [i] : [];
      if (!f.description) f.description = `Write ${String(d.value)} at [${i}]`;
      break;
    }
    case "compare": {
      f.variables.__compare = [d.i, d.j];
      const kinds = d.kinds
        ? parseKinds(d.kinds)
        : { [d.i]: "comparing", [d.j]: "comparing" };
      f.highlights.indexKinds = kinds;
      f.highlights.indices =
        Object.keys(kinds).map(Number).filter((n) => !Number.isNaN(n));
      if (!f.highlights.indices.length) f.highlights.indices = [d.i, d.j];
      if (!f.description) {
        const vals = d.values;
        f.description =
          vals && vals.length >= 2
            ? `Examined ${vals[0]} at [${d.i}] against ${vals[1]} at [${d.j}]`
            : `Examined [${d.i}] and [${d.j}]`;
      }
      break;
    }
    case "swap": {
      mutateVectors(f.structures, Number(d.i), Number(d.j), "swap");
      f.highlights.indexKinds = { [d.i]: "swapped", [d.j]: "swapped" };
      f.highlights.indices = [d.i, d.j];
      if (!f.description) f.description = `Exchanged [${d.i}] and [${d.j}]`;
      break;
    }
    case "call":
      f.callStack = [...(f.callStack || []), d.frame];
      if (d.args && typeof d.args === "object") {
        for (const [k, v] of Object.entries(d.args)) f.variables[k] = v;
      }
      if (!f.description) f.description = `Enter ${d.frame}`;
      break;
    case "return":
      f.callStack = (f.callStack || []).slice(0, -1);
      if (d.value !== undefined) {
        f.variables.__return = d.value;
        f.variables.result = d.value;
        if (Array.isArray(d.value)) f.structures.output = clone(d.value);
      }
      if (!f.description) f.description = `Return from ${d.frame}`;
      break;
    case "line":
      f.line = d.line;
      break;
    case "highlight":
      if (d.clear) {
        f.highlights = {
          indices: [],
          indexKinds: {},
          sorted: d.sorted || [],
          nodes: [],
          edges: [],
        };
      } else {
        const kinds = parseKinds(d.kinds);
        f.highlights.indexKinds = kinds;
        f.highlights.indices = d.indices || Object.keys(kinds).map(Number);
        if (d.sorted) f.highlights.sorted = d.sorted;
        if (d.nodes) f.highlights.nodes = d.nodes;
        if (d.edges) f.highlights.edges = d.edges;
      }
      break;
    case "struct":
      f.structures[d.name] = clone(d.value);
      break;
    case "focus":
      f.focus = {
        entity: d.entity,
        structure: d.structure,
        index: d.index,
      };
      if (typeof d.index === "number") {
        f.highlights.indexKinds = { [d.index]: "focus" };
        f.highlights.indices = [d.index];
      } else if (d.entity) {
        f.highlights.nodes = [d.entity];
        f.highlights.edges = [];
        f.highlights.indices = [];
        f.highlights.indexKinds = {};
      }
      break;
    case "node":
    case "edge":
    case "link": {
      // Entity-structure mutations (tree / graph / list / pointers).
      if (event.type === "node") {
        const structure = d.structure || "tree";
        const key =
          structure === "graph" || structure === "list"
            ? structure === "list"
              ? "list"
              : "graph"
            : structure === "trie"
              ? "trie"
              : "tree";
        if (key === "graph" || key === "list") {
          if (!f.structures.graph) f.structures.graph = { nodes: [], edges: [] };
          if (key === "list" && !f.structures.list) {
            f.structures.list = { nodes: [], head: null };
          }
          const g = f.structures.graph;
          if (d.op === "delete") {
            g.nodes = (g.nodes || []).filter((n) => n.id !== d.id);
            g.edges = (g.edges || []).filter(
              (e) => e.from !== d.id && e.to !== d.id,
            );
          } else {
            const existing = (g.nodes || []).find((n) => n.id === d.id);
            if (existing) {
              if (d.value !== undefined) existing.value = d.value;
            } else {
              (g.nodes || (g.nodes = [])).push({ id: d.id, value: d.value });
            }
          }
          if (key === "list") {
            f.structures.list.nodes = g.nodes;
            if (!f.structures.list.head && g.nodes[0]) {
              f.structures.list.head = g.nodes[0].id;
            }
          }
        } else {
          if (!f.structures[key]) f.structures[key] = { root: null, nodes: [] };
          const t = f.structures[key];
          if (d.op === "delete") {
            t.nodes = (t.nodes || []).filter((n) => n.id !== d.id);
            if (t.root === d.id) t.root = null;
          } else {
            const existing = (t.nodes || []).find((n) => n.id === d.id);
            if (existing) {
              if (d.value !== undefined) existing.value = d.value;
            } else {
              (t.nodes || (t.nodes = [])).push({
                id: d.id,
                value: d.value,
                left: null,
                right: null,
              });
              if (!t.root) t.root = d.id;
              if (d.parent) {
                const p = t.nodes.find((n) => n.id === d.parent);
                if (p) {
                  if (!p.left) p.left = d.id;
                  else if (!p.right) p.right = d.id;
                }
              }
            }
          }
        }
        f.highlights.nodes = [d.id];
        if (!f.description) f.description = `${d.op} node ${d.id}`;
      } else if (event.type === "edge") {
        if (!f.structures.graph) f.structures.graph = { nodes: [], edges: [] };
        const g = f.structures.graph;
        if (d.op === "delete") {
          g.edges = (g.edges || []).filter((e) => e.id !== d.id);
        } else {
          const existing = (g.edges || []).find((e) => e.id === d.id);
          if (existing) {
            existing.from = d.from;
            existing.to = d.to;
            if (d.label !== undefined) existing.label = d.label;
          } else {
            (g.edges || (g.edges = [])).push({
              id: d.id,
              from: d.from,
              to: d.to,
              label: d.label,
            });
          }
        }
        if (d.structure === "tree" || d.structure === "trie") {
          const key = d.structure === "trie" ? "trie" : "tree";
          if (!f.structures[key]) f.structures[key] = { root: null, nodes: [] };
          const t = f.structures[key];
          const p = (t.nodes || []).find((n) => n.id === d.from);
          if (p && d.op !== "delete") {
            if (!p.left) p.left = d.to;
            else if (!p.right) p.right = d.to;
          }
        }
        f.highlights.edges = [d.id];
        if (!f.description) {
          f.description = `${d.op} edge ${d.from} → ${d.to}`;
        }
      } else {
        if (!f.links) f.links = {};
        f.links[d.name] = { from: d.from ?? null, to: d.to ?? null };
        if (!f.description) {
          f.description = `Link ${d.name}: ${String(d.from)} → ${String(d.to)}`;
        }
      }
      break;
    }
    default:
      break;
  }
  return f;
}

function unusedLegacyReduceTrace(doc) {
  const initial = doc.metadata?.initial || {};
  let cur = emptyFrame(doc.algorithm, initial);
  const frames = [];
  (doc.events || []).forEach((event, i) => {
    cur = applyEvent(cur, event);
    cur.step = i;
    frames.push(clone(cur));
  });
  return frames;
}

function presentationOf(doc) {
  const p = doc?.metadata?.presentation;
  if (!p || typeof p !== "object") return null;
  return p;
}

function primaryStructure(doc, frame) {
  const p = presentationOf(doc);
  if (p?.primaryStructure && frame.structures[p.primaryStructure] !== undefined) {
    return p.primaryStructure;
  }
  if (Array.isArray(p?.views)) {
    for (const key of p.views) {
      if (frame.structures[key] !== undefined) return key;
    }
  }
  if (frame.structures.graph) return "graph";
  if (frame.structures.heap) return "heap";
  if (frame.structures.tree) return "tree";
  if (frame.structures.list) return "list";
  if (frame.structures.queue && !frame.structures.array) return "queue";
  if (frame.structures.stack && !frame.structures.array) return "stack";
  if (frame.structures.array) return "array";
  return null;
}

function viewsOf(doc, frame) {
  const p = presentationOf(doc);
  if (Array.isArray(p?.views) && p.views.length) return p.views;
  const primary = primaryStructure(doc, frame);
  const views = [];
  if (primary) views.push(primary);
  if (frame.structures.graph && primary !== "graph") views.push("graph");
  if (frame.structures.queue && !views.includes("queue")) views.push("queue");
  if (frame.structures.array && primary !== "array") views.push("array");
  if (frame.structures.output) views.push("output");
  return views;
}

function unusedLegacyDetectSwap(prev, curr) {
  if (!prev || !curr || prev.length !== curr.length) return null;
  const diffs = [];
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diffs.push(i);
  }
  if (diffs.length !== 2) return null;
  const [a, b] = diffs;
  if (prev[a] === curr[b] && prev[b] === curr[a]) return [a, b];
  return null;
}

function titleFor(event) {
  if (!event) return "Ready";
  const phase =
    event.data && typeof event.data.phase === "string"
      ? event.data.phase.trim()
      : "";
  if (phase) return phase;
  if (event.type === "highlight") {
    if (event.data?.clear) return "Clear highlights";
    const kinds = Object.values(event.data?.kinds || {});
    if (kinds.includes("sorted") || (event.data?.sorted || []).length) return "Mark complete";
    if (kinds.includes("visited")) return "Visit";
    if (kinds.includes("write")) return "Update";
    if (kinds.includes("pivot")) return "Pivot";
    if (kinds.includes("minimum")) return "Minimum";
    if (kinds.includes("searching") || kinds.includes("current")) return "Probe";
  }
  if (typeof event.description === "string" && event.description.trim()) {
    const d = event.description.trim();
    const pass = d.match(/^(Pass\s+\d+:\s*[^.—-]{0,36})/i);
    if (pass) return pass[1].trim();
    const named = d.match(
      /^(Divide|Conquer|Merge|Partition|Choose pivot|Pivot fixed|Narrow|Probe|Inspect)[^.]{0,28}/i,
    );
    if (named) return named[0].trim();
  }
  return EVENT_TITLES[event.type] || event.type;
}

function barColor(i, kinds, sorted) {
  const k = kinds?.[i];
  if (k && KIND_COLORS[k]) return KIND_COLORS[k];
  if (sorted?.includes(i)) return KIND_COLORS.sorted;
  return DEFAULT_BAR;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  );
}

function layoutHeap(values) {
  const n = values.length;
  const positions = new Map();
  if (!n) return { positions, edges: [] };
  const maxDepth = Math.floor(Math.log2(n));
  const byDepth = new Map();
  for (let i = 0; i < n; i++) {
    const depth = i === 0 ? 0 : Math.floor(Math.log2(i + 1));
    const row = byDepth.get(depth) || [];
    row.push(i);
    byDepth.set(depth, row);
  }
  const padX = 40;
  const padY = 36;
  const usableW = HEAP_W - padX * 2;
  const usableH = HEAP_H - padY * 2;
  for (const [depth, row] of byDepth) {
    row.forEach((index, col) => {
      const cx =
        row.length <= 1
          ? HEAP_W / 2
          : padX + (col / Math.max(row.length - 1, 1)) * usableW;
      const cy =
        maxDepth === 0
          ? padY + usableH * 0.2
          : padY + (depth / maxDepth) * usableH;
      positions.set(index, { cx, cy });
    });
  }
  const edges = [];
  for (let i = 1; i < n; i++) {
    edges.push({ from: Math.floor((i - 1) / 2), to: i });
  }
  return { positions, edges };
}

const state = {
  doc: null,
  frames: [],
  step: 0,
  playing: false,
  speed: 1,
  timer: null,
  poll: null,
  swapTimers: [],
  cells: new Map(),
  ids: [],
  lastStep: null,
};

function clearSwapTimers() {
  for (const t of state.swapTimers) clearTimeout(t);
  state.swapTimers = [];
}

const $ = (id) => document.getElementById(id);

function nextIds(prevIds, prevArr, nextArr, reset) {
  const n = nextArr.length;
  if (n === 0) return [];
  if (reset || prevIds.length !== n || !prevArr || prevArr.length !== n) {
    return Array.from({ length: n }, (_, i) => `bar-${i}`);
  }
  const swap = detectSwap(prevArr, nextArr);
  if (swap) {
    const ids = prevIds.slice();
    const [a, b] = swap;
    const tmp = ids[a];
    ids[a] = ids[b];
    ids[b] = tmp;
    return ids;
  }
  return prevIds.slice();
}

function heightFor(value, maxV) {
  if (typeof value !== "number") return 56;
  return Math.max((value / maxV) * (TRACK_H - 24), 12);
}

function ensureTrack(n) {
  const bars = $("bars");
  bars.classList.add("bars-track");
  bars.style.width = `${Math.max(n * SLOT - GAP, 0)}px`;
  bars.style.height = `${TRACK_H + 64}px`;
  return bars;
}

function projectGraph(nodes) {
  const xs = nodes.map((n) => Number(n.x ?? 0));
  const ys = nodes.map((n) => Number(n.y ?? 0));
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 1);
  const minY = Math.min(...ys, 0);
  const maxY = Math.max(...ys, 1);
  const pad = 48;
  const W = 640;
  const H = 300;
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  // If every node lacks layout coords, place on a circle.
  const allZero = xs.every((x) => x === 0) && ys.every((y) => y === 0);
  return nodes.map((n, i) => {
    let x = Number(n.x ?? 0);
    let y = Number(n.y ?? 0);
    if (allZero) {
      const a = (i / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2;
      x = Math.cos(a);
      y = Math.sin(a);
    }
    const cx = allZero
      ? W / 2 + x * 110
      : pad + ((x - minX) / spanX) * (W - pad * 2);
    const cy = allZero
      ? H / 2 + y * 90
      : pad + ((y - minY) / spanY) * (H - pad * 2);
    return { ...n, cx, cy };
  });
}

function renderGraph(frame) {
  const panel = $("graph-panel");
  const svg = $("graph-svg");
  if (!panel || !svg) return;
  const graph = frame.structures.graph;
  if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length) {
    panel.hidden = true;
    svg.innerHTML = "";
    return;
  }
  panel.hidden = false;
  $("empty").style.display = "none";

  const hotNodes = new Set(frame.highlights.nodes || []);
  const hotEdges = new Set(frame.highlights.edges || []);
  const visitedRaw = frame.variables.visited;
  const visited = new Set(
    Array.isArray(visitedRaw) ? visitedRaw.map(String) : [],
  );
  const laid = projectGraph(graph.nodes);
  const byId = new Map(laid.map((n) => [n.id, n]));
  const parts = [];

  for (const e of graph.edges || []) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const active = hotEdges.has(e.id);
    parts.push(
      `<line class="graph-edge${active ? " active" : ""}" x1="${a.cx}" y1="${a.cy}" x2="${b.cx}" y2="${b.cy}" />`,
    );
    if (e.label != null && e.label !== "") {
      const mx = (a.cx + b.cx) / 2;
      const my = (a.cy + b.cy) / 2;
      parts.push(
        `<text class="graph-edge-label" x="${mx}" y="${my - 6}" text-anchor="middle">${escapeHtml(e.label)}</text>`,
      );
    }
  }

  for (const n of laid) {
    const label = n.label ?? n.value ?? n.id;
    const active = hotNodes.has(n.id);
    const isVisited = visited.has(n.id);
    parts.push(
      `<g class="graph-node${active ? " active" : ""}${isVisited ? " visited" : ""}" data-id="${escapeHtml(n.id)}">` +
        `<circle cx="${n.cx}" cy="${n.cy}" r="22" />` +
        `<text x="${n.cx}" y="${n.cy + 5}" text-anchor="middle">${escapeHtml(label)}</text>` +
        `</g>`,
    );
  }
  svg.innerHTML = parts.join("");
}

function renderQueue(frame) {
  const panel = $("queue-panel");
  const lane = $("queue-lane");
  if (!panel || !lane) return;
  const queue = frame.structures.queue;
  if (!Array.isArray(queue)) {
    panel.hidden = true;
    clearChildren(lane);
    return;
  }
  panel.hidden = false;
  $("empty").style.display = "none";
  clearChildren(lane);
  if (!queue.length) {
    appendTextEl(lane, "span", "empty", "queue-empty");
    return;
  }
  queue.forEach((item, i) => {
    const div = appendTextEl(
      lane,
      "div",
      String(item),
      i === 0 ? "queue-item head" : "queue-item",
    );
    div.setAttribute("data-item", "");
  });
}

function renderHeap(frame) {
  const panel = $("heap-panel");
  const svg = $("heap-svg");
  const heap = frame.structures.heap || frame.structures.array || [];
  if (!heap.length) {
    panel.hidden = true;
    svg.innerHTML = "";
    return;
  }
  panel.hidden = false;
  const kinds = frame.highlights.indexKinds || {};
  const sorted = frame.highlights.sorted || [];
  const { positions, edges } = layoutHeap(heap);
  const parts = [];
  for (const e of edges) {
    const a = positions.get(e.from);
    const b = positions.get(e.to);
    if (!a || !b) continue;
    const hot = Boolean(kinds[e.from]) || Boolean(kinds[e.to]) || sorted.includes(e.from) || sorted.includes(e.to);
    parts.push(
      `<line class="heap-edge${hot ? " hot" : ""}" x1="${a.cx}" y1="${a.cy}" x2="${b.cx}" y2="${b.cy}" />`,
    );
  }
  heap.forEach((value, index) => {
    const p = positions.get(index);
    if (!p) return;
    const kind = kinds[index];
    const active = Boolean(kind) || sorted.includes(index);
    const fill =
      kind === "comparing"
        ? "rgba(251,146,60,0.35)"
        : kind === "swapped"
          ? "rgba(46,230,166,0.35)"
          : kind === "write"
            ? "rgba(96,165,250,0.35)"
            : sorted.includes(index)
              ? "rgba(52,211,153,0.25)"
              : "rgba(16,24,38,0.9)";
    const stroke =
      kind === "comparing"
        ? "#fb923c"
        : kind === "swapped"
          ? "#2ee6a6"
          : active
            ? "#94a3b8"
            : "rgba(148,163,184,0.35)";
    parts.push(`
      <g class="heap-node" data-index="${index}" transform="translate(${p.cx},${p.cy})">
        <circle r="${HEAP_R}" fill="${fill}" stroke="${stroke}" stroke-width="${active ? 2.5 : 1.5}" />
        <text>${escapeHtml(value)}</text>
        <text class="heap-idx" y="${HEAP_R + 14}">[${index}]</text>
      </g>`);
  });
  svg.innerHTML = parts.join("");
}

function renderOutput(frame) {
  const panel = $("output-panel");
  const lane = $("output-lane");
  const out = frame.structures.output || [];
  if (!out.length) {
    panel.hidden = true;
    clearChildren(lane);
    return;
  }
  panel.hidden = false;
  clearChildren(lane);
  for (const v of out) {
    appendTextEl(lane, "div", String(v), "output-cell");
  }
}

function renderBars(frame, prevFrame, animate) {
  const arr = frame.structures.array || [];
  const prevArr = prevFrame?.structures.array || null;
  const kinds = frame.highlights.indexKinds || {};
  const sorted = frame.highlights.sorted || [];
  const vars = frame.variables || {};
  const num = (k) => (typeof vars[k] === "number" ? vars[k] : null);
  const lo = num("lo") ?? num("low") ?? num("start") ?? num("left");
  const hi = num("hi") ?? num("high") ?? num("end") ?? num("right");
  const nums = arr.filter((v) => typeof v === "number");
  const maxV = nums.length ? Math.max(...nums, 1) : 1;
  const n = arr.length;
  const exclusive = lo !== null && hi !== null && hi >= n && n > 0;
  const hasRange = lo !== null && hi !== null && (exclusive ? hi > lo : hi >= lo);
  const inRange = (i) => {
    if (!hasRange) return true;
    return exclusive ? i >= lo && i < hi : i >= lo && i <= hi;
  };
  const bars = ensureTrack(n);
  const empty = $("empty");

  let band = bars.querySelector(".range-band");
  if (hasRange) {
    if (!band) {
      band = document.createElement("div");
      band.className = "range-band";
      bars.appendChild(band);
    }
    const widthSlots = exclusive ? Math.max(hi - lo, 1) : hi - lo;
    band.hidden = false;
    band.style.left = `${lo * SLOT - 4}px`;
    band.style.width = `${widthSlots * SLOT + CELL_W + 8}px`;
  } else if (band) {
    band.hidden = true;
  }

  if (!n) {
    empty.style.display = "block";
    bars.innerHTML = "";
    state.cells.clear();
    state.ids = [];
    return;
  }
  empty.style.display = "none";

  const jump =
    state.lastStep !== null && Math.abs(frame.step - state.lastStep) > 1;
  const reset = jump || state.ids.length !== n;
  state.ids = nextIds(state.ids, prevArr, arr, reset);
  const swap = animate && !jump ? detectSwap(prevArr, arr) : null;
  const reduced = prefersReducedMotion();
  const motion = animate && !jump && !reduced;

  const live = new Set(state.ids);
  for (const [id, el] of [...state.cells.entries()]) {
    if (!live.has(id)) {
      el.remove();
      state.cells.delete(id);
    }
  }

  arr.forEach((value, index) => {
    const id = state.ids[index] || `bar-${index}`;
    let col = state.cells.get(id);
    if (!col) {
      col = document.createElement("div");
      col.className = "bar-col";
      col.dataset.id = id;
      col.innerHTML = `
        <span class="bar-val"></span>
        <div class="bar"></div>
        <span class="bar-idx"></span>`;
      bars.appendChild(col);
      state.cells.set(id, col);
      col.style.transform = `translate(${index * SLOT}px, 0)`;
    }

    const color = barColor(index, kinds, sorted);
    const outside = hasRange && !inRange(index);
    const active =
      Boolean(kinds[index]) ||
      sorted.includes(index) ||
      (hasRange && inRange(index));
    const h = heightFor(value, maxV);
    const valEl = col.querySelector(".bar-val");
    const barEl = col.querySelector(".bar");
    const idxEl = col.querySelector(".bar-idx");

    valEl.textContent = String(value);
    valEl.style.color = color;
    valEl.style.opacity = outside ? "0.35" : "1";
    barEl.style.height = `${h}px`;
    barEl.style.background = color;
    barEl.style.opacity = outside ? "0.22" : active ? "1" : "0.55";
    idxEl.textContent = String(index);
    idxEl.style.color = color;
    idxEl.style.opacity = outside ? "0.35" : "1";

    const targetX = index * SLOT;
    const swapping = Boolean(swap && (index === swap[0] || index === swap[1]));

    if (!motion) {
      col.classList.remove("is-swapping");
      col.style.transition = "none";
      col.style.transform = `translate(${targetX}px, 0)`;
      col.style.zIndex = "1";
      return;
    }

    if (swapping && swap) {
      const fromIndex = index === swap[0] ? swap[1] : swap[0];
      const lift = index === swap[0] ? -28 : 28;
      const current = col.style.transform || "";
      if (!current.includes("translate") || col.dataset.slot !== String(fromIndex)) {
        col.style.transition = "none";
        col.style.transform = `translate(${fromIndex * SLOT}px, 0)`;
      }
      col.dataset.slot = String(index);
      col.classList.add("is-swapping");
      col.style.zIndex = "20";
      void col.offsetWidth;
      col.style.transition =
        "transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)";
      col.style.transform = `translate(${targetX}px, ${lift}px)`;
      const tid = window.setTimeout(() => {
        col.style.transform = `translate(${targetX}px, 0)`;
        col.style.zIndex = "1";
        col.classList.remove("is-swapping");
        state.swapTimers = state.swapTimers.filter((t) => t !== tid);
      }, 220);
      state.swapTimers.push(tid);
    } else {
      col.dataset.slot = String(index);
      col.classList.remove("is-swapping");
      col.style.zIndex = "1";
      col.style.transition = "transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)";
      col.style.transform = `translate(${targetX}px, 0)`;
    }

    if (
      kinds[index] &&
      (frame.operation === "compare" ||
        frame.operation === "write" ||
        frame.operation === "highlight" ||
        frame.operation === "swap")
    ) {
      col.classList.remove("pulse");
      void col.offsetWidth;
      col.classList.add("pulse");
    }
  });

  state.lastStep = frame.step;
}

function render() {
  const frames = state.frames;
  const frame = frames[state.step];
  const prevFrame = state.step > 0 ? frames[state.step - 1] : null;
  const event = state.doc?.events?.[state.step];

  if (!frame) {
    $("empty").style.display = "block";
    $("bars").innerHTML = "";
    $("heap-panel").hidden = true;
    $("output-panel").hidden = true;
    $("array-label").hidden = true;
    state.cells.clear();
    state.ids = [];
    $("title").textContent = "Waiting for trace…";
    $("meta").textContent = "";
    $("status").textContent = "Idle";
    $("status").classList.remove("live");
    $("op").textContent = "—";
    $("desc").textContent = "No step yet.";
    clearChildren($("changed"));
    $("vars").textContent = "{}";
    $("hud").textContent = "";
    $("step-label").textContent = "—";
    $("scrub").max = 0;
    $("scrub").value = 0;
    return;
  }

  $("status").textContent = "Live";
  $("status").classList.add("live");
  $("title").textContent = state.doc.algorithm || "Trace";
  $("meta").textContent = `${state.doc.language || ""} · v${state.doc.version || "?"} · ${frames.length} steps`.trim();

  const views = viewsOf(state.doc, frame);
  const primary = primaryStructure(state.doc, frame);
  const showGraph = views.includes("graph") || primary === "graph";
  const showQueue = views.includes("queue") || Array.isArray(frame.structures.queue);
  const showHeap = views.includes("heap") || primary === "heap";
  const showArray =
    views.includes("array") ||
    (primary === "array" && Array.isArray(frame.structures.array));
  const showOutput = views.includes("output") || Array.isArray(frame.structures.output);

  if (showGraph) renderGraph(frame);
  else {
    const gp = $("graph-panel");
    if (gp) {
      gp.hidden = true;
      const gs = $("graph-svg");
      if (gs) gs.innerHTML = "";
    }
  }

  if (showQueue) renderQueue(frame);
  else {
    const qp = $("queue-panel");
    if (qp) {
      qp.hidden = true;
      const ql = $("queue-lane");
      if (ql) ql.innerHTML = "";
    }
  }

  if (showHeap) renderHeap(frame);
  else {
    $("heap-panel").hidden = true;
    $("heap-svg").innerHTML = "";
  }

  $("array-panel").style.display = showArray ? "flex" : "none";
  $("array-label").hidden = !(showHeap && showArray);
  if (showArray) {
    const animate = state.lastStep !== null;
    renderBars(frame, prevFrame, animate);
  } else {
    $("empty").style.display =
      showHeap || showGraph || showQueue ? "none" : "block";
    state.lastStep = frame.step;
  }

  if (showOutput) renderOutput(frame);
  else {
    $("output-panel").hidden = true;
    $("output-lane").innerHTML = "";
  }

  const phase =
    (event?.data && typeof event.data.phase === "string" && event.data.phase) ||
    "";
  $("hud").textContent = phase
    ? `Story moment · ${phase}`
    : `Story moment · step ${frame.step + 1}`;
  $("op").textContent = titleFor(event);
  $("desc").textContent = frame.description || "Execution advanced one step.";

  const changed = [];
  if (event?.type === "compare")
    changed.push(`[${event.data.i}] vs [${event.data.j}]`);
  if (event?.type === "swap")
    changed.push(`[${event.data.i}] ↔ [${event.data.j}]`);
  if (event?.type === "write")
    changed.push(`[${event.data.i}] ← ${JSON.stringify(event.data.value)}`);
  if (event?.type === "assign")
    changed.push(`${event.data.name} = ${JSON.stringify(event.data.value)}`);
  if (event?.type === "call") changed.push(`enter ${event.data.frame}`);
  if (event?.type === "return") {
    changed.push(`leave ${event.data.frame}`);
    if (Array.isArray(event.data?.value))
      changed.push(`output ← ${JSON.stringify(event.data.value)}`);
  }
  const changedEl = $("changed");
  clearChildren(changedEl);
  for (const c of changed) {
    appendTextEl(changedEl, "li", c);
  }

  const vars = {};
  for (const [k, v] of Object.entries(frame.variables || {})) {
    if (!k.startsWith("__")) vars[k] = v;
  }
  $("vars").textContent = JSON.stringify(vars, null, 2);

  $("step-label").textContent = `Step ${state.step + 1} / ${frames.length}`;
  $("scrub").max = Math.max(frames.length - 1, 0);
  $("scrub").value = state.step;
  $("btn-play").textContent = state.playing ? "❚❚" : "▶";
}

function jump(i, { animate = true } = {}) {
  if (!state.frames.length) return;
  clearSwapTimers();
  if (!animate) state.lastStep = null;
  state.step = Math.max(0, Math.min(i, state.frames.length - 1));
  render();
}

function stopTimer() {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function tick() {
  stopTimer();
  if (!state.playing || !state.frames.length) return;
  if (state.step >= state.frames.length - 1) {
    state.playing = false;
    render();
    return;
  }
  jump(state.step + 1);
  const ms = Math.max(280, BASE_MS / state.speed);
  state.timer = setTimeout(tick, ms);
}

function loadDoc(doc) {
  state.doc = doc;
  state.frames = reduceTrace(doc);
  state.step = 0;
  state.playing = false;
  state.lastStep = null;
  state.ids = [];
  state.cells.clear();
  $("bars").innerHTML = "";
  stopTimer();
  render();
}

async function fetchTrace() {
  try {
    const res = await fetch("/api/trace", { cache: "no-store" });
    if (!res.ok) return false;
    const doc = await res.json();
    if (!doc || (doc.version !== "0.1" && doc.version !== "0.2")) return false;
    const prev = state.doc;
    const changed =
      !prev ||
      prev.algorithm !== doc.algorithm ||
      prev.version !== doc.version ||
      (prev.events || []).length !== (doc.events || []).length ||
      JSON.stringify(prev.metadata?.presentation) !==
        JSON.stringify(doc.metadata?.presentation) ||
      JSON.stringify(prev.events?.[0]) !== JSON.stringify(doc.events?.[0]) ||
      JSON.stringify(prev.events?.[prev.events.length - 1]) !==
        JSON.stringify(doc.events?.[doc.events.length - 1]);
    if (changed) loadDoc(doc);
    return true;
  } catch {
    return false;
  }
}

function bind() {
  $("btn-restart").onclick = () => {
    state.playing = false;
    stopTimer();
    jump(0, { animate: false });
  };
  $("btn-prev").onclick = () => {
    state.playing = false;
    stopTimer();
    jump(state.step - 1);
  };
  $("btn-next").onclick = () => {
    state.playing = false;
    stopTimer();
    jump(state.step + 1);
  };
  $("btn-end").onclick = () => {
    state.playing = false;
    stopTimer();
    jump(state.frames.length - 1, { animate: false });
  };
  $("btn-play").onclick = () => {
    if (!state.frames.length) return;
    state.playing = !state.playing;
    render();
    if (state.playing) {
      if (state.step >= state.frames.length - 1) jump(0, { animate: false });
      tick();
    } else stopTimer();
  };
  $("scrub").oninput = (e) => {
    state.playing = false;
    stopTimer();
    jump(Number(e.target.value), { animate: false });
  };
  document.querySelectorAll("#speeds button").forEach((btn) => {
    btn.onclick = () => {
      state.speed = Number(btn.dataset.speed);
      document
        .querySelectorAll("#speeds button")
        .forEach((b) => b.classList.toggle("active", b === btn));
    };
  });

  window.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea")) return;
    if (e.code === "Space") {
      e.preventDefault();
      $("btn-play").click();
    } else if (e.code === "ArrowRight") $("btn-next").click();
    else if (e.code === "ArrowLeft") $("btn-prev").click();
    else if (e.code === "Home") $("btn-restart").click();
    else if (e.code === "End") $("btn-end").click();
  });
}

bind();
render();
fetchTrace();
state.poll = setInterval(fetchTrace, 1200);
window.addEventListener("beforeunload", () => {
  stopTimer();
  clearSwapTimers();
  if (state.poll) {
    clearInterval(state.poll);
    state.poll = null;
  }
});
