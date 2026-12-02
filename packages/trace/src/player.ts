/**
 * Pure TracePlayer — seek/step only. Hosts own play/pause clocks.
 * Zero React. Zero browser APIs.
 *
 * Reconstruction goes through TraceReplay (checkpointed). Sequential step
 * reuses the cursor inside TraceReplay. `frames` materializes the full array
 * on first access because the web timeline still lists every step.
 */

import { DEFAULT_CHECKPOINT_INTERVAL, TraceReplay } from "./replay";
import type { Frame, TraceDocument } from "./schema";

export interface TracePlayerLoadOptions {
  /** Frames between stored checkpoints. Default 64. */
  checkpointInterval?: number;
}

export class TracePlayer {
  private doc: TraceDocument | null = null;
  private _replay: TraceReplay | null = null;
  private _frames: Frame[] | null = null;
  private _index = 0;
  private _current: Frame | null = null;
  private _previous: Frame | null = null;

  /** Load a validated document. Resets index to 0. */
  load(doc: TraceDocument, opts: TracePlayerLoadOptions = {}): void {
    this.doc = doc;
    this._replay = new TraceReplay(doc, {
      checkpointInterval: opts.checkpointInterval ?? DEFAULT_CHECKPOINT_INTERVAL,
    });
    this._frames = null;
    this._index = 0;
    this._current = this._replay.frameAt(0);
    this._previous = null;
  }

  get document(): TraceDocument | null {
    return this.doc;
  }

  /**
   * All frames, materialized on first access. Prefer {@link currentFrame} /
   * {@link frameAt} when you only need one step — that path is checkpointed.
   */
  get frames(): readonly Frame[] {
    if (!this._replay) return [];
    if (!this._frames) this._frames = this._replay.toFrames();
    return this._frames;
  }

  /** Number of frames after reduce (one per event). */
  get length(): number {
    return this._replay?.length ?? 0;
  }

  /** Current frame index (0-based). */
  get index(): number {
    return this._index;
  }

  /** Frame at the current index, or null if empty. */
  get current(): Frame | null {
    return this._current;
  }

  /** Alias for {@link current} — public TracePlayer contract. */
  get currentFrame(): Frame | null {
    return this._current;
  }

  /**
   * Frame immediately before the current index (for diff animation).
   * Navigation uses {@link previous}().
   */
  get previousFrame(): Frame | null {
    return this._previous;
  }

  /** Reconstruct the frame after event `step`, or null if out of range. */
  frameAt(step: number): Frame | null {
    if (!this._replay) return null;
    if (this._frames) return this._frames[step] ?? null;
    return this._replay.frameAt(step);
  }

  /** Jump to an absolute frame index (clamped). */
  seek(i: number): Frame | null {
    if (!this._replay || this._replay.length === 0) {
      this._index = 0;
      this._current = null;
      this._previous = null;
      return null;
    }
    const next = Math.max(0, Math.min(i, this._replay.length - 1));
    if (next === this._index && this._current) return this._current;

    if (next === this._index + 1 && this._current) {
      this._previous = this._current;
      this._index = next;
      this._current = this.frameAt(next);
      return this._current;
    }

    this._index = next;
    this._current = this.frameAt(next);
    this._previous = next > 0 ? this.frameAt(next - 1) : null;
    return this._current;
  }

  /** Advance one frame. No-ops at the end. */
  next(): Frame | null {
    return this.step(1);
  }

  /** Step back one frame. No-ops at the start. */
  previous(): Frame | null {
    return this.step(-1);
  }

  /** Step forward (+1) or backward (-1). */
  step(delta: 1 | -1 = 1): Frame | null {
    return this.seek(this._index + delta);
  }

  restart(): Frame | null {
    return this.seek(0);
  }

  clear(): void {
    this.doc = null;
    this._replay = null;
    this._frames = null;
    this._index = 0;
    this._current = null;
    this._previous = null;
  }
}
