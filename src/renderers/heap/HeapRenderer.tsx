"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { gsap } from "@/lib/gsap";
import type { ExecutionState } from "@/core/types/execution";
import type { AnimationPlan } from "@/core/animation/orchestrator";
import { phaseDurationSec } from "@/core/animation/orchestrator";
import { prefersReducedMotion, stepBudgetSec } from "@/lib/visual-language";
import { layoutIndexTree } from "@/renderers/primitives/indexLayout";

interface Props {
  state: ExecutionState;
  previous?: ExecutionState | null;
  speed?: number;
  plan?: AnimationPlan | null;
  /** Compact secondary strip vs full primary stage. */
  compact?: boolean;
}

const VB_W = 640;
const VB_H = 360;
const R = 22;

/**
 * Dense-vector hierarchical view (complete binary tree by index).
 * Driven only by structures.heap | structures.array + highlights + AnimationPlan.
 */
export function HeapRenderer({
  state,
  previous = null,
  speed = 1,
  plan = null,
  compact = false,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const heap = state.structures.heap ?? state.structures.array ?? [];
  const kinds = state.highlights.indexKinds ?? {};
  const sorted = new Set(state.highlights.sorted ?? []);

  const { nodes, positions } = useMemo(
    () => layoutIndexTree(heap, VB_W, compact ? 220 : VB_H),
    [heap, compact],
  );

  const edges = useMemo(() => {
    const list: { from: number; to: number }[] = [];
    for (const n of nodes) {
      if (n.parentIndex !== null) list.push({ from: n.parentIndex, to: n.index });
    }
    return list;
  }, [nodes]);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || prefersReducedMotion()) return;

    const active = svg.querySelectorAll<SVGElement>("[data-active='1']");
    if (!active.length) return;

    const budget = stepBudgetSec(speed);
    const actionSec = plan
      ? phaseDurationSec(plan, "action", budget)
      : Math.min(0.32, budget * 0.45);
    const highlightSec = plan
      ? phaseDurationSec(plan, "highlight", budget)
      : Math.max(0.18, budget * 0.35);

    if (plan?.swap) {
      const [a, b] = plan.swap;
      const elA = svg.querySelector<SVGGElement>(`[data-index='${a}']`);
      const elB = svg.querySelector<SVGGElement>(`[data-index='${b}']`);
      const posA = positions.get(a);
      const posB = positions.get(b);
      if (elA && elB && posA && posB) {
        const dx = posB.cx - posA.cx;
        const dy = posB.cy - posA.cy;
        gsap.fromTo(
          elA,
          { x: dx, y: dy },
          { x: 0, y: 0, duration: actionSec, ease: "power2.inOut" },
        );
        gsap.fromTo(
          elB,
          { x: -dx, y: -dy },
          { x: 0, y: 0, duration: actionSec, ease: "power2.inOut" },
        );
        return () => {
          gsap.killTweensOf([elA, elB]);
        };
      }
    }

    gsap.fromTo(
      active,
      { scale: 1.12 },
      {
        scale: 1,
        duration: Math.max(0.18, highlightSec),
        stagger: 0.03,
        ease: "power2.out",
        transformOrigin: "50% 50%",
      },
    );
    return () => {
      gsap.killTweensOf(svg.querySelectorAll("[data-index]"));
    };
  }, [state.step, speed, heap, plan, positions, previous]);

  const viewH = compact ? 220 : VB_H;

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 p-2">
      <p className="text-xs uppercase tracking-wide text-text-muted">
        Structure · index tree
      </p>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${viewH}`}
        className="h-full max-h-full w-full"
        role="img"
        aria-label="Hierarchical index structure"
      >
        {edges.map(({ from, to }) => {
          const a = positions.get(from);
          const b = positions.get(to);
          if (!a || !b) return null;
          const hot =
            Boolean(kinds[from]) ||
            Boolean(kinds[to]) ||
            sorted.has(from) ||
            sorted.has(to);
          return (
            <line
              key={`${from}-${to}`}
              x1={a.cx}
              y1={a.cy}
              x2={b.cx}
              y2={b.cy}
              stroke={hot ? "rgba(46, 230, 166, 0.55)" : "rgba(148, 163, 184, 0.35)"}
              strokeWidth={hot ? 2.5 : 1.5}
            />
          );
        })}
        {nodes.map((n) => {
          const p = positions.get(n.index);
          if (!p) return null;
          const kind = kinds[n.index];
          const active = Boolean(kind) || sorted.has(n.index);
          const fill =
            kind === "comparing"
              ? "rgba(251, 146, 60, 0.35)"
              : kind === "swapped"
                ? "rgba(46, 230, 166, 0.35)"
                : kind === "write"
                  ? "rgba(96, 165, 250, 0.35)"
                  : sorted.has(n.index)
                    ? "rgba(52, 211, 153, 0.25)"
                    : "rgba(16, 24, 38, 0.9)";
          const stroke =
            kind === "comparing"
              ? "#fb923c"
              : kind === "swapped"
                ? "#2ee6a6"
                : active
                  ? "#94a3b8"
                  : "rgba(148, 163, 184, 0.35)";
          return (
            <g
              key={n.index}
              data-index={n.index}
              data-active={active ? "1" : "0"}
              transform={`translate(${p.cx}, ${p.cy})`}
            >
              <circle
                r={R}
                fill={fill}
                stroke={stroke}
                strokeWidth={active ? 2.5 : 1.5}
              />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-white font-mono text-[13px]"
                style={{ fontSize: 13 }}
              >
                {String(n.value)}
              </text>
              <text
                y={R + 14}
                textAnchor="middle"
                className="fill-slate-400 font-mono"
                style={{ fontSize: 10 }}
              >
                [{n.index}]
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
