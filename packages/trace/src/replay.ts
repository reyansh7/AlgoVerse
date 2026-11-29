/**
 * Checkpointed replay — reconstruct the frame at any step without holding
 * every frame in memory.
 *
 * `reduceTrace` materializes one deep-cloned absolute frame per event. That is
 * O(events x state) memory, which is fine for teaching fixtures and untenable
 * for real instrumented runs: a 100k-event trace over a 1k-element array costs
 * ~10^8 cloned slots.
 *
 * This module stores the initial state plus a checkpoint every `interval`
 * events, and reconstructs any other step by replaying forward from the
 * nearest checkpoint at or before it. Memory drops by a factor of `interval`;
 * worst-case reconstruction cost is `interval` event applications.
 *
 * Sequential playback — by far the common case — is additionally O(1)
 * amortized via a resumable cursor, so stepping forward never re-replays.
 *
 * This is a *reducer-internal* optimization. It changes no wire format: the
 * Trace IR has no checkpoint field, and it does not need one, because
 * checkpoints are derivable from the event stream. `frameAt(i)` is required to
 * be deep-equal to `reduceTrace(doc)[i]` for every i, which is asserted for
 * every fixture in replay.test.ts.
 */

import {
  applyTraceEvent,
  cloneFrame,
  cloneMutableFrame,
  createMutableFrame,
  type ExecutionStats,
  type MutableFrame,
} from "./reduce";
import type { Frame, TraceDocument } from "./schema";

/** Frames between stored checkpoints. Trades memory against seek latency. */
export const DEFAULT_CHECKPOINT_INTERVAL = 64;

export interface TraceReplayOptions {
  /**
   * Store a checkpoint every N events (default 64, minimum 1).
   *
   * Lower = faster arbitrary seeks, more memory. Higher = less memory, up to
   * N event applications per cold seek. Sequential playback is unaffected.
   */
  checkpointInterval?: number;
}

interface Checkpoint {
  /** Index of the last event applied to produce this state. -1 = pre-first. */
  step: number;
  state: MutableFrame;
}

/**
 * Random-access replay over a TraceDocument.
 *
 * Construction costs one pass over the events (no per-event cloning), which
 * also yields the same `ExecutionStats` that `reduceTraceDetailed` reports.
 */
export class TraceReplay {
  private readonly doc: TraceDocument;
  private readonly interval: number;
  private readonly checkpoints: Checkpoint[] = [];
  private readonly _stats: ExecutionStats;

  /** Resumable position, so sequential stepping avoids re-replay. */
  private cursor: Checkpoint;

  constructor(doc: TraceDocument, opts: TraceReplayOptions = {}) {
    this.doc = doc;
    this.interval = Math.max(1, Math.floor(opts.checkpointInterval ?? DEFAULT_CHECKPOINT_INTERVAL));

    const state = createMutableFrame(doc);
    const stats: ExecutionStats = {
      comparisons: 0,
      swaps: 0,
      assignments: 0,
      accesses: 0,
      calls: 0,
      returns: 0,
      maxDepth: 0,
      duration: 0,
      eventCount: doc.events.length,
    };

    // Checkpoint 0 is the bootstrap state before any event, so step 0 is
    // reachable without a special case.
    this.checkpoints.push({ step: -1, state: cloneMutableFrame(state) });

    for (let i = 0; i < doc.events.length; i++) {
      applyTraceEvent(state, doc.events[i]!);
      accumulate(stats, doc.events[i]!.type, state.callStack.length);
      if ((i + 1) % this.interval === 0) {
        this.checkpoints.push({ step: i, state: cloneMutableFrame(state) });
      }
    }

    stats.duration = observedDuration(doc);
    this._stats = stats;
    this.cursor = { step: -1, state: cloneMutableFrame(this.checkpoints[0]!.state) };
  }

  /** Number of frames, one per event — same as `reduceTrace(doc).length`. */
  get length(): number {
    return this.doc.events.length;
  }

  get stats(): ExecutionStats {
    return { ...this._stats };
  }

  /** Stored checkpoints including the pre-first bootstrap. */
  get checkpointCount(): number {
    return this.checkpoints.length;
  }

  get checkpointInterval(): number {
    return this.interval;
  }

  /**
   * The frame after event `step` (0-based), or null if out of range.
   *
   * Guaranteed deep-equal to `reduceTrace(doc)[step]`.
   */
  frameAt(step: number): Frame | null {
    if (step < 0 || step >= this.doc.events.length) return null;

    // Resume from the cursor when it is already at or before the target and
    // no closer than the checkpoint we would otherwise rewind to.
    const cp = this.checkpointAtOrBefore(step);
    const base =
      this.cursor.step <= step && this.cursor.step >= cp.step
        ? this.cursor
        : { step: cp.step, state: cloneMutableFrame(cp.state) };

    // Mutating in place is intended: either it is the cursor we are advancing,
    // or it is a fresh copy of a checkpoint that must not be aliased.
    const state = base.state;
    for (let i = base.step + 1; i <= step; i++) {
      applyTraceEvent(state, this.doc.events[i]!);
    }

    this.cursor = { step, state };
    // Always hand out a copy: the cursor keeps mutating as playback continues.
    return cloneFrame(state, step, this.doc.algorithm);
  }

  /** Materialize every frame. Equivalent to `reduceTrace`, and as expensive. */
  toFrames(): Frame[] {
    const out: Frame[] = [];
    const state = createMutableFrame(this.doc);
    for (let i = 0; i < this.doc.events.length; i++) {
      applyTraceEvent(state, this.doc.events[i]!);
      out.push(cloneFrame(state, i, this.doc.algorithm));
    }
    return out;
  }

  private checkpointAtOrBefore(step: number): Checkpoint {
    // Checkpoints are at steps -1, interval-1, 2*interval-1, ...
    const idx = Math.min(
      Math.floor((step + 1) / this.interval),
      this.checkpoints.length - 1,
    );
    return this.checkpoints[idx]!;
  }
}

function accumulate(stats: ExecutionStats, type: string, depth: number): void {
  switch (type) {
    case "compare":
      stats.comparisons += 1;
      break;
    case "swap":
      stats.swaps += 1;
      break;
    case "assign":
      stats.assignments += 1;
      break;
    case "write":
      stats.accesses += 1;
      break;
    case "call":
      stats.calls += 1;
      break;
    case "return":
      stats.returns += 1;
      break;
    default:
      break;
  }
  stats.maxDepth = Math.max(stats.maxDepth, depth);
}

function observedDuration(doc: TraceDocument): number {
  const first = doc.events[0]?.timestamp;
  const last = doc.events[doc.events.length - 1]?.timestamp;
  if (typeof first !== "number" || typeof last !== "number") return 0;
  return Math.max(0, last - first);
}
