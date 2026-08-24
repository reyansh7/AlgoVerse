"use client";

import { useLayoutEffect, useRef } from "react";
import { gsap } from "@/lib/gsap";
import { cn } from "@/lib/cn";
import type { ExecutionState } from "@/core/types/execution";
import type { AnimationPlan } from "@/core/animation/orchestrator";
import { phaseDurationSec } from "@/core/animation/orchestrator";
import {
  MOTION,
  prefersReducedMotion,
  stepBudgetSec,
} from "@/lib/visual-language";

interface Props {
  state: ExecutionState | null;
  previous?: ExecutionState | null;
  mode?: "queue" | "stack";
  speed?: number;
  plan?: AnimationPlan | null;
}

export function QueueStackRenderer({
  state,
  previous = null,
  mode = "queue",
  speed = 1,
  plan = null,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const items =
    mode === "queue"
      ? (state?.structures.queue ?? [])
      : (state?.structures.stack ?? []);
  const prevItems =
    mode === "queue"
      ? (previous?.structures.queue ?? [])
      : (previous?.structures.stack ?? []);
  const step = state?.step;
  const grew = items.length > prevItems.length;
  const shrank = items.length < prevItems.length;

  useLayoutEffect(() => {
    if (!ref.current) return;
    const els = ref.current.querySelectorAll<HTMLElement>("[data-item]");
    if (!els.length) return;
    gsap.killTweensOf(els);
    if (prefersReducedMotion()) {
      gsap.set(els, { x: 0, y: 0, opacity: 1 });
      return;
    }

    const budget = stepBudgetSec(speed);
    const action =
      plan != null
        ? Math.max(phaseDurationSec(plan, "action", budget), 0.18)
        : 0.3;

    // Enqueue / push: emphasize the entering end.
    // Dequeue / pop: slide remaining items to close the gap.
    const enterFromX = mode === "queue" ? (grew ? 28 : 12) : 0;
    const enterFromY = mode === "stack" ? (grew ? 18 : 8) : 0;
    const target =
      grew && els.length
        ? mode === "queue"
          ? [els[els.length - 1]!]
          : [els[0]!]
        : Array.from(els);

    gsap.fromTo(
      target,
      {
        x: shrank && mode === "queue" ? -12 : enterFromX,
        y: shrank && mode === "stack" ? -10 : enterFromY,
        opacity: grew || shrank ? 0.35 : 0.55,
        scale: grew ? 0.92 : 1,
      },
      {
        x: 0,
        y: 0,
        opacity: 1,
        scale: 1,
        duration: action,
        stagger: grew || shrank ? 0 : 0.03,
        ease: MOTION.easeDefault,
        overwrite: "auto",
      },
    );
    return () => {
      gsap.killTweensOf(els);
    };
  }, [step, items.length, mode, speed, plan, grew, shrank]);

  return (
    <div
      ref={ref}
      className="flex flex-col gap-2 rounded-xl border border-border-glass bg-black/40 p-3 backdrop-blur-md"
    >
      <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-text-muted">
        <span>{mode}</span>
        <span>
          {items.length} items
          {grew ? " · in" : shrank ? " · out" : ""}
        </span>
      </div>
      <div
        className={cn(
          "flex gap-2",
          mode === "stack"
            ? "flex-col-reverse items-stretch"
            : "flex-row flex-wrap items-center",
        )}
      >
        {items.length === 0 && (
          <span className="text-xs text-text-muted">empty</span>
        )}
        {items.map((item, i) => (
          <div
            key={`${item}-${i}-${items.length}`}
            data-item
            className="rounded-lg border border-accent-2/40 bg-accent-2/15 px-3 py-2 font-mono text-sm text-accent-2 will-change-transform"
          >
            {String(item)}
          </div>
        ))}
      </div>
    </div>
  );
}
