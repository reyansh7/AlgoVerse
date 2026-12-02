import type { TraceEvent, HighlightEvent } from "@/core/trace";
import type { ExecutionState, HighlightKind } from "@/core/types/execution";
import type { StateDiff } from "@/core/animation/diff";
import {
  EVENT_TITLES,
  KIND_TITLES,
} from "@/lib/visual-language";
import type { StepLesson, StructureHint } from "./types";

const KNOWN_KINDS = new Set<string>([
  "comparing",
  "swapped",
  "selected",
  "sorted",
  "pivot",
  "found",
  "current",
  "searching",
  "left",
  "right",
  "merged",
  "minimum",
  "active",
  "visited",
  "write",
]);

function asKind(v: string): HighlightKind | null {
  return KNOWN_KINDS.has(v) ? (v as HighlightKind) : null;
}

function formatValue(value: unknown): string {
  try {
    const s = JSON.stringify(value);
    return s.length > 48 ? `${s.slice(0, 45)}…` : s;
  } catch {
    return String(value);
  }
}

function highlightTitle(event: HighlightEvent): string {
  if (event.data.clear) return "Clear highlights";
  const kinds = event.data.kinds ?? {};
  const unique = [
    ...new Set(Object.values(kinds).map(String).filter(Boolean)),
  ];
  if (unique.length === 1) {
    const k = asKind(unique[0]!);
    if (k && KIND_TITLES[k]) return KIND_TITLES[k]!;
  }
  if (event.data.sorted?.length && unique.length === 0) {
    return KIND_TITLES.sorted ?? "Mark complete";
  }
  if (unique.includes("visited")) return KIND_TITLES.visited ?? "Visit";
  if (unique.includes("write")) return KIND_TITLES.write ?? "Update";
  if (unique.includes("sorted") || (event.data.sorted?.length ?? 0) > 0) {
    return KIND_TITLES.sorted ?? "Mark complete";
  }
  return EVENT_TITLES.highlight;
}

function operationTitle(event: TraceEvent): string {
  const phase =
    event.data &&
    typeof event.data === "object" &&
    "phase" in event.data &&
    typeof (event.data as { phase?: unknown }).phase === "string"
      ? String((event.data as { phase: string }).phase).trim()
      : "";
  if (phase) return phase;

  switch (event.type) {
    case "highlight":
      return highlightTitle(event);
    default:
      return EVENT_TITLES[event.type] ?? event.type;
  }
}

function phasePrefix(event: TraceEvent): string {
  const phase =
    event.data &&
    typeof event.data === "object" &&
    "phase" in event.data &&
    typeof (event.data as { phase?: unknown }).phase === "string"
      ? String((event.data as { phase: string }).phase).trim()
      : "";
  return phase ? `[${phase}] ` : "";
}

