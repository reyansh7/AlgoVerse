import type { StateDiff } from "./diff";

/**
 * Multi-phase animation plan derived from state diffs.
 * Algorithm-agnostic — renderers consume phases; never branch on algorithm names.
 */

export type AnimationPhaseId = "anticipate" | "highlight" | "action" | "settle";

export interface AnimationPhase {
  id: AnimationPhaseId;
  /** Relative weight within the step budget (sum ≈ 1). */
  weight: number;
}

export interface AnimationPlan {
  phases: AnimationPhase[];
  pulseIndices: number[];
  pulseNodes: string[];
  pulseEdges: string[];
  /** Array index swap pair, if detected. */
  swap: [number, number] | null;
  /** Entities created / deleted this step. */
  createIds: string[];
  deleteIds: string[];
  /** Named structure keys that changed. */
  structureKeysChanged: string[];
  /** Camera / attention hint. */
  focus: { entity?: string; index?: number; structure?: string } | null;
  emphasizeOperation: string;
  /** True when the step is mostly a highlight/compare with no structural mutate. */
  highlightOnly: boolean;
}

const EMPTY: AnimationPlan = {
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
  highlightOnly: true,
};

function defaultPhases(plan: Omit<AnimationPlan, "phases">): AnimationPhase[] {
  if (plan.swap) {
    return [
      { id: "anticipate", weight: 0.15 },
      { id: "highlight", weight: 0.2 },
      { id: "action", weight: 0.45 },
      { id: "settle", weight: 0.2 },
    ];
  }
  if (plan.createIds.length || plan.deleteIds.length) {
    return [
      { id: "anticipate", weight: 0.1 },
      { id: "action", weight: 0.55 },
      { id: "settle", weight: 0.35 },
    ];
  }
  if (
    plan.structureKeysChanged.length > 0 &&
    !plan.highlightOnly
  ) {
    return [
      { id: "highlight", weight: 0.25 },
      { id: "action", weight: 0.5 },
      { id: "settle", weight: 0.25 },
    ];
  }
  if (
    plan.pulseIndices.length ||
    plan.pulseNodes.length ||
    plan.pulseEdges.length
  ) {
    return [
      { id: "highlight", weight: 0.7 },
      { id: "settle", weight: 0.3 },
    ];
  }
  return [{ id: "settle", weight: 1 }];
}

export function planAnimation(diff: StateDiff | null): AnimationPlan {
  if (!diff) return { ...EMPTY };

  const highlightOnly =
    !diff.arrayChanged &&
    !diff.swappedIndices &&
    diff.structureKeysChanged.length === 0 &&
    (diff.operation === "compare" ||
      diff.operation === "highlight" ||
      diff.operation === "focus" ||
      diff.operation === "line");

  const base: Omit<AnimationPlan, "phases"> = {
    pulseIndices: [...diff.highlights.indices],
    pulseNodes: [...diff.highlights.nodes],
    pulseEdges: [...diff.highlights.edges],
    swap: diff.swappedIndices,
    createIds: [...diff.createdEntityIds],
    deleteIds: [...diff.deletedEntityIds],
    structureKeysChanged: diff.structureKeysChanged.map(String),
    focus: diff.focus,
    emphasizeOperation: diff.operation,
    highlightOnly,
  };

  return {
    ...base,
    phases: defaultPhases(base),
  };
}

/** Total phase weight (should be ~1). */
export function planPhaseWeight(plan: AnimationPlan): number {
  return plan.phases.reduce((s, p) => s + p.weight, 0) || 1;
}

/** Duration in seconds for a phase given step budget. */
export function phaseDurationSec(
  plan: AnimationPlan,
  phaseId: AnimationPhaseId,
  stepBudget: number,
): number {
  const phase = plan.phases.find((p) => p.id === phaseId);
  if (!phase) return 0;
  return (phase.weight / planPhaseWeight(plan)) * stepBudget;
}
