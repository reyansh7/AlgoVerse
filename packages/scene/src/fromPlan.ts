import type { AnimationPlan } from "@algoverse/core";
import type { TimelineSpec, TimelineTrack } from "./types";

/** Lift an AnimationPlan into a framework-free TimelineSpec. */
export function timelineFromPlan(
  plan: AnimationPlan,
  stepBudgetSec = 0.65,
): TimelineSpec {
  const tracks: TimelineTrack[] = [];
  let t = 0;
  const total = plan.phases.reduce((s, p) => s + p.weight, 0) || 1;
  for (const phase of plan.phases) {
    const duration = (phase.weight / total) * stepBudgetSec;
    if (plan.swap && phase.id === "action") {
      const [a, b] = plan.swap;
      tracks.push({
        target: `bar-${a}`,
        property: "x",
        from: a,
        to: b,
        phase: phase.id,
        duration,
        delay: t,
        easing: "power2.inOut",
      });
      tracks.push({
        target: `bar-${b}`,
        property: "x",
        from: b,
        to: a,
        phase: phase.id,
        duration,
        delay: t,
        easing: "power2.inOut",
      });
    }
    t += duration;
  }
  return { tracks, duration: t || stepBudgetSec };
}
