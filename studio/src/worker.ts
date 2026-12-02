/// <reference lib="webworker" />
/**
 * Semantics worker: owns the IR stream, replay and the semantics pass so the
 * UI thread only renders (ADR-0005). Re-analysis is throttled while live.
 * A `reset` starts a new document; a second drop never appends to the last.
 * Legacy v0.x JSON is reduced to an Analysis and never mixed with IR v1.
 */
import { IrStream } from "@ir1/stream";
import { Replay } from "@ir1/replay";
import { analyse, engineOf, type Analysis } from "@ir1/semantics";
import { loadLegacyV0, type LegacyLoad } from "@ir1/legacyV0";
import type { IrEvent } from "@ir1/types";
import type { DiagView, FromWorker, ToWorker } from "./protocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let stream = new IrStream();
let replay: Replay | null = null;
let replayLen = -1;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastPost = 0;
let ver = 0;
let current: Analysis | null = null;
let legacy: LegacyLoad | null = null;

function post(m: FromWorker) {
  ctx.postMessage(m);
}

function reset() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  stream = new IrStream();
  replay = null;
  replayLen = -1;
  lastPost = 0;
  current = null;
  legacy = null;
  analysedPrefix = -1;
}


function diagsOf(events: IrEvent[]): DiagView[] {
  const out: DiagView[] = [];
  for (const e of events) {
    if (e.k !== "diag") continue;
    const data = e.data ?? {};
    const category = typeof data.category === "string" ? data.category : undefined;
    const certainty = typeof data.certainty === "string" ? data.certainty : undefined;
    out.push({
      level: e.level,
      code: e.code,
      message: e.message,
      hint: e.hint,
      category,
      certainty,
    });
  }
  return out;
}

/**
 * While the program is still running, re-analysis looks at a bounded prefix: the scene model caps
 * its steps (20k) anyway, and re-planning 300k events every half second blocks scene requests and
 * stalls playback. The single full analysis happens once the stream is complete.
 */
const LIVE_PREFIX = 60_000;
let analysedPrefix = -1;

function snapshot() {
  timer = null;
  const n = stream.events.length;
  const live = !stream.complete;
  if (live && n > LIVE_PREFIX && analysedPrefix === LIVE_PREFIX && current) return; // nothing new to show until completion
  lastPost = performance.now();
  const view = live && n > LIVE_PREFIX ? (Object.create(stream, { events: { value: stream.events.slice(0, LIVE_PREFIX) } }) as typeof stream) : stream;
  analysedPrefix = view === stream ? -1 : LIVE_PREFIX;
  const analysis = analyse(view);
  current = analysis;
  ver++;
  post({
    type: "snapshot",
    snap: {
      ver,
      analysis,
      header: stream.header,
      sources: [...stream.sources.values()],
      received: view.events.length + (stream.header ? 1 : 0),
      complete: stream.complete,
      corrupt: stream.corrupt,
      problems: stream.problems.slice(0, 20),
      diags: diagsOf(stream.events),
    },
  });
}

function schedule() {
  if (timer) return;
  const n = stream.events.length;
  const gap = stream.complete ? 0 : n > 50_000 ? 1500 : n > 5_000 ? 500 : 120;
  const wait = Math.max(0, gap - (performance.now() - lastPost));
  timer = setTimeout(snapshot, wait);
}

function getReplay(): Replay {
  if (!replay || replayLen !== stream.events.length) {
    replay = new Replay(stream.events, 2048);
    replayLen = stream.events.length;
  }
  return replay;
}

function postLegacy(load: LegacyLoad) {
  legacy = load;
  current = load.analysis;
  ver++;
  post({
    type: "snapshot",
    snap: {
      ver,
      analysis: load.analysis,
      header: null,
      sources: load.sources,
      received: load.analysis.events,
      complete: true,
      corrupt: false,
      problems: load.problems,
      diags: [],
    },
  });
}

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.type === "reset") {
    reset();
    return;
  }
  if (m.type === "v0") {
    reset();
    try {
      postLegacy(loadLegacyV0(m.json));
    } catch (e) {
      post({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
    return;
  }
  if (m.type === "lines") {
    if (legacy) reset();
    for (const l of m.lines) if (!stream.push(l)) break;
    if (stream.complete && timer) {
      clearTimeout(timer);
      timer = null;
    }
    schedule();
  } else if (m.type === "state") {
    if (legacy) {
      const i = Math.max(0, Math.min(legacy.states.length - 1, (m.seq || 1) - 1));
      const st = legacy.states[i] ?? legacy.states[0];
      post({ type: "state", id: m.id, state: { seq: st.seq, evidence: [], frames: st.frames, objects: st.objects } });
      return;
    }
    const s = getReplay().seek(m.seq);
    const evidence = (m.evidence ?? []).map((q) => stream.at(q)).filter((e) => e !== undefined);
    // After the traced function returned there is no frame; show the frame as it was
    // at its last event (seq - 1), flagged, so the final state stays visible.
    let frames = s.frames;
    let returned = false;
    // (only compiler-made scopes such as the module body count as "no frame")
    if (!frames.some((f) => !f.implicit) && m.seq > 1) {
      const prev = getReplay().seek(m.seq - 1).frames;
      if (prev.some((f) => !f.implicit)) { frames = prev; returned = true; }
    }
    post({ type: "state", id: m.id, state: { seq: s.seq, evidence: evidence as never, frames, objects: [...s.objects.entries()], returned } });
  } else if (m.type === "scenes") {
    const eng = current && m.ver === ver ? engineOf(current) : undefined;
    const scenes: [number, ReturnType<NonNullable<typeof eng>["sceneAt"]>][] = [];
    if (eng) for (const q of m.steps) if (q >= 0 && q < eng.steps.length) scenes.push([q, eng.sceneAt(q)]);
    post({ type: "scenes", id: m.id, ver: m.ver, scenes });
  } else if (m.type === "events") {
    if (legacy) {
      post({ type: "events", id: m.id, events: [] });
      return;
    }
    const out = [];
    for (let q = Math.max(1, m.from); q <= m.to; q++) {
      const e = stream.at(q);
      if (e) out.push(e);
    }
    post({ type: "events", id: m.id, events: out as never });
  }
};
