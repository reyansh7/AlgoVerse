/**
 * Pure playback-clock stepper — shared by the rAF hook and unit tests.
 * No DOM. Fake timers can drive `now` / `dt`.
 */

/**
 * Fold elapsed time into the accumulator and return how many full steps
 * fit. Hosts apply play/pause/at-end policy around each step.
 */
export function accumulateSteps(
  acc: number,
  dt: number,
  stepMs: number,
): { acc: number; steps: number } {
  if (stepMs <= 0) return { acc: 0, steps: 0 };
  let nextAcc = acc + Math.max(0, dt);
  let steps = 0;
  while (nextAcc >= stepMs) {
    nextAcc -= stepMs;
    steps += 1;
  }
  return { acc: nextAcc, steps };
}
