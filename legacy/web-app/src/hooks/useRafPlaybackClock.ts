"use client";

import { useEffect, useRef, useCallback } from "react";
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
  /**
   * Called when a step's animation budget is consumed and we're ready for next.
   * Allows hosts to await animation completion before advancing.
   */
  onStepComplete?: () => Promise<void> | void;
}

/**
 * Shared rAF playback clock for Learn and Trace stores.
 * Prefer getStepDelayMs when the host can derive an AnimationPlan budget.
 * Uses onStepComplete callback to ensure animations finish before advancing.
 */
export function useRafPlaybackClock(adapter: RafPlaybackAdapter) {
  const { isPlaying, speed, contentKey } = adapter;
  const isAnimatingRef = useRef(false);
  const stepQueueRef = useRef<Promise<void> | null>(null);
  const lastStepTimeRef = useRef(0);
  const rafRef = useRef(0);

  // Stable adapter ref to avoid stale closures
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;

  const processStep = useCallback(async () => {
    const adapter = adapterRef.current;
    const snap = adapter.getSnapshot();
    
    if (!snap.isPlaying || snap.atEnd) {
      adapter.pause();
      return;
    }

    // Check if we're in an animation that hasn't completed
    if (isAnimatingRef.current) {
      return;
    }

    const stepMs = adapter.getStepDelayMs
      ? adapter.getStepDelayMs()
      : stepIntervalMs(snap.speed);

    // Advance to next frame
    adapter.next();

    // Notify that step advanced - allow host to run animations
    if (adapter.onStepComplete) {
      isAnimatingRef.current = true;
      try {
        await adapter.onStepComplete();
      } finally {
        isAnimatingRef.current = false;
      }
    }

    lastStepTimeRef.current = performance.now();
  }, []);

  const tick = useCallback((now: number) => {
    const adapter = adapterRef.current;
    const snap = adapter.getSnapshot();
    
    if (!snap.isPlaying) return;

    // If currently animating, don't accumulate more steps
    if (isAnimatingRef.current) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }

    const stepMs = adapter.getStepDelayMs
      ? adapter.getStepDelayMs()
      : stepIntervalMs(snap.speed);

    // Use accumulated time approach
    const dt = now - (lastStepTimeRef.current || now);
    const taken = accumulateSteps(0, dt, stepMs);

    // Only advance if we've accumulated enough time for at least one step
    // and no animation is in progress
    if (taken.steps > 0 && !isAnimatingRef.current) {
      processStep();
    }

    rafRef.current = requestAnimationFrame(tick);
  }, [processStep]);

  useEffect(() => {
    if (!isPlaying || contentKey === null || contentKey === 0) return;

    lastStepTimeRef.current = performance.now();
    isAnimatingRef.current = false;
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, speed, contentKey, tick]);
}
