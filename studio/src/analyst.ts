/**
 * Runs the analysis session where it cannot freeze the page: in a worker, with a time limit.
 *
 * A recording can be handed to anyone, so analysing one is work on untrusted input. The worker says
 * when it starts and ends a piece of work; one that runs past the limit is ended and the page says so.
 * Loading another recording ends work still running on the last one. A page that carries its own
 * recording (a standalone export) may fall back to analysing it on the page, only when no worker can
 * start at all: nothing inside a recording can bring that about. That fallback has no time limit, so
 * it takes only a recording small enough to be analysed in seconds.
 */
import type { FromWorker, ToWorker } from "./protocol";

export const ANALYSIS_DEADLINE_MS = 60_000;
export const START_DEADLINE_MS = 10_000;
/** The longest recording, in characters, that a standalone page will analyse on itself. */
export const ON_PAGE_LIMIT = 2_000_000;

export interface WorkerLike {
  postMessage(m: ToWorker): void;
  terminate(): void;
  onmessage: ((ev: { data: FromWorker }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
}

export interface AnalystOptions {
  spawn(): WorkerLike;
  deliver(m: FromWorker): void;
  /** Analysis on the page itself, for a page that carries its own recording and cannot start a worker. */
  local?: () => { handle(m: ToWorker): void };
  deadlineMs?: number;
  startMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface Analyst {
  send(m: ToWorker): void;
  close(): void;
}

/**
 * The on-page fallback for a page carrying `recording`; none for a served page. Each recording it is
 * given is measured as it arrives, the embedded one and any opened later.
 */
export function onPage(recording: unknown, deliver: AnalystOptions["deliver"], session: NonNullable<AnalystOptions["local"]>): AnalystOptions["local"] {
  if (typeof recording !== "string") return undefined;
  return () => {
    const inner = session();
    let length = 0;
    return {
      handle(m) {
        const before = length;
        if (m.type === "reset") length = 0;
        else if (m.type === "lines") length += m.lines.reduce((sum, line) => sum + line.length + 1, 0);
        else if (m.type === "v0") length += m.json.length;
        if (length <= ON_PAGE_LIMIT) return inner.handle(m);
        if (before > ON_PAGE_LIMIT) return;
        inner.handle({ type: "reset" }); // drop what was taken in, and any snapshot waiting to be sent
        deliver({ type: "error", message: "The analysis worker could not start, and this recording is too large to analyse on the page itself. Open the recording file in AlgoVerse Studio, or try another browser." });
      },
    };
  };
}

export function createAnalyst(opts: AnalystOptions): Analyst {
  const setTimer = opts.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = opts.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const deadline = opts.deadlineMs ?? ANALYSIS_DEADLINE_MS;

  let worker: WorkerLike | null = null;
  let page: { handle(m: ToWorker): void } | null = null;
  let started = false; // a worker has answered at least once on this page
  let busy = false;
  let stopped: string | null = null; // why nothing more will be analysed until another recording
  let timer: unknown = null;
  let ver = 0;
  /** what has been sent since the last reset, until a worker is known to work */
  let unanswered: ToWorker[] = [];

  const disarm = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const arm = (ms: number, run: () => void) => {
    disarm();
    timer = setTimer(run, ms);
  };
  const end = () => {
    disarm();
    busy = false;
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    worker = null;
  };
  const fail = (message: string) => {
    end();
    stopped = message;
    unanswered = [];
    opts.deliver({ type: "error", message });
  };
  const cannotStart = () => {
    end();
    if (!opts.local) return fail("The analysis worker could not start, so this recording cannot be opened. Reload the page to try again.");
    page = opts.local();
    const queued = unanswered;
    unanswered = [];
    for (const m of queued) page.handle(m);
  };

  const receive = (m: FromWorker) => {
    if (!started) {
      started = true;
      unanswered = [];
      if (!busy) disarm();
    }
    if (m.type === "ready") return;
    if (m.type === "busy") {
      busy = m.on;
      if (m.on) arm(deadline, () => fail(`Analysing this recording took longer than ${Math.round(deadline / 1000)} seconds, so it was stopped. The recording file is unchanged.`));
      else disarm();
      return;
    }
    if (m.type === "snapshot") ver = m.snap.ver;
    opts.deliver(m);
  };

  const start = () => {
    let made: WorkerLike;
    try {
      made = opts.spawn();
    } catch {
      return cannotStart();
    }
    worker = made;
    made.onmessage = (ev) => {
      if (worker === made) receive(ev.data);
    };
    made.onerror = () => {
      if (worker !== made) return;
      if (!started) cannotStart();
      else fail("Analysis of this recording stopped with an error in the worker.");
    };
    if (!started) arm(opts.startMs ?? START_DEADLINE_MS, cannotStart);
  };

  start();

  return {
    send(m) {
      if (page) return page.handle(m);
      if (m.type === "reset") {
        // Another recording: work still running on the last one is of no use to anyone.
        if (busy || stopped !== null) end();
        stopped = null;
        unanswered = [];
        if (!worker) start();
        if (page) return (page as { handle(m: ToWorker): void }).handle(m);
      }
      if (stopped !== null || !worker) return;
      // A new worker numbers its snapshots after the ones this page has already seen.
      const out: ToWorker = m.type === "reset" ? { ...m, ver } : m;
      if (!started) unanswered.push(out);
      worker.postMessage(out);
    },
    close: end,
  };
}
