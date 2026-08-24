"use client";

import { useMemo } from "react";
import type { ExecutionState } from "@/core/types/execution";
import { diffStates } from "@/core/animation/diff";
import { planAnimation } from "@/core/animation/orchestrator";
import { focusFromState } from "@/core/camera/focus";
import {
  presentationFromMetadata,
  resolvePrimaryStructure,
} from "@/core/trace/presentation";
import { ArrayRenderer } from "./array/ArrayRenderer";
import { LinkedListRenderer } from "./linked-list/LinkedListRenderer";
import { DPTableRenderer } from "./dp-table/DPTableRenderer";
import { GraphRenderer } from "./graph/GraphRenderer";
import { TreeRenderer } from "./tree/TreeRenderer";
import { HeapRenderer } from "./heap/HeapRenderer";
import { TrieRenderer } from "./trie/TrieRenderer";
import { QueueStackRenderer } from "./queue/QueueRenderer";
import { StackRenderer } from "./stack/StackRenderer";
import { HashMapRenderer } from "./hashmap/HashMapRenderer";
import { OutputRegion } from "./output/OutputRegion";

interface Props {
  state: ExecutionState | null;
  previous: ExecutionState | null;
  /** Playback speed multiplier — scales GSAP so motion finishes inside the step. */
  speed?: number;
  /** Optional raw Trace metadata for presentation (when not on ExecutionState). */
  metadata?: Record<string, unknown> | null;
}

function viewsFor(
  state: ExecutionState,
  metadata?: Record<string, unknown> | null,
): string[] {
  const presentation =
    state.presentation ?? presentationFromMetadata(metadata ?? null);
  if (presentation?.views?.length) return presentation.views;
  const primary = resolvePrimaryStructure(
    state.structures as unknown as Record<string, unknown>,
    presentation,
  );
  const views: string[] = [];
  if (primary) views.push(primary);
  if (state.structures.array && primary !== "array") views.push("array");
  if (state.structures.output) views.push("output");
  if (state.structures.heap && primary !== "heap" && !views.includes("heap")) {
    views.push("heap");
  }
  return views.length ? views : primary ? [primary] : ["array"];
}

/**
 * Route by structure presence + optional presentation intent.
 * Never inspect language, algorithm id, or SDK names.
 */
export function StructureStage(props: Props) {
  return (
    <div data-testid="structure-stage" className="h-full min-h-0">
      <StructureStageInner {...props} />
    </div>
  );
}

