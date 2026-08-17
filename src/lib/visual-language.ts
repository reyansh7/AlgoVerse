/**
 * Universal Trace Player visual language.
 * Colors, motion tokens, and human titles — never algorithm-specific.
 */

import type { HighlightKind } from "@/core/types/execution";
import type { TraceEventType } from "@/core/trace";
import { BASE_STEP_MS } from "@/core/scheduler";

/**
 * Permanent educational roles (sync with sdk/python/algoverse/story/roles.py):
 * blue=pointer, orange=compare, gold=candidate, green=finalized,
 * gray=inactive, purple=special/pivot, accent=mutate, red=error only.
 */
export const HIGHLIGHT_COLORS: Record<HighlightKind, string> = {
  comparing: "#fb923c", // orange — under comparison
  swapped: "#2ee6a6", // accent — just moved (never error-red)
  selected: "#fbbf24", // gold — candidate / key
  sorted: "#34d399", // green — finalized
  pivot: "#c084fc", // purple — special
  found: "#34d399", // green — finalized
  current: "#60a5fa", // blue — pointer
  searching: "#60a5fa", // blue — pointer window
  left: "#60a5fa", // blue — bound
  right: "#60a5fa", // blue — bound
  merged: "#34d399", // green — settled merge
  minimum: "#fbbf24", // gold — current best
  active: "#60a5fa", // blue — focus pointer
  visited: "#34d399", // green — visited
  write: "#2ee6a6", // accent — mutation
};

export const DEFAULT_BAR_COLOR = "#3a4a63"; // gray — inactive

/** Event-type accent colors for timeline / markers. */
export const EVENT_COLORS: Record<TraceEventType, string> = {
  compare: HIGHLIGHT_COLORS.comparing,
  swap: HIGHLIGHT_COLORS.swapped,
  write: HIGHLIGHT_COLORS.write,
  assign: HIGHLIGHT_COLORS.selected,
  call: HIGHLIGHT_COLORS.active,
  return: HIGHLIGHT_COLORS.sorted,
  line: DEFAULT_BAR_COLOR,
  highlight: HIGHLIGHT_COLORS.sorted,
  node: HIGHLIGHT_COLORS.active,
  edge: HIGHLIGHT_COLORS.searching,
  link: HIGHLIGHT_COLORS.selected,
  focus: HIGHLIGHT_COLORS.current,
  struct: HIGHLIGHT_COLORS.write,
};

/** Human titles for Trace event types. */
export const EVENT_TITLES: Record<TraceEventType, string> = {
  compare: "Compare",
  swap: "Swap",
  write: "Write",
  assign: "Assign",
  call: "Enter",
  return: "Return",
  line: "Line",
  highlight: "Highlight",
  node: "Node",
  edge: "Edge",
  link: "Reference",
  focus: "Focus",
  struct: "Structure",
};

/** Short legend blurbs for event types — teaching language. */
export const EVENT_BLURBS: Record<TraceEventType, string> = {
  compare: "The algorithm weighs two values to decide what to do next",
  swap: "Values move so the structure matches the strategy",
  write: "A value is placed into the structure",
  assign: "A meaningful piece of algorithm state updates",
  call: "The strategy begins",
  return: "The strategy concludes",
  line: "Implementation detail (normally omitted from stories)",
  highlight: "Focus shifts — notice what just became important",
  node: "An entity is created, updated, or removed",
  edge: "A relationship between entities changes",
  link: "A named reference / pointer updates",
  focus: "Attention moves to an entity or index",
  struct: "A whole structure snapshot updates",
};

/** Titles refined from HighlightKind (used when event type is highlight). */
export const KIND_TITLES: Partial<Record<HighlightKind, string>> = {
  comparing: "Compare",
  swapped: "Swap",
  visited: "Visit",
  write: "Update",
  sorted: "Mark complete",
  found: "Found",
  pivot: "Pivot",
  selected: "Select",
  current: "Current",
  searching: "Search",
  left: "Left bound",
  right: "Right bound",
  merged: "Merge",
  minimum: "Minimum",
  active: "Active",
};

export const KIND_BLURBS: Partial<Record<HighlightKind, string>> = {
  comparing: "Elements under comparison",
  swapped: "Elements that just exchanged",
  visited: "Nodes or cells already visited",
  write: "Cells or slots that were written",
  sorted: "Elements locked in final position",
  found: "Target match",
  pivot: "Pivot element",
  selected: "Currently selected element",
  current: "Current focus",
  searching: "Search window",
  left: "Left boundary",
  right: "Right boundary",
  merged: "Merged region",
  minimum: "Current minimum",
  active: "Active element",
};

export type MomentKind =
  | "init"
  | "decision"
  | "mutation"
  | "focus"
  | "scope"
  | "complete";

export const MOMENT_LABELS: Record<MomentKind, string> = {
  init: "Initialization",
  decision: "Decision",
  mutation: "Mutation",
  focus: "Focus",
  scope: "Scope",
  complete: "Completion",
};

export const MOMENT_COLORS: Record<MomentKind, string> = {
  init: EVENT_COLORS.call,
  decision: EVENT_COLORS.compare,
  mutation: EVENT_COLORS.swap,
  focus: EVENT_COLORS.highlight,
  scope: EVENT_COLORS.return,
  complete: HIGHLIGHT_COLORS.sorted,
};

/** Shared GSAP / CSS motion tokens (fraction of step budget). */
export const MOTION = {
  easeDefault: "power2.out",
  easeSwap: "power2.inOut",
  easePulse: "power1.inOut",
  /** Fraction of step interval used for primary motion. */
  stepFraction: 0.72,
  pulseScale: 1.08,
  swapLiftPx: 18,
} as const;

export function stepBudgetSec(speed: number): number {
  const s = Math.max(0.25, Math.min(speed, 32));
  return (BASE_STEP_MS / s / 1000) * MOTION.stepFraction;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
