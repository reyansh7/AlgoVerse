/**
 * Semantics session used by the worker and, when a worker cannot start, by the
 * page itself. file:// cannot run a module worker (its blob origin is null), so
 * standalone HTML plays through this same session on the main thread.
 */
import { IrStream } from "@ir1/stream";
import { Replay } from "@ir1/replay";
import { analyse, checkEvents, engineOf, type AnalyseOptions, type Analysis } from "@ir1/semantics";
import { loadLegacyV0, type LegacyLoad } from "@ir1/legacyV0";
import type { IrEvent } from "@ir1/types";
import type { DiagView, FromWorker, OutputView, ToWorker } from "./protocol";
import { framesForInspector, inspectorLookback } from "./inspectorFrames";

/** While live, freeze recognition at this many events once the first paint exists. */
const LIVE_PREFIX = 60_000;
/**
 * First live analyse uses a short prefix so heavy workloads (bubble 1000, deep
 * recursion) paint evidence-backed marks before the worker spends minutes on
 * the full growing stream. Expanded to LIVE_PREFIX on the next snapshot.
 */
const FIRST_PAINT = 2_000;

/** The program's own output, from the recorder's ``x-io`` events (fixtures/output-cases.json). */
export function outputOf(events: IrEvent[]): OutputView[] {
  const out: OutputView[] = [];
  for (const e of events) {
    if (e.k !== "x-io") continue;
    const f = e as unknown as Record<string, unknown>;
    if ((f.stream !== "stdout" && f.stream !== "stderr") || typeof f.text !== "string") continue;
    out.push({
      stream: f.stream,
      text: f.text,
      bytes: typeof f.bytes === "number" ? f.bytes : f.text.length,
      truncated: f.truncated === true ? true : undefined,
      lossy: f.lossy === true ? true : undefined,
    });
  }
  return out;
}

export function createSession(emit: (m: FromWorker) => void): { handle(m: ToWorker): void } {
  let stream = new IrStream();
  let replay: Replay | null = null;
  let replayLen = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastPost = 0;
  let ver = 0;
  let current: Analysis | null = null;
  let legacy: LegacyLoad | null = null;
  let analysedPrefix = -1;
  let working = 0;
  let grain: AnalyseOptions["grain"] = "semantic";
  let from: number | "end" | undefined; // the page of steps being shown
  /** Grain that `analysedPrefix` was computed for (cache key with prefix). */
  let analysedGrain: AnalyseOptions["grain"] = grain;

  function post(m: FromWorker) {
    emit(m);
  }

  /** Says when work starts and ends, so that whoever runs this session can give it a time limit. */
  function timed(run: () => void) {
    if (working++ === 0) post({ type: "busy", on: true });
    try {
      run();
    } finally {
      if (--working === 0) post({ type: "busy", on: false });
    }
  }

  function reset() {
    from = undefined;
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
    analysedGrain = "semantic";
    grain = "semantic";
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

  function snapshot() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    checkEvents(stream);
    const n = stream.events.length;
    const live = !stream.ended;
    // Live first-paint: analyse a short prefix so heavy programs show marks quickly.
    // Grow only to FIRST_PAINT, then once to LIVE_PREFIX — never re-analyse every
    // SSE batch of the unbounded live stream (that starved the latency gate).
    let cap = n;
    if (live) {
      if (!current || analysedPrefix < FIRST_PAINT) cap = Math.min(n, FIRST_PAINT);
      else if (analysedPrefix < LIVE_PREFIX && n >= LIVE_PREFIX) cap = LIVE_PREFIX;
      else cap = analysedPrefix;
    }
    if (live && analysedPrefix === cap && analysedGrain === grain && current) {
      return;
    }
    lastPost = performance.now();
    const view = cap < n
      ? (Object.create(stream, { events: { value: stream.events.slice(0, cap) } }) as typeof stream)
      : stream;
    analysedPrefix = live ? cap : -1;
    analysedGrain = grain;
    let analysis: Analysis;
    try {
      analysis = analyse(view, { grain, from });
    } catch (e) {
      // Say so. An exception here used to leave the page on "Open a trace" with no message.
      post({ type: "error", message: `Studio could not analyse this recording: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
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
        ended: stream.ended,
        corrupt: stream.corrupt,
        problems: stream.problems.slice(0, 20),
        diags: diagsOf(stream.events),
        output: outputOf(stream.events),
      },
    });
  }

  function schedule() {
    if (timer) return;
    const n = stream.events.length;
    const gap = stream.ended ? 0 : n > 50_000 ? 1500 : n > 5_000 ? 500 : 120;
    const wait = Math.max(0, gap - (performance.now() - lastPost));
    timer = setTimeout(() => timed(snapshot), wait);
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
        ended: true,
        corrupt: false,
        problems: load.problems,
        diags: [],
      },
    });
  }

  function handle(m: ToWorker) {
    if (m.type === "reset") {
      reset();
      ver = Math.max(ver, m.ver ?? 0);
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
    if (m.type === "page") {
      from = m.from;
      analysedPrefix = -1;
      if (stream.events.length) snapshot();
      return;
    }
    if (m.type === "grain") {
      if (m.grain === grain) return;
      grain = m.grain;
      from = undefined; // step numbers differ between grains
      if (stream.events.length) snapshot();
      return;
    }
    if (m.type === "lines") {
      if (legacy) reset();
      for (const l of m.lines) if (!stream.push(l)) break;
      if (stream.ended && timer) {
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
      const choice = m.seq > 1 ? framesForInspector(s.frames, getReplay().seek(inspectorLookback((q) => stream.at(q), m.seq, s.frames.length > 0)).frames) : { frames: s.frames, returned: false };
      post({ type: "state", id: m.id, state: { seq: s.seq, evidence: evidence as never, frames: choice.frames, objects: [...s.objects.entries()], returned: choice.returned } });
    } else if (m.type === "scenes") {
      const eng = current && m.ver === ver ? engineOf(current) : undefined;
      const scenes: [number, ReturnType<NonNullable<typeof eng>["sceneAt"]>][] = [];
      if (eng) {
        eng.setPinned(m.pinned ?? []);
        for (const q of m.steps) if (q >= 0 && q < eng.steps.length) scenes.push([q, eng.sceneAt(q)]);
      }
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
  }

  return {
    handle(m: ToWorker) {
      // A request the recording makes fail is answered like any other: the page is told.
      timed(() => {
        try {
          handle(m);
        } catch (e) {
          post({ type: "error", message: `Studio could not analyse this recording: ${e instanceof Error ? e.message : String(e)}` });
        }
      });
    },
  };
}
