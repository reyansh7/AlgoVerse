"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { gsap } from "@/lib/gsap";
import type { ExecutionState } from "@/core/types/execution";
import { prefersReducedMotion, stepBudgetSec } from "@/lib/visual-language";

interface Props {
  state: ExecutionState;
  speed?: number;
}

/**
 * Hash map buckets — lookup/write pulse. Structure-oriented only.
 */
export function HashMapRenderer({ state, speed = 1 }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const map = state.structures.hashmap ?? {};
  const entries = useMemo(() => Object.entries(map), [map]);
  const activeKeys = useMemo(() => {
    const kinds = state.highlights.indexKinds ?? {};
    // Variable __key marks lookup focus when present.
    const k = state.variables.__key;
    return typeof k === "string" ? new Set([k]) : new Set<string>();
  }, [state.highlights.indexKinds, state.variables.__key]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const hot = root.querySelectorAll<HTMLElement>("[data-hot='1']");
    if (!hot.length) return;
    const budget = stepBudgetSec(speed);
    gsap.fromTo(
      hot,
      { scale: 1.08, backgroundColor: "rgba(96,165,250,0.35)" },
      { scale: 1, duration: Math.min(0.35, budget * 0.5), ease: "power2.out" },
    );
    return () => {
      gsap.killTweensOf(hot);
    };
  }, [state.step, speed, entries.length]);

  return (
    <div ref={rootRef} className="flex h-full flex-col gap-2 overflow-auto p-3">
      <p className="text-xs uppercase tracking-wide text-text-muted">HashMap</p>
      <div className="grid gap-1">
        {entries.length === 0 ? (
          <div className="rounded border border-dashed border-white/15 px-3 py-4 text-center text-xs text-text-muted">
            empty map
          </div>
        ) : (
          entries.map(([key, value]) => {
            const hot = activeKeys.has(key) || state.operation === "write";
            return (
              <div
                key={key}
                data-hot={hot ? "1" : "0"}
                className="flex items-center justify-between rounded border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-sm"
              >
                <span className="text-sky-300">{key}</span>
                <span className="text-text-muted">→</span>
                <span>{String(value)}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
