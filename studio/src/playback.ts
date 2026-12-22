/**
 * Playback clock. The only thing that owns time; the stage renders
 * frameAt(timeline, p) purely from p (ADR-0006). While playing, each step takes
 * its paced time / speed: the first 62% animates (p goes i -> i+1), the rest holds
 * so the sentence can be read. Next/Prev animate one step forward/backward
 * (backward = the same transition with t running 1 -> 0). With stops (Overview),
 * Next plays through to the next stop and Prev returns to the one before.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { stepIndexAt } from "../../packages/trace/src/ir1/scene";
import { STEP_MS } from "./pacing";

export const SPEEDS = [0.5, 1, 1.5, 2, 4] as const;
const ANIM = 0.62;
/** Stay just short of the next integer during the hold, or the next frame treats it as a new step. */
const HOLD = 1 - 1e-4;

/**
 * One playback frame. `p` moves through the step for the first 62% of `dur`,
 * then holds. It becomes the next integer only when the full duration elapses.
 * Landing on that integer early makes the following frame skip another step.
 */
/** Median and 95th percentile frame time, in milliseconds, over one playback window. */
export function frameStats(samples: readonly number[]): { median: number; p95: number; fps: number; n: number } | null {
  if (samples.length < 8) return null;
  const s = samples.filter((n) => n > 0 && n < 1000).slice().sort((a, b) => a - b);
  if (s.length < 8) return null;
  const median = s[Math.floor(s.length / 2)];
  const p95 = s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
  return { median: Math.round(median * 10) / 10, p95: Math.round(p95 * 10) / 10, fps: Math.round(1000 / median), n: s.length };
}

export function advancePlay(p: number, phase: number, dt: number, dur: number, max: number): { p: number; phase: number } {
  const base = Math.floor(p + 1e-9);
  if (base >= max) return { p: max, phase: 0 };
  const next = phase + dt;
  if (next >= dur) return { p: Math.min(max, base + 1), phase: 0 };
  const f = Math.min(1, next / (dur * ANIM));
  return { p: base + (f >= 1 ? HOLD : f), phase: next };
}

/**
 * One frame of moving to a chosen step. The further behind the view is, the
 * faster it goes, so repeated key presses do not leave it steps behind.
 */
export function advanceSeek(p: number, target: number, dt: number, dur: number): number {
  const left = target - p;
  const move = (dt * Math.max(1, Math.abs(left))) / (dur * ANIM);
  return Math.abs(left) <= move ? target : p + Math.sign(left) * move;
}

export interface Pace {
  /** Milliseconds, at 1×, to reach step `i`. */
  duration(i: number): number;
  /** Ascending step positions Next and Prev move between. Absent: every step. */
  stops?: readonly number[];
  /** No motion: Next goes straight to the stop. */
  instant?: boolean;
}

/** The first stop after `from`, or the last one before it. */
export function stopBeside(stops: readonly number[], from: number, direction: 1 | -1): number | undefined {
  if (direction > 0) return stops.find((s) => s > from);
  for (let q = stops.length - 1; q >= 0; q--) if (stops[q] < from) return stops[q];
  return from > 0 ? 0 : undefined;
}

export interface Playback {
  p: number;
  playing: boolean;
  /** Painted frames per second while the timeline is moving. Null until a sample exists. */
  fps: number | null;
  /** Median and p95 frame times, in ms, over the latest playback window. */
  frame: { median: number; p95: number; n: number } | null;
  speed: number;
  setSpeed(s: number): void;
  play(): void;
  pause(): void;
  toggle(): void;
  next(): void;
  prev(): void;
  seek(i: number): void;
  home(): void;
  end(): void;
}

