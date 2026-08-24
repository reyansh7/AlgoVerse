"use client";

import { useEffect } from "react";
import { stepIntervalMs } from "@/core/scheduler";
import { accumulateSteps } from "@/engine/playback/clock";

export interface RafPlaybackAdapter {
  isPlaying: boolean;
  speed: number;
  /** Stable key so the effect restarts when content changes. */
  contentKey: string | number | null;
  getSnapshot: () => {
    isPlaying: boolean;
    speed: number;
    atEnd: boolean;
  };
  next: () => void;
  pause: () => void;
  /**
   * Optional per-step delay (ms). When provided, overrides flat stepIntervalMs
   * so AnimationPlan phase budgets can finish before advancing.
   */
  getStepDelayMs?: () => number;
}

/**
 * Shared rAF playback clock for Learn and Trace stores.
 * Prefer getStepDelayMs when the host can derive an AnimationPlan budget.
 */
export function useRafPlaybackClock(adapter: RafPlaybackAdapter) {
  const { isPlaying, speed, contentKey } = adapter;

  useEffect(() => {
    if (!isPlaying || contentKey === null || contentKey === 0) return;

    let raf = 0;
    let last = performance.now();
    let acc = 0;

    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const snap = adapter.getSnapshot();
      const stepMs = adapter.getStepDelayMs
        ? adapter.getStepDelayMs()
        : stepIntervalMs(snap.speed);

      const taken = accumulateSteps(acc, dt, stepMs);
      acc = taken.acc;

      for (let i = 0; i < taken.steps; i++) {
        const s = adapter.getSnapshot();
        if (!s.isPlaying) return;
        if (s.atEnd) {
          adapter.pause();
          return;
        }
        adapter.next();
      }

      if (!adapter.getSnapshot().isPlaying) return;
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, speed, contentKey, adapter]);
}
