"use client";

import { useMemo, useRef, useCallback } from "react";
import { usePlayerStore } from "@/store/playerStore";
import { useTraceStore } from "@/store/traceStore";
import { frameToExecutionState } from "@/engine/state";
import { diffStates } from "@/core/animation/diff";
import { planAnimation } from "@/core/animation/orchestrator";
import { stepDelayMs } from "@/engine/playback";
import { presentationFromMetadata } from "@/core/trace/presentation";
import { useRafPlaybackClock } from "./useRafPlaybackClock";

/** Trace-mode clock — advances after the current step's AnimationPlan budget. */
export function useTracePlaybackClock() {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const speed = usePlayerStore((s) => s.speed);
  const frameCount = usePlayerStore((s) => s.frames.length);
  const animationFrameRef = useRef<Promise<void> | null>(null);

  const adapter = useMemo(
    () => ({
      isPlaying,
      speed,
      contentKey: frameCount,
      getSnapshot: () => {
        const store = usePlayerStore.getState();
        return {
          isPlaying: store.isPlaying,
          speed: store.speed,
          atEnd:
            store.frames.length === 0 ||
            store.currentStep >= store.frames.length - 1,
        };
      },
      getStepDelayMs: () => {
        const store = usePlayerStore.getState();
        const presentation = presentationFromMetadata(
          (useTraceStore.getState().document?.metadata as
            | Record<string, unknown>
            | undefined) ?? null,
        );
        const curr = frameToExecutionState(
          store.frames[store.currentStep] ?? null,
          presentation,
        );
        const prev =
          store.currentStep > 0
            ? frameToExecutionState(
                store.frames[store.currentStep - 1] ?? null,
                presentation,
              )
            : null;
        const plan = planAnimation(diffStates(prev, curr));
        return stepDelayMs(store.speed, plan);
      },
      next: () => usePlayerStore.getState().next(),
      pause: () => usePlayerStore.getState().pause(),
      onStepComplete: async () => {
        // Wait for the animation frame to complete
        // This gives renderers time to run their GSAP animations
        await new Promise((resolve) => {
          requestAnimationFrame(() => {
            // Small delay to ensure GSAP has started
            setTimeout(resolve, 16);
          });
        });
        
        // Wait for any pending GSAP tweens to complete
        const { gsap } = await import("@/lib/gsap");
        await gsap.globalTimeline.empty();
      },
    }),
    [isPlaying, speed, frameCount],
  );

  useRafPlaybackClock(adapter);
}
