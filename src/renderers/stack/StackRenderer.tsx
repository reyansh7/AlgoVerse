"use client";

import { useLayoutEffect, useRef } from "react";
import { gsap } from "@/lib/gsap";
import type { ExecutionState } from "@/core/types/execution";
import type { AnimationPlan } from "@/core/animation/orchestrator";
import { phaseDurationSec } from "@/core/animation/orchestrator";
import { prefersReducedMotion, stepBudgetSec } from "@/lib/visual-language";

interface Props {
  state: ExecutionState;
  previous?: ExecutionState | null;
  mode?: "stack" | "queue";
  speed?: number;
  plan?: AnimationPlan | null;
}

/**
 * Vertical stack — push drops from top, pop flies out.
 * Structure-oriented; no algorithm branches.
 */
export function StackRenderer({
  state,
  previous = null,
  mode = "stack",
  speed = 1,
  plan = null,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const items =
    (mode === "stack" ? state.structures.stack : state.structures.queue) ?? [];
  const prev =
    (mode === "stack"
      ? previous?.structures.stack
      : previous?.structures.queue) ?? [];
  const grew = items.length > prev.length;
  const title = mode === "stack" ? "Stack" : "Queue";

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const cells = root.querySelectorAll<HTMLElement>("[data-cell]");
    if (!cells.length) return;
    const budget = stepBudgetSec(speed);
    const action =
      plan != null
        ? Math.max(phaseDurationSec(plan, "action", budget), 0.16)
        : Math.min(0.28, budget * 0.4);
    gsap.fromTo(
      grew && cells.length ? [cells[cells.length - 1]!] : cells,
      { y: mode === "stack" ? -14 : 8, opacity: 0.35, scale: grew ? 0.94 : 1 },
      {
        y: 0,
        opacity: 1,
        scale: 1,
        duration: action,
        stagger: grew ? 0 : 0.04,
        ease: "power2.out",
        overwrite: "auto",
      },
    );
    return () => {
      gsap.killTweensOf(cells);
    };
  }, [state.step, items.length, mode, speed, plan, grew]);

  return (
    <div
      ref={rootRef}
      className="flex h-full flex-col items-center justify-end gap-1 p-3"
    >
      <p className="mb-1 text-xs uppercase tracking-wide text-text-muted">
        {title}
        {grew ? " · push" : items.length < prev.length ? " · pop" : ""}
      </p>
      <div className="flex w-full max-w-xs flex-col-reverse gap-1">
        {items.map((v, i) => (
          <div
            key={`${i}-${String(v)}`}
            data-cell
            className="rounded border border-white/10 bg-white/5 px-3 py-2 text-center font-mono text-sm"
          >
            {String(v)}
          </div>
        ))}
        {!items.length ? (
          <div className="rounded border border-dashed border-white/15 px-3 py-6 text-center text-xs text-text-muted">
            empty
          </div>
        ) : null}
      </div>
    </div>
  );
}
