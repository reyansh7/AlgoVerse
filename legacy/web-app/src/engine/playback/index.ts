/**
 * Playback helpers shared by Learn and Trace clocks.
 * Animation-aware stepping: honor orchestrator phase budgets.
 */

import type { AnimationPlan } from "@/core/animation/orchestrator";
import { planPhaseWeight } from "@/core/animation/orchestrator";
import { stepBudgetSec } from "@/lib/visual-language";

export { accumulateSteps } from "./clock";

/** Milliseconds to wait for the current step's animation budget. */
export function stepDelayMs(speed: number, plan?: AnimationPlan | null): number {
  const budget = stepBudgetSec(speed);
  if (!plan || !plan.phases.length) {
    return Math.max(120, budget * 1000);
  }
  const weight = planPhaseWeight(plan);
  return Math.max(120, (budget * weight) * 1000);
}

/** Whether scrubbing should skip motion (teleport). */
export function shouldSkipMotion(opts: {
  jumping: boolean;
  reducedMotion: boolean;
}): boolean {
  return opts.jumping || opts.reducedMotion;
}
