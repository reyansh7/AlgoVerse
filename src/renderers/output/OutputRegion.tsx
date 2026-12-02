"use client";

import type { ExecutionState } from "@/core/types/execution";

interface Props {
  state: ExecutionState;
  label?: string;
}

/**
 * Generic destination / result lane — extracted, sorted, or processed values.
 * Driven by structures.output only.
 */
export function OutputRegion({ state, label = "Result" }: Props) {
  const out = state.structures.output ?? [];
  if (!out.length) {
    return (
      <div className="flex h-full items-center justify-center px-3 text-[11px] text-text-muted">
        {label} · empty
      </div>
    );
  }
  return (
    <div className="flex h-full items-center gap-3 px-3 py-1">
      <p className="shrink-0 text-[11px] uppercase tracking-wide text-text-muted">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {out.map((v, i) => (
          <div
            key={`${i}-${String(v)}`}
            className="flex h-8 min-w-8 items-center justify-center rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2 font-mono text-sm"
          >
            {String(v)}
          </div>
        ))}
      </div>
    </div>
  );
}