function StructureStageInner({
  state,
  previous,
  speed = 1,
  metadata = null,
}: Props) {
  const plan = useMemo(
    () => planAnimation(diffStates(previous, state)),
    [previous, state],
  );
  const focus = useMemo(() => focusFromState(state), [state]);

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center text-text-muted">
        No execution state yet — upload a .trace.json or load the sample
      </div>
    );
  }

  const { structures } = state;
  const presentation =
    state.presentation ?? presentationFromMetadata(metadata);
  const primary = resolvePrimaryStructure(
    structures as unknown as Record<string, unknown>,
    presentation,
  );
  const views = viewsFor(state, metadata);

  const focusChrome =
    focus?.index !== undefined || focus?.entity ? (
      <p className="shrink-0 text-center text-[11px] text-text-muted">
        Focus
        {focus.structure ? ` · ${focus.structure}` : ""}
        {focus.index !== undefined ? ` · index [${focus.index}]` : ""}
        {focus.entity ? ` · ${focus.entity}` : ""}
      </p>
    ) : null;

  const renderPrimary = (key: string | null) => {
    switch (key) {
      case "graph":
        return <GraphRenderer state={state} speed={speed} plan={plan} />;
      case "trie":
        return <TrieRenderer state={state} speed={speed} />;
      case "tree":
        return <TreeRenderer state={state} speed={speed} />;
      case "heap":
        return (
          <HeapRenderer
            state={state}
            previous={previous}
            speed={speed}
            plan={plan}
          />
        );
      case "linkedList":
      case "list":
        return <LinkedListRenderer state={state} speed={speed} />;
      case "table":
        return <DPTableRenderer state={state} speed={speed} />;
      case "queue":
        return (
          <QueueStackRenderer
            state={state}
            previous={previous}
            mode="queue"
            speed={speed}
            plan={plan}
          />
        );
      case "stack":
        return (
          <StackRenderer
            state={state}
            previous={previous}
            mode="stack"
            speed={speed}
            plan={plan}
          />
        );
      case "hashmap":
      case "map":
        return <HashMapRenderer state={state} speed={speed} />;
      case "output":
        return <OutputRegion state={state} />;
      case "array":
      default:
        if (structures.array) {
          return (
            <ArrayRenderer state={state} previous={previous} speed={speed} />
          );
        }
        return null;
    }
  };

  // Single-structure fast paths (no dual strip).
  if (
    primary &&
    primary !== "array" &&
    !views.some((v) => v !== primary && structures[v as keyof typeof structures])
  ) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {focusChrome}
        <div className="min-h-0 flex-1">{renderPrimary(primary)}</div>
      </div>
    );
  }

  if (primary === "heap" || (structures.heap && views[0] === "heap")) {
    const showArray = views.includes("array") && Boolean(structures.array);
    const showOutput = views.includes("output") || Boolean(structures.output);
    return (
      <div className="flex h-full min-h-0 flex-col gap-2">
        {focusChrome}
        <div className="min-h-0 flex-[3]">
          <HeapRenderer
            state={state}
            previous={previous}
            speed={speed}
            plan={plan}
          />
        </div>
        {showArray ? (
          <div className="h-36 shrink-0 border-t border-white/10 pt-2">
            <p className="mb-1 text-center text-[10px] uppercase tracking-wide text-text-muted">
              Storage · array
            </p>
            <ArrayRenderer state={state} previous={previous} speed={speed} />
          </div>
        ) : null}
        {showOutput ? (
          <div className="h-20 shrink-0 border-t border-white/10">
            <OutputRegion
              state={state}
              label={presentation?.roles?.output === "destination" ? "Destination" : "Result"}
            />
          </div>
        ) : null}
      </div>
    );
  }

  if (structures.graph) {
    return <GraphRenderer state={state} speed={speed} plan={plan} />;
  }
  if (structures.trie) {
    return <TrieRenderer state={state} speed={speed} />;
  }
  if ("tree" in structures && structures.tree !== undefined) {
    return <TreeRenderer state={state} speed={speed} />;
  }
  if (structures.heap && !structures.array) {
    return (
      <HeapRenderer
        state={state}
        previous={previous}
        speed={speed}
        plan={plan}
      />
    );
  }
  if (structures.linkedList) {
    return <LinkedListRenderer state={state} speed={speed} />;
  }
  if (structures.table) {
    return <DPTableRenderer state={state} speed={speed} />;
  }
  if (structures.queue && !structures.array) {
    return (
      <QueueStackRenderer
        state={state}
        previous={previous}
        mode="queue"
        speed={speed}
        plan={plan}
      />
    );
  }
  if (structures.stack && !structures.array) {
    return (
      <StackRenderer
        state={state}
        previous={previous}
        mode="stack"
        speed={speed}
        plan={plan}
      />
    );
  }
  if (structures.hashmap && !structures.array) {
    return <HashMapRenderer state={state} speed={speed} />;
  }
  if (structures.array) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        {focusChrome}
        <div className="min-h-0 flex-1">
          <ArrayRenderer state={state} previous={previous} speed={speed} />
        </div>
        {structures.output ? (
          <div className="h-20 shrink-0 border-t border-white/10">
            <OutputRegion state={state} />
          </div>
        ) : null}
        {structures.hashmap ? (
          <div className="h-28 shrink-0">
            <HashMapRenderer state={state} speed={speed} />
          </div>
        ) : null}
        {structures.stack ? (
          <div className="h-24 shrink-0">
            <StackRenderer
              state={state}
              previous={previous}
              mode="stack"
              speed={speed}
              plan={plan}
            />
          </div>
        ) : null}
        {structures.queue ? (
          <div className="h-24 shrink-0">
            <QueueStackRenderer
              state={state}
              previous={previous}
              mode="queue"
              speed={speed}
              plan={plan}
            />
          </div>
        ) : null}
        {structures.heap ? (
          <div className="h-40 shrink-0">
            <HeapRenderer
              state={state}
              previous={previous}
              speed={speed}
              plan={plan}
              compact
            />
          </div>
        ) : null}
      </div>
    );
  }
  if (structures.queue) {
    return (
      <QueueStackRenderer
        state={state}
        previous={previous}
        mode="queue"
        speed={speed}
        plan={plan}
      />
    );
  }
  if (structures.stack) {
    return (
      <StackRenderer
        state={state}
        previous={previous}
        mode="stack"
        speed={speed}
        plan={plan}
      />
    );
  }
  if (structures.hashmap) {
    return <HashMapRenderer state={state} speed={speed} />;
  }
  if (structures.output) {
    return <OutputRegion state={state} />;
  }

  return (
    <div className="flex h-full items-center justify-center text-text-muted">
      No renderable structure in this state
    </div>
  );
}