function derivedWhatHappened(event: TraceEvent): string {
  const phase = phasePrefix(event);
  switch (event.type) {
    case "compare": {
      const vals = event.data.values;
      const isScalarCompare = event.data.j === -1;
      if (vals && vals.length >= 2) {
        if (isScalarCompare) {
          return `${phase}Compared ${formatValue(vals[0])} at [${event.data.i}] with ${formatValue(vals[1])}.`;
        }
        return `${phase}Examined ${formatValue(vals[0])} at [${event.data.i}] against ${formatValue(vals[1])} at [${event.data.j}].`;
      }
      return `${phase}Examined indices [${event.data.i}] and [${event.data.j}].`;
    }
    case "swap":
      return `${phase}Exchanged the values at [${event.data.i}] and [${event.data.j}].`;
    case "write":
      return `${phase}Updated index [${event.data.i}] to ${formatValue(event.data.value)}.`;
    case "assign":
      return `${phase}Assigned ${event.data.name} = ${formatValue(event.data.value)}.`;
    case "call":
      return `${phase}Entered ${event.data.frame}.`;
    case "return":
      return event.data.value !== undefined
        ? `${phase}Returned from ${event.data.frame} with ${formatValue(event.data.value)}.`
        : `${phase}Returned from ${event.data.frame}.`;
    case "line":
      return `Advanced to line ${event.data.line}.`;
    case "highlight": {
      if (event.data.clear) return "Cleared structure highlights.";
      const parts: string[] = [];
      if (event.data.indices?.length) {
        parts.push(`focused indices [${event.data.indices.join(", ")}]`);
      }
      if (event.data.nodes?.length) {
        parts.push(`nodes [${event.data.nodes.join(", ")}]`);
      }
      if (event.data.sorted?.length) {
        parts.push(`marked sorted [${event.data.sorted.join(", ")}]`);
      }
      const kinds = Object.entries(event.data.kinds ?? {});
      if (kinds.length) {
        parts.push(
          kinds
            .map(([idx, k]) => `[${idx}]→${k}`)
            .slice(0, 6)
            .join(", "),
        );
      }
      return parts.length
        ? `Updated highlights: ${parts.join("; ")}.`
        : "Updated structure highlights.";
    }
    case "node":
      return `${event.data.op} node ${event.data.id}${event.data.value !== undefined ? ` (${formatValue(event.data.value)})` : ""}.`;
    case "edge":
      return `${event.data.op} edge ${event.data.id} (${event.data.from} → ${event.data.to}).`;
    case "link":
      return `Updated reference ${event.data.name}.`;
    case "focus":
      if (typeof event.data.index === "number") {
        return `Focused index [${event.data.index}].`;
      }
      if (event.data.entity) return `Focused entity ${event.data.entity}.`;
      return "Updated focus.";
    case "struct":
      return `Updated structure ${event.data.name}.`;
    case "program.start":
      return event.data.entry
        ? `Started execution at ${event.data.entry}.`
        : "Started execution.";
    case "program.end":
      return event.data.status && event.data.status !== "success"
        ? `Execution ended with status ${event.data.status}.`
        : "Finished execution.";
    case "branch": {
      const cond = event.data.label ? event.data.label : "condition";
      return `${phase}${cond} evaluated to ${event.data.taken}.`;
    }
    case "loop.enter":
      return event.data.label
        ? `${phase}Entered loop (${event.data.label}).`
        : `${phase}Entered loop.`;
    case "loop.iteration":
      return event.data.value !== undefined
        ? `${phase}Loop iteration ${event.data.n} (value ${formatValue(event.data.value)}).`
        : `${phase}Loop iteration ${event.data.n}.`;
    case "loop.exit":
      return event.data.iterations !== undefined
        ? `${phase}Exited loop after ${event.data.iterations} iteration(s).`
        : `${phase}Exited loop.`;
    case "break":
      return `${phase}Broke out of the loop.`;
    case "continue":
      return `${phase}Continued to the next iteration.`;
    case "scope.enter":
      return event.data.name
        ? `${phase}Entered scope ${event.data.name}.`
        : `${phase}Entered a new scope.`;
    case "scope.exit":
      return `${phase}Left the current scope.`;
    case "variable.read":
      return event.data.value !== undefined
        ? `${phase}Read ${event.data.name} = ${formatValue(event.data.value)}.`
        : `${phase}Read ${event.data.name}.`;
    case "variable.delete":
      return `${phase}Deleted ${event.data.name}.`;
    case "index.read":
      return event.data.value !== undefined
        ? `${phase}Read index [${event.data.i}] = ${formatValue(event.data.value)}.`
        : `${phase}Read index [${event.data.i}].`;
    case "semantic": {
      const op = event.data.op;
      const targets = event.data.targets?.length
        ? ` (${event.data.targets.join(", ")})`
        : "";
      return event.data.note
        ? `${phase}${event.data.note}`
        : `${phase}${op}${targets}.`;
    }
    case "error":
      return `${event.data.kind}: ${event.data.message}`;
    default:
      return "Execution advanced one step.";
  }
}

