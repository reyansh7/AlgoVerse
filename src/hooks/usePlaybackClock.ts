"use client";

import { useMemo } from "react";
import { usePlaybackStore } from "@/store/playback-store";
import { useRafPlaybackClock } from "./useRafPlaybackClock";

/** Learn-mode clock — thin adapter over shared rAF playback. */
export function usePlaybackClock() {
  const isPlaying = usePlaybackStore((s) => s.isPlaying);
  const speed = usePlaybackStore((s) => s.speed);
  const timelineId = usePlaybackStore((s) => s.timeline?.id ?? null);

  const adapter = useMemo(
    () => ({
      isPlaying,
      speed,
      contentKey: timelineId,
      getSnapshot: () => {
        const store = usePlaybackStore.getState();
        const len = store.timeline?.states.length ?? 0;
        return {
          isPlaying: store.isPlaying,
          speed: store.speed,
          atEnd: len === 0 || store.currentStep >= len - 1,
        };
      },
      next: () => usePlaybackStore.getState().next(),
      pause: () => usePlaybackStore.getState().pause(),
    }),
    [isPlaying, speed, timelineId],
  );

  useRafPlaybackClock(adapter);
}
