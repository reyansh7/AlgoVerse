"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { gsap } from "@/lib/gsap";
import type { ExecutionState } from "@/core/types/execution";
import { prefersReducedMotion, stepBudgetSec } from "@/lib/visual-language";

interface Props {
  state: ExecutionState;
  speed?: number;
}

type TrieShape = {
  root?: string;
  nodes: { id: string; value?: number | string; children?: string[] }[];
};

/** Prefix-path trie visualization driven by Trace trie + highlight nodes. */
export function TrieRenderer({ state, speed = 1 }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trie = state.structures.trie as TrieShape | undefined;
  const nodes = trie?.nodes ?? [];
  const hot = useMemo(
    () => new Set(state.highlights.nodes),
    [state.highlights.nodes]
  );

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return;
    const els = root.querySelectorAll<HTMLElement>("[data-hot='1']");
    if (!els.length) return;
    const budget = stepBudgetSec(speed);
    gsap.fromTo(
      els,
      { scale: 1.12 },
      { scale: 1, duration: Math.min(0.3, budget * 0.4), ease: "power2.out" }
    );
    return () => {
      gsap.killTweensOf(els);
    };
  }, [state.step, speed, hot.size]);

  return (
    <div ref={rootRef} className="flex h-full flex-col gap-3 overflow-auto p-4">
      <p className="text-xs uppercase tracking-wide text-text-muted">Trie</p>
      <div className="flex flex-wrap gap-2">
        {nodes.length === 0 ? (
          <div className="text-xs text-text-muted">empty trie</div>
        ) : (
          nodes.map((n) => (
            <div
              key={n.id}
              data-hot={hot.has(n.id) ? "1" : "0"}
              className="rounded-lg border border-white/10 bg-violet-500/15 px-3 py-2 font-mono text-sm"
              style={{
                outline: hot.has(n.id) ? "2px solid #a78bfa" : undefined,
              }}
            >
              {String(n.value ?? n.id)}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
