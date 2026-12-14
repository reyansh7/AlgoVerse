"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * Avoid SSR/client mismatches from zustand persist / localStorage.
 *
 * Uses a server snapshot of `false` and a client snapshot of `true`, so the
 * flag flips exactly at hydration without an effect or a cascading re-render.
 */
export function useHasMounted() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
