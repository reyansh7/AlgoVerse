import type { AnimationPlan, AnimationPhaseId } from "@algoverse/core";
import type { TimelineSpec, TimelineTrack } from "./types";

/**
 * Lift an AnimationPlan into a framework-free TimelineSpec.
 *
 * Tracks are generic and event-semantic — never algorithm-specific:
 *   SWAP     → identity-preserving x exchange (action)
 *   COMPARE /
 *   READ /
 *   WRITE    → emphasis pulse on the highlighted targets (highlight+settle)
 *   CREATE   → entrance (opacity/scale rise, action)
 *   DELETE   → exit (opacity fade, action)
 *   FOCUS    → controlled emphasis on the attention target
 *
 * Tracks describe visual transitions only. They never carry state: the
 * renderer's committed scene must already equal the canonical frame, so an
 * interrupted or skipped timeline still lands exactly on the trace-derived
 * state (animation-correctness invariant, RENDERER_API.md §5).
 */

const EASE_MOVE = "power2.inOut";
const EASE_IN = "power2.in";
const EASE_OUT = "power2.out";

const PULSE_SCALE = 1.08;
const FOCUS_SCALE = 1.05;

interface Window {
  delay: number;
  duration: number;
}

/** Time window of one phase inside the step budget. */
function phaseWindow(
  plan: AnimationPlan,
  id: AnimationPhaseId,
  stepBudgetSec: number,
): Window {
  const total = plan.phases.reduce((s, p) => s + p.weight, 0) || 1;
  let elapsed = 0;
  for (const p of plan.phases) {
    const duration = (p.weight / total) * stepBudgetSec;
    if (p.id === id) return { delay: elapsed, duration };
    elapsed += duration;
  }
  return { delay: elapsed, duration: 0 };
}

/** Index-targeted entities render as array bars in the canonical scene. */
function indexTarget(i: number): string {
  return `bar-${i}`;
}

export function timelineFromPlan(
  plan: AnimationPlan,
  stepBudgetSec = 0.65,
): TimelineSpec {
  const tracks: TimelineTrack[] = [];

  const push = (
    target: string,
    property: TimelineTrack["property"],
    from: number | string,
    to: number | string,
    phase: AnimationPhaseId,
    win: Window,
    easing: string,
  ) => {
    if (win.duration <= 0) return;
    tracks.push({
      target,
      property,
      from,
      to,
      phase,
      duration: win.duration,
      delay: win.delay,
      easing,
    });
  };

  // SWAP — coordinated, identity-preserving movement of both slots.
  if (plan.swap) {
    const [a, b] = plan.swap;
    const action = phaseWindow(plan, "action", stepBudgetSec);
    push(indexTarget(a), "x", a, b, "action", action, EASE_MOVE);
    push(indexTarget(b), "x", b, a, "action", action, EASE_MOVE);
  }

  // COMPARE / READ / WRITE pulses — brief emphasis, then release.
  if (plan.pulseIndices.length || plan.pulseNodes.length) {
    const up = phaseWindow(plan, "highlight", stepBudgetSec);
    const down = phaseWindow(plan, "settle", stepBudgetSec);
    for (const i of plan.pulseIndices) {
      push(indexTarget(i), "scale", 1, PULSE_SCALE, "highlight", up, EASE_OUT);
      push(indexTarget(i), "scale", PULSE_SCALE, 1, "settle", down, EASE_IN);
    }
    for (const id of plan.pulseNodes) {
      push(id, "scale", 1, PULSE_SCALE, "highlight", up, EASE_OUT);
      push(id, "scale", PULSE_SCALE, 1, "settle", down, EASE_IN);
    }
  }

  // Edge traversal / relationship emphasis.
  if (plan.pulseEdges.length) {
    const up = phaseWindow(plan, "highlight", stepBudgetSec);
    const down = phaseWindow(plan, "settle", stepBudgetSec);
    for (const id of plan.pulseEdges) {
      push(id, "opacity", 0.4, 1, "highlight", up, EASE_OUT);
      push(id, "opacity", 1, 0.7, "settle", down, EASE_IN);
    }
  }

  // CREATE — elegant entrance.
  if (plan.createIds.length) {
    const action = phaseWindow(plan, "action", stepBudgetSec);
    for (const id of plan.createIds) {
      push(id, "opacity", 0, 1, "action", action, EASE_OUT);
      push(id, "scale", 0.6, 1, "action", action, EASE_OUT);
    }
  }

  // DELETE — clear exit.
  if (plan.deleteIds.length) {
    const action = phaseWindow(plan, "action", stepBudgetSec);
    for (const id of plan.deleteIds) {
      push(id, "opacity", 1, 0, "action", action, EASE_IN);
    }
  }

  // FOCUS — single controlled emphasis on the attention target.
  if (plan.focus && !plan.swap) {
    const target = plan.focus.entity
      ? plan.focus.entity
      : typeof plan.focus.index === "number"
        ? indexTarget(plan.focus.index)
        : null;
    if (target) {
      const up = phaseWindow(plan, "highlight", stepBudgetSec);
      const down = phaseWindow(plan, "settle", stepBudgetSec);
      push(target, "scale", 1, FOCUS_SCALE, "highlight", up, EASE_OUT);
      push(target, "scale", FOCUS_SCALE, 1, "settle", down, EASE_IN);
    }
  }

  let duration = 0;
  for (const t of tracks) duration = Math.max(duration, t.delay + t.duration);

  return { tracks, duration: duration || stepBudgetSec };
}