function whatChangedFromEvent(
  event: TraceEvent,
  diff: StateDiff | null,
): string[] {
  const items: string[] = [];

  switch (event.type) {
    case "compare":
      if (event.data.j === -1) {
        items.push(`[${event.data.i}] compared with ${formatValue(event.data.values?.[1])}`);
      } else {
        items.push(`[${event.data.i}] compared with [${event.data.j}]`);
      }
      break;
    case "swap":
      items.push(`[${event.data.i}] ↔ [${event.data.j}]`);
      break;
    case "write":
      items.push(`[${event.data.i}] ← ${formatValue(event.data.value)}`);
      break;
    case "assign":
      items.push(`${event.data.name} = ${formatValue(event.data.value)}`);
      break;
    case "node":
      items.push(`${event.data.op} node ${event.data.id}`);
      break;
    case "edge":
      items.push(`${event.data.op} edge ${event.data.from} → ${event.data.to}`);
      break;
    case "link":
      items.push(
        `link ${event.data.name}: ${String(event.data.from)} → ${String(event.data.to)}`,
      );
      break;
    case "struct":
      items.push(`structure ${event.data.name} updated`);
      break;
    case "call":
      items.push(`call stack + ${event.data.frame}`);
      if (event.data.args) {
        for (const [k, v] of Object.entries(event.data.args)) {
          items.push(`arg ${k} = ${formatValue(v)}`);
        }
      }
      break;
    case "return":
      items.push(`call stack − ${event.data.frame}`);
      if (event.data.value !== undefined) {
        items.push(`result = ${formatValue(event.data.value)}`);
      }
      break;
    case "line":
      // Pure PC update — only list if something else also changed.
      break;
    case "highlight":
      if (event.data.clear) items.push("highlights cleared");
      if (event.data.indices?.length) {
        items.push(`indices [${event.data.indices.join(", ")}]`);
      }
      if (event.data.sorted?.length) {
        items.push(`sorted [${event.data.sorted.join(", ")}]`);
      }
      break;
    case "branch":
      items.push(`${event.data.label ?? "condition"} → ${event.data.taken}`);
      break;
    case "loop.iteration":
      items.push(`iteration ${event.data.n}`);
      break;
    case "semantic":
      items.push(event.data.op);
      break;
    case "error":
      items.push(`${event.data.kind}: ${event.data.message}`);
      break;
  }

  if (diff) {
    for (const key of diff.variableChanges) {
      if (key.startsWith("__")) continue;
      const already = items.some((s) => s.startsWith(`${key} =`));
      if (!already && event.type !== "assign") {
        items.push(`variable ${key} changed`);
      }
    }
    for (const sk of diff.structureKeysChanged) {
      items.push(`structure.${sk} changed`);
    }
    if (diff.swappedIndices) {
      const [a, b] = diff.swappedIndices;
      const swapLine = `[${a}] ↔ [${b}]`;
      if (!items.includes(swapLine)) items.push(swapLine);
    }
  }

  return items;
}

function buildNotice(
  event: TraceEvent,
  diff: StateDiff | null,
  state: ExecutionState | null,
): string | null {
  if (event.type === "compare") {
    if (event.data.j === -1) {
      return `Watch [${event.data.i}] compared with ${formatValue(event.data.values?.[1])}.`;
    }
    return `Watch indices [${event.data.i}] and [${event.data.j}].`;
  }
  if (event.type === "swap") {
    return `Watch indices [${event.data.i}] and [${event.data.j}] exchange.`;
  }
  if (diff?.swappedIndices) {
    const [a, b] = diff.swappedIndices;
    return `Watch indices [${a}] and [${b}] exchange.`;
  }
  if (event.type === "highlight" && event.data.sorted?.length) {
    return `Notice sorted lock on [${event.data.sorted.join(", ")}].`;
  }
  const phase =
    event.data &&
    typeof event.data === "object" &&
    "phase" in event.data &&
    typeof (event.data as { phase?: unknown }).phase === "string"
      ? String((event.data as { phase: string }).phase).trim().toLowerCase()
      : "";
  if (phase === "complete" || phase.includes("complete")) {
    return "Execution finished — study the final structure state.";
  }
  if (event.type === "node") {
    return `Watch node ${event.data.id}.`;
  }
  if (event.type === "edge") {
    return `Watch edge ${event.data.from} → ${event.data.to}.`;
  }
  const kinds = state?.highlights.indexKinds ?? {};
  const comparing = Object.entries(kinds)
    .filter(([, k]) => k === "comparing")
    .map(([i]) => i);
  if (comparing.length >= 2) {
    return `Watch comparing indices [${comparing.join(", ")}].`;
  }
  return null;
}

