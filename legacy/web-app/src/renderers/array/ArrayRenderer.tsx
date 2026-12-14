"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { gsap } from "@/lib/gsap";
import type { ExecutionState } from "@/core/types/execution";
import { diffStates } from "@/core/animation/diff";
import { phaseDurationSec, planAnimation } from "@/core/animation/orchestrator";
import { barColor } from "@/lib/highlight-colors";
import { cn } from "@/lib/cn";
import {
  HIGHLIGHT_COLORS,
  MOTION,
  prefersReducedMotion,
  stepBudgetSec,
} from "@/lib/visual-language";
import { detectSwap, nextBarIdentities, type ArrayValue } from "./barIdentity";

interface Props {
  state: ExecutionState | null;
  previous: ExecutionState | null;
  /** Playback speed — keeps tweens inside the step interval. */
  speed?: number;
}

interface BarItem {
  /** Stable identity — follows the value through swaps. */
  id: string;
  value: number | string;
  index: number;
}

interface IdentityState {
  step: number | null;
  ids: string[];
}

const GAP = 6;
const TRACK_H = 260;
/** Vertical chrome around the track: value label, index chip, pointer row. */
const TRACK_CHROME_H = 110;
const MIN_TRACK_H = 48;

export function ArrayRenderer({ state, previous, speed = 1 }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const cellRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pointerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const mounted = useRef(false);
  const lastStep = useRef<number | null>(null);
  const [idState, setIdState] = useState<IdentityState>({
    step: null,
    ids: [],
  });
  // Adaptive track height — compact strips (heap storage, split views) get a
  // proportionally shorter track instead of clipped bars.
  const [trackH, setTrackH] = useState(TRACK_H);
  const [cramped, setCramped] = useState(false);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const contentH = entries[0].contentRect.height;
      setCramped(contentH < 220);
      const available = contentH - (contentH < 220 ? 12 : 56) - TRACK_CHROME_H;
      setTrackH(
        Math.max(MIN_TRACK_H, Math.min(TRACK_H, Math.floor(available)))
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const array = useMemo(
    () => (state?.structures.array ?? []) as ArrayValue[],
    [state]
  );
  const kinds = state?.highlights.indexKinds ?? {};
  const sorted = useMemo(
    () => state?.highlights.sorted ?? [],
    [state?.highlights.sorted]
  );
  const sortedSet = useMemo(() => new Set(sorted), [sorted]);
  const variables = state?.variables ?? {};
  const operation = state?.operation ?? "";
  const step = state?.step;

  const num = (key: string) =>
    typeof variables[key] === "number" ? (variables[key] as number) : null;
  // Search / partition bounds — accept both lo/hi and left/right aliases.
  // Ignore non-numeric left/right (e.g. merge half-array copies).
  const leftBound = num("lo") ?? num("low") ?? num("start") ?? num("left");
  const rightBound = num("hi") ?? num("high") ?? num("end") ?? num("right");
  const mid = num("mid");
  const iVar = num("i");
  const jVar = num("j");
  const pivotIdx =
    num("pivot_index") ??
    (typeof variables.pivot === "number" &&
    Number.isInteger(variables.pivot) &&
    (variables.pivot as number) >= 0 &&
    (variables.pivot as number) < (state?.structures.array?.length ?? 0)
      ? (variables.pivot as number)
      : null);

  const maxValue = useMemo(() => {
    const nums = array.filter((v): v is number => typeof v === "number");
    return nums.length ? Math.max(...nums, 1) : 1;
  }, [array]);

  const n = array.length;
  const cellW = n > 14 ? 36 : n > 10 ? 44 : 54;
  const slot = cellW + GAP;
  const trackWidth = Math.max(n * slot - GAP, 0);

  /** Closed [lo,hi] for search; half-open [lo,hi) when hi === n (merge ranges). */
  const rangeExclusive =
    leftBound !== null && rightBound !== null && rightBound >= n && n > 0;
  const hasRange =
    leftBound !== null &&
    rightBound !== null &&
    (rangeExclusive ? rightBound > leftBound : rightBound >= leftBound);
  const inActiveRange = (index: number) => {
    if (!hasRange || leftBound === null || rightBound === null) return true;
    if (rangeExclusive) return index >= leftBound && index < rightBound;
    return index >= leftBound && index <= rightBound;
  };

  // Derive stable bar identities for this step (state, not refs — lint-safe).
  let identities = idState.ids;
  if (step !== undefined && step !== idState.step) {
    const prevArr = previous?.structures.array as ArrayValue[] | undefined;
    const jumpScrub =
      idState.step !== null && Math.abs(step - idState.step) > 1;
    const reset =
      idState.step === null ||
      jumpScrub ||
      idState.ids.length !== n ||
      !prevArr ||
      prevArr.length !== n;
    identities = nextBarIdentities(idState.ids, prevArr, array, { reset });
    setIdState({ step, ids: identities });
  } else if (n === 0 && identities.length) {
    identities = [];
    if (idState.ids.length) setIdState({ step: step ?? null, ids: [] });
  }

  const items: BarItem[] = useMemo(
    () =>
      array.map((value, index) => ({
        id: identities[index] ?? `bar-${index}`,
        value,
        index,
      })),
    [array, identities]
  );

  const heightFor = (value: number | string) => {
    if (typeof value !== "number") return 56;
    return Math.max((value / maxValue) * (trackH - 36), 12);
  };

  const pointers = useMemo(() => {
    const list: { key: string; label: string; index: number; color: string }[] =
      [];
    if (leftBound !== null)
      list.push({
        key: "L",
        label: "lo",
        index: leftBound,
        color: HIGHLIGHT_COLORS.left,
      });
    if (rightBound !== null && !rangeExclusive)
      list.push({
        key: "R",
        label: "hi",
        index: rightBound,
        color: HIGHLIGHT_COLORS.right,
      });
    if (rightBound !== null && rangeExclusive && rightBound > 0)
      list.push({
        key: "R",
        label: "hi",
        index: Math.min(rightBound - 1, Math.max(n - 1, 0)),
        color: HIGHLIGHT_COLORS.right,
      });
    if (mid !== null)
      list.push({
        key: "M",
        label: "mid",
        index: mid,
        color: HIGHLIGHT_COLORS.current,
      });
    if (pivotIdx !== null)
      list.push({
        key: "P",
        label: "pivot",
        index: pivotIdx,
        color: HIGHLIGHT_COLORS.pivot,
      });
    if (iVar !== null)
      list.push({
        key: "i",
        label: "i",
        index: iVar,
        color: HIGHLIGHT_COLORS.selected,
      });
    if (jVar !== null)
      list.push({
        key: "j",
        label: "j",
        index: jVar,
        color: HIGHLIGHT_COLORS.comparing,
      });
    return list;
  }, [leftBound, rightBound, mid, iVar, jVar, pivotIdx, rangeExclusive, n]);

  useLayoutEffect(() => {
    if (!state || step === undefined || n === 0) return;

    const diff = diffStates(previous, state);
    const plan = planAnimation(diff);
    const first = !mounted.current;
    mounted.current = true;

    const reduced = prefersReducedMotion();
    const jumpScrub =
      lastStep.current !== null && Math.abs(step - lastStep.current) > 1;
    lastStep.current = step;

    const instant = first || reduced || jumpScrub;
    const budget = stepBudgetSec(speed);
    // Orchestrator phases drive timing — ArrayRenderer is the reference consumer.
    const actionDur = instant
      ? 0
      : phaseDurationSec(plan, "action", budget) || budget * 0.5;
    const highlightDur = instant
      ? 0
      : phaseDurationSec(plan, "highlight", budget) || budget * 0.35;
    const settleDur = instant
      ? 0
      : phaseDurationSec(plan, "settle", budget) || budget * 0.2;
    const colorDur = instant
      ? 0
      : Math.min(0.28, highlightDur || budget * 0.45);
    const moveDur = instant ? 0 : Math.min(0.42, actionDur || budget * 0.7);
    const swapLift = instant ? 0 : Math.min(0.18, settleDur || budget * 0.28);
    const swapSlide = instant ? 0 : Math.min(0.36, actionDur || budget * 0.55);
    const pulseDur = instant
      ? 0
      : Math.min(0.16, highlightDur || budget * 0.22);
    const pulseOps = new Set([
      "compare",
      "highlight",
      "swap",
      "write",
      "focus",
    ]);

    const prevArr = previous?.structures.array as ArrayValue[] | undefined;
    const swap = plan.swap ?? detectSwap(prevArr, array);

    for (const item of items) {
      const { index, id } = item;
      const el = cellRefs.current.get(id);
      if (!el || index >= n) continue;
      const targetX = index * slot;
      const bar = el.querySelector<HTMLElement>("[data-bar]");
      const targetH = heightFor(array[index]!);
      const color = barColor(index, kinds, sorted);
      const active =
        Boolean(kinds[index]) ||
        sortedSet.has(index) ||
        (hasRange && inActiveRange(index));
      const outside = hasRange && !inActiveRange(index);

      if (bar) {
        gsap.to(bar, {
          height: targetH,
          backgroundColor: color,
          duration: colorDur,
          opacity: outside ? 0.22 : active ? 1 : 0.55,
          ease: MOTION.easeDefault,
          overwrite: "auto",
        });
      }

      const label = el.querySelector<HTMLElement>("[data-val]");
      if (label) {
        gsap.to(label, {
          color,
          duration: colorDur,
          overwrite: "auto",
        });
      }

      const idxEl = el.querySelector<HTMLElement>("[data-idx]");
      if (idxEl) {
        gsap.to(idxEl, {
          color,
          backgroundColor: `${color}18`,
          borderBottomColor: kinds[index] ? `${color}66` : "transparent",
          duration: colorDur,
          overwrite: "auto",
        });
      }

      const swapping = Boolean(
        swap && (index === swap[0] || index === swap[1])
      );

      if (instant) {
        gsap.killTweensOf(el);
        gsap.set(el, { x: targetX, y: 0, scale: 1, zIndex: 1 });
        continue;
      }

      if (swapping && swap) {
        // Identity already resides on this DOM node at its previous x.
        // Animate to the new slot — never teleport x before the tween.
        const currentX = Number(gsap.getProperty(el, "x")) || 0;
        if (Math.abs(currentX - targetX) < 0.5) {
          const fromIndex = index === swap[0] ? swap[1] : swap[0];
          gsap.set(el, { x: fromIndex * slot, y: 0 });
        }
        const lift = index === swap[0] ? -32 : 32;
        gsap.killTweensOf(el);
        gsap
          .timeline({ defaults: { overwrite: "auto" } })
          .set(el, { zIndex: 20 })
          .to(el, { y: lift, duration: swapLift, ease: MOTION.easeDefault })
          .to(
            el,
            { x: targetX, duration: swapSlide, ease: MOTION.easeSwap },
            "<0.04"
          )
          .to(el, {
            y: 0,
            duration: swapLift,
            ease: "back.out(1.6)",
          })
          .set(el, { zIndex: 1 });
      } else {
        gsap.to(el, {
          x: targetX,
          y: 0,
          duration: moveDur,
          ease: "power3.out",
          overwrite: "auto",
        });
      }

      if (
        kinds[index] &&
        (plan.pulseIndices.includes(index) ||
          pulseOps.has(plan.emphasizeOperation) ||
          pulseOps.has(operation))
      ) {
        gsap.fromTo(
          el,
          { scale: 1 },
          {
            scale: MOTION.pulseScale,
            duration: pulseDur,
            yoyo: true,
            repeat: 1,
            ease: MOTION.easePulse,
            overwrite: false,
            delay: colorDur * 0.35,
          }
        );
      }
    }

    for (const p of pointers) {
      const el = pointerRefs.current.get(p.key);
      if (!el) continue;
      const clamped = Math.min(Math.max(p.index, 0), n - 1);
      gsap.to(el, {
        x: clamped * slot + cellW / 2,
        opacity: p.index === clamped ? 1 : 0.45,
        duration: instant ? 0 : Math.min(0.4, budget * 0.65),
        ease: instant ? "none" : "back.out(1.4)",
        overwrite: "auto",
      });
    }
    // heightFor is a pure closure over maxValue/trackH — listed via maxValue instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional step-driven animation
  }, [
    step,
    state,
    previous,
    array,
    items,
    kinds,
    sorted,
    sortedSet,
    operation,
    pointers,
    n,
    slot,
    cellW,
    maxValue,
    speed,
    trackH,
  ]);

  if (!array.length) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center text-text-muted">
        No array in current state
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex h-full min-h-0 w-full flex-col items-center justify-center gap-3 overflow-x-auto px-4",
        cramped ? "py-1" : "pb-4 pt-10"
      )}
    >
      <div
        ref={trackRef}
        className="relative shrink-0"
        style={{ width: trackWidth, height: trackH + TRACK_CHROME_H }}
      >
        {hasRange &&
          leftBound !== null &&
          rightBound !== null &&
          (rangeExclusive
            ? rightBound > leftBound
            : rightBound >= leftBound) && (
            <div
              className="pointer-events-none absolute rounded-xl border border-sky-400/25 bg-sky-400/10 transition-all duration-500"
              style={{
                left: leftBound * slot - 4,
                width:
                  (rangeExclusive
                    ? Math.max(rightBound - leftBound, 1)
                    : rightBound - leftBound) *
                    slot +
                  cellW +
                  8,
                top: 0,
                height: trackH + 8,
              }}
            />
          )}

        {items.map((item) => {
          const { value, index } = item;
          const color = barColor(index, kinds, sorted);
          const active =
            Boolean(kinds[index]) ||
            sortedSet.has(index) ||
            (hasRange && inActiveRange(index));
          const outside = hasRange && !inActiveRange(index);
          return (
            <div
              key={item.id}
              ref={(el) => {
                if (el) cellRefs.current.set(item.id, el);
                else cellRefs.current.delete(item.id);
              }}
              className="absolute top-0 flex flex-col items-center will-change-transform"
              style={{ width: cellW, left: 0, height: trackH + 28 }}
            >
              <span
                data-val
                className="mb-1.5 font-mono text-[11px] font-semibold tabular-nums"
                style={{ color, opacity: outside ? 0.35 : 1 }}
              >
                {value}
              </span>
              <div className="flex w-full flex-1 items-end">
                <div
                  data-bar
                  className="w-full rounded-t-md"
                  style={{
                    height: heightFor(value),
                    backgroundColor: color,
                    opacity: outside ? 0.22 : active ? 1 : 0.55,
                  }}
                />
              </div>
              <span
                data-idx
                className="mt-1.5 w-full rounded-md py-0.5 text-center font-mono text-[10px]"
                style={{
                  color,
                  opacity: outside ? 0.35 : 1,
                  backgroundColor: `${color}18`,
                  borderBottom: kinds[index]
                    ? `2px solid ${color}66`
                    : "2px solid transparent",
                }}
              >
                {index}
              </span>
            </div>
          );
        })}

        <div className="absolute left-0" style={{ top: trackH + 40 }}>
          {pointers.map((p, order) => (
            <div
              key={p.key}
              ref={(el) => {
                if (el) pointerRefs.current.set(p.key, el);
                else pointerRefs.current.delete(p.key);
              }}
              className="absolute will-change-transform"
              style={{ left: -12, top: order * 20 }}
            >
              <div
                className="flex h-5 min-w-6 items-center justify-center rounded-md border px-1.5 font-mono text-[10px] font-semibold"
                style={{
                  color: p.color,
                  borderColor: `${p.color}99`,
                  backgroundColor: `${p.color}22`,
                }}
              >
                {p.label}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