export function usePlayback(n: number, complete: boolean, autoplay: boolean, pace?: Pace): Playback {
  const paceRef = useRef(pace);
  paceRef.current = pace;
  /** where a Next in Overview comes to rest */
  const stopAt = useRef<number | null>(null);
  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [fps, setFps] = useState<number | null>(null);
  const [frame, setFrame] = useState<{ median: number; p95: number; n: number } | null>(null);
  const samples = useRef<number[]>([]);
  const fpsAt = useRef(0);
  const pRef = useRef(0);
  const playRef = useRef(false);
  const phase = useRef(0); // ms into current step while playing
  const target = useRef<number | null>(null);
  const nRef = useRef(n);
  const speedRef = useRef(speed);
  const autoStarted = useRef(false);
  nRef.current = n;
  speedRef.current = speed;

  const commit = (v: number) => {
    pRef.current = v;
    setP(v);
  };

  useEffect(() => {
    if (autoplay && !autoStarted.current && n > 1) {
      autoStarted.current = true;
      playRef.current = true;
      setPlaying(true);
    }
  }, [autoplay, n]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const raw = now - last;
      const dt = Math.min(64, raw);
      last = now;
      if ((playRef.current || target.current !== null) && raw > 0 && raw < 1000) {
        const buf = samples.current;
        buf.push(raw);
        if (buf.length > 180) buf.shift();
        if (fpsAt.current === 0) fpsAt.current = now;
        if (now - fpsAt.current >= 1000) {
          const stats = frameStats(buf);
          fpsAt.current = now;
          if (stats) { setFps(stats.fps); setFrame({ median: stats.median, p95: stats.p95, n: stats.n }); }
        }
      }
      const max = Math.max(0, nRef.current - 1);
      const reaching = Math.min(max, Math.floor(pRef.current + 1e-9) + 1);
      const dur = (paceRef.current?.duration(reaching) ?? STEP_MS) / speedRef.current;
      if (target.current !== null) {
        const v = advanceSeek(pRef.current, target.current, dt, dur);
        if (v === target.current) target.current = null;
        commit(Math.max(0, Math.min(max, v)));
      } else if (playRef.current) {
        const base = Math.floor(pRef.current + 1e-9);
        if (base >= max) {
          if (complete) {
            playRef.current = false;
            setPlaying(false);
          }
          if (pRef.current !== max) commit(max);
        } else {
          const stepped = advancePlay(pRef.current, phase.current, dt, dur, max);
          phase.current = stepped.phase;
          if (stepped.p !== pRef.current) commit(stepped.p);
          if (stopAt.current !== null && stepped.p >= stopAt.current) {
            stopAt.current = null;
            playRef.current = false;
            setPlaying(false);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [complete]);

  const pause = useCallback(() => {
    stopAt.current = null;
    playRef.current = false;
    setPlaying(false);
    target.current = null;
    phase.current = 0;
    commit(stepIndexAt({ length: nRef.current }, pRef.current));
  }, []);
  const play = useCallback(() => {
    stopAt.current = null;
    target.current = null;
    phase.current = 0;
    const at = stepIndexAt({ length: nRef.current }, pRef.current);
    commit(at >= nRef.current - 1 ? 0 : at);
    playRef.current = true;
    setPlaying(true);
  }, []);
  const toggle = useCallback(() => (playRef.current ? pause() : play()), [pause, play]);
  const step = (d: 1 | -1) => {
    const max = Math.max(0, nRef.current - 1);
    const from = target.current ?? stepIndexAt({ length: nRef.current }, pRef.current);
    const stops = paceRef.current?.stops;
    // A second Next while a card plays finishes it.
    const running = stopAt.current;
    stopAt.current = null;
    playRef.current = false;
    setPlaying(false);
    phase.current = 0;
    if (!stops) { target.current = Math.max(0, Math.min(max, from + d)); return; }
    if (d > 0 && running !== null) { target.current = null; commit(running); return; }
    const to = stopBeside(stops, from, d);
    if (to === undefined) return;
    if (d < 0) { target.current = to; return; }
    target.current = null;
    if (paceRef.current?.instant) { commit(to); return; }
    stopAt.current = to;
    playRef.current = true;
    setPlaying(true);
  };
  const next = useCallback(() => step(1), []);
  const prev = useCallback(() => step(-1), []);
  const seek = useCallback((i: number) => {
    stopAt.current = null;
    playRef.current = false;
    setPlaying(false);
    target.current = null;
    phase.current = 0;
    commit(Math.max(0, Math.min(nRef.current - 1, Math.round(i))));
  }, []);
  const home = useCallback(() => {
    pause();
    commit(0);
  }, [pause]);
  const end = useCallback(() => {
    pause();
    commit(Math.max(0, nRef.current - 1));
  }, [pause]);

  return { p, playing, fps, frame, speed, setSpeed, play, pause, toggle, next, prev, seek, home, end };
}
