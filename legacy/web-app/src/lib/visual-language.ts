/**
 * Universal Trace Player visual language.
 * Colors, motion tokens, and human titles — never algorithm-specific.
 */

import type { HighlightKind } from "@/core/types/execution";
import type { TraceEventType } from "@/core/trace";
import { BASE_STEP_MS, getTheme } from "@algoverse/core";

/**
 * Permanent educational roles (sync with sdk/python/algoverse/story/roles.py):
 * blue=pointer, orange=compare, gold=candidate, green=finalized,
 * gray=inactive, purple=special/pivot, accent=mutate, red=error only.
 */
export const HIGHLIGHT_COLORS: Record<HighlightKind, string> =
  getTheme("dark").highlights;

export const DEFAULT_BAR_COLOR = getTheme("dark").defaultBar;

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
  "program.start": HIGHLIGHT_COLORS.active,
  "program.end": HIGHLIGHT_COLORS.sorted,
  branch: HIGHLIGHT_COLORS.comparing,
  "loop.enter": HIGHLIGHT_COLORS.active,
  "loop.iteration": HIGHLIGHT_COLORS.current,
  "loop.exit": HIGHLIGHT_COLORS.sorted,
  break: HIGHLIGHT_COLORS.write,
  continue: HIGHLIGHT_COLORS.searching,
  "scope.enter": HIGHLIGHT_COLORS.active,
  "scope.exit": HIGHLIGHT_COLORS.sorted,
  "variable.read": HIGHLIGHT_COLORS.searching,
  "variable.delete": HIGHLIGHT_COLORS.write,
  "index.read": HIGHLIGHT_COLORS.searching,
  semantic: HIGHLIGHT_COLORS.selected,
  error: HIGHLIGHT_COLORS.found,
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
  "program.start": "Start",
  "program.end": "End",
  branch: "Branch",
  "loop.enter": "Loop",
  "loop.iteration": "Iteration",
  "loop.exit": "Loop end",
  break: "Break",
  continue: "Continue",
  "scope.enter": "Enter scope",
  "scope.exit": "Leave scope",
  "variable.read": "Read",
  "variable.delete": "Delete",
  "index.read": "Index read",
  semantic: "Note",
  error: "Error",
};

/** Short legend blurbs for event types — teaching language, never algorithm names. */
export const EVENT_BLURBS: Record<TraceEventType, string> = {
  compare: "Two values were examined to decide what to do next",
  swap: "Two slots exchanged their values",
  write: "A value was placed into a structure slot",
  assign: "A variable was bound to a new value",
  call: "A function was entered",
  return: "A function returned",
  line: "The program counter advanced",
  highlight: "Focus shifted — notice what just became important",
  node: "An entity was created, updated, or removed",
  edge: "A relationship between entities changed",
  link: "A named reference / pointer updated",
  focus: "Attention moved to an entity or index",
  struct: "A whole structure snapshot updated",
  "program.start": "Observed execution began",
  "program.end": "Observed execution finished",
  branch: "A condition was evaluated",
  "loop.enter": "A loop began",
  "loop.iteration": "The loop body ran once",
  "loop.exit": "The loop finished",
  break: "The loop was left early",
  continue: "The rest of this iteration was skipped",
  "scope.enter": "A lexical scope opened",
  "scope.exit": "A lexical scope closed",
  "variable.read": "A variable was read",
  "variable.delete": "A binding was removed",
  "index.read": "A slot was read without being written",
  semantic: "An explicit annotation was attached to this step",
  error: "Execution stopped because of a failure",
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