function structureHints(
  event: TraceEvent,
  diff: StateDiff | null,
  state: ExecutionState | null,
): StructureHint[] {
  const hints: StructureHint[] = [];

  const pushIndex = (i: number, detail?: string, colorKey?: HighlightKind) => {
    hints.push({
      kind: "index",
      label: `[${i}]`,
      detail,
      colorKey,
    });
  };

  switch (event.type) {
    case "compare":
      if (event.data.j === -1) {
        pushIndex(event.data.i, "compare", "comparing");
        hints.push({
          kind: "variable",
          label: formatValue(event.data.values?.[1]),
          detail: "compared with",
          colorKey: "selected",
        });
      } else {
        pushIndex(event.data.i, "compare", "comparing");
        pushIndex(event.data.j, "compare", "comparing");
      }
      break;
    case "swap":
      pushIndex(event.data.i, "swap", "swapped");
      pushIndex(event.data.j, "swap", "swapped");
      break;
    case "assign":
      hints.push({
        kind: "variable",
        label: event.data.name,
        detail: formatValue(event.data.value),
        colorKey: "selected",
      });
      break;
    case "highlight": {
      for (const i of event.data.indices ?? []) {
        const k = event.data.kinds?.[String(i)];
        pushIndex(i, k, asKind(String(k ?? "")) ?? "active");
      }
      for (const i of event.data.sorted ?? []) {
        pushIndex(i, "sorted", "sorted");
      }
      break;
    }
  }

  for (const n of state?.highlights.nodes ?? []) {
    if (!hints.some((h) => h.kind === "node" && h.label === n)) {
      hints.push({ kind: "node", label: n, colorKey: "visited" });
    }
  }
  for (const e of state?.highlights.edges ?? []) {
    if (!hints.some((h) => h.kind === "edge" && h.label === e)) {
      hints.push({ kind: "edge", label: e, colorKey: "active" });
    }
  }

  if (diff) {
    for (const sk of diff.structureKeysChanged) {
      if (!hints.some((h) => h.kind === "structure" && h.label === sk)) {
        hints.push({ kind: "structure", label: String(sk) });
      }
    }
  }

  return hints;
}

/**
 * Build a teaching lesson for one Trace step.
 * Never invents behavior — only event data, frame description, and diffs.
 */
export function explainStep(
  event: TraceEvent | null | undefined,
  state: ExecutionState | null,
  diff: StateDiff | null,
): StepLesson {
  if (!event) {
    return {
      operationTitle: "Ready",
      whatHappened: "Load a trace to begin guided execution.",
      whatChanged: [],
      notice: null,
      structureHints: [],
      confidence: "derived",
    };
  }

  const authored =
    (typeof event.description === "string" && event.description.trim()) ||
    (typeof state?.description === "string" && state.description.trim()) ||
    "";

  return {
    operationTitle: operationTitle(event),
    whatHappened: authored || derivedWhatHappened(event),
    whatChanged: whatChangedFromEvent(event, diff),
    notice: buildNotice(event, diff, state),
    structureHints: structureHints(event, diff, state),
    confidence: authored ? "authored" : "derived",
  };
}
