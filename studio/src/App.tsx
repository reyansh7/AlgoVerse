import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Timeline, frameAt, stepIndexAt, type ArrayFrame, type GraphFrame, type StructureFrame } from "@ir1/scene";
import type { Step } from "@ir1/semantics";
import type { Fault } from "@ir1/fault";
import { display } from "@ir1/replay";
import type { IrEvent, Value } from "@ir1/types";
import type { FromWorker, Snapshot, StateView, ToWorker } from "./protocol";
import { classifyTrace } from "@ir1/classify";
import { follow, latestSession, readFileText, readParams, redeemCode, type LinkStatus } from "./source";
import { exportStandaloneHtml, downloadText } from "./exportHtml";
import { usePlayback, SPEEDS, type Pace } from "./playback";
import { overviewDurations, semanticDuration, STEP_MS } from "./pacing";
import { cardAt, openAncestors, visibleCards, type Card } from "@ir1/engine/outline";
import { createSession } from "./session";
import { createAnalyst, onPage, type Analyst, type WorkerLike } from "./analyst";
import { ArrayStage } from "./ArrayStage";
import { GraphStage } from "./GraphStage";
import { EngineStage, type Renderer, pinGroups } from "./EngineStage";
import { highlight } from "./highlight";
import { nextBreak, scanned, scanPage, toggleBreak, type Scan } from "./breakpoints";
import { currentLine, functionSpan } from "./functionSpan";
import { Icon } from "./icons";
import { GenericStage } from "./GenericStage";
import { OutputPanel } from "./OutputPanel";
import workerUrl from "./worker.ts?worker&url";

type Theme = "dark" | "light";

declare global {
  interface Window {
    __AV_TRACE__?: string;
    __AV_THEME__?: Theme;
  }
}

/** Shorter recordings than this are read step by step without grouping. */
const OVERVIEW_FROM = 80;
const NO_STEPS: Step[] = [];

function initialTheme(): Theme {
  const boot = typeof window !== "undefined" ? window.__AV_THEME__ : undefined;
  if (boot === "dark" || boot === "light") return boot;
  const q = new URLSearchParams(location.search).get("theme");
  if (q === "light" || q === "dark") return q;
  try {
    const s = localStorage.getItem("algoverse.theme");
    if (s === "light" || s === "dark") return s;
  } catch {
    /* ignore */
  }
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function useReducedMotion(): boolean {
  const motion = new URLSearchParams(location.search).get("motion");
  const forcedReduce = motion === "reduce";
  const forcedFull = motion === "full";
  const [rm, setRm] = useState(() => forcedReduce || (!forcedFull && matchMedia("(prefers-reduced-motion: reduce)").matches));
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setRm(forcedReduce || (!forcedFull && mq.matches));
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [forcedReduce, forcedFull]);
  return rm;
}

const TONE_LABEL: Record<Step["tone"], string> = {
  start: "Start",
  compare: "Compare",
  swap: "Swap elements",
  write: "Write",
  structure: "Call",
  visit: "Visit",
  discover: "Discover",
  look: "Read",
  path: "Follow",
  done: "Finished",
  note: "Step",
  error: "Exception",
  gap: "Recording gap",
};
/** Graph steps earned these names from a recognised graph. Nothing else may use them. */
const GRAPH_LABEL: Partial<Record<Step["tone"], string>> = {
  look: "Inspect edge",
  visit: "Visit node",
  discover: "Discover node",
  path: "Build path",
  structure: "Restructure",
};

function operationTitle(step: Step): string {
  if (step.scene === "graph") return GRAPH_LABEL[step.tone] ?? TONE_LABEL[step.tone];
  return step.label || TONE_LABEL[step.tone];
}

export function App() {
  const workerRef = useRef<Analyst | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<LinkStatus>("idle");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [inspector, setInspector] = useState(false);
  const [tab, setTab] = useState<"diag" | "vars" | "step" | "stack" | "events" | "output">("vars");
  const [help, setHelp] = useState(false);
  const [bps, setBps] = useState<ReadonlySet<number>>(() => new Set());
  const [dragging, setDragging] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [grain, setGrain] = useState<"semantic" | "detailed" | "raw">("semantic");
  const holdSeq = useRef<number | null>(null);
  /** Which step to show once another page of steps arrives, counted over all pages. */
  const holdStep = useRef<number | "last" | null>(null);
  const scan = useRef<Scan | null>(null);
  const [workerReady, setWorkerReady] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const rawRef = useRef("");
  const reduced = useReducedMotion();
  const params = useMemo(readParams, []);
  const redeemed = useRef<Promise<string | null> | null>(null);
  const reqId = useRef(0);
  const pending = useRef(new Map<number, (m: FromWorker) => void>());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("algoverse.theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  // the analysis worker, with its time limit (analyst.ts)
  useEffect(() => {
    const deliver = (m: FromWorker) => {
      if (m.type === "snapshot") {
        setLoadError(null);
        setSnap(m.snap);
      } else if (m.type === "error") {
        setLoadError(m.message);
        setSnap(null);
      } else if ("id" in m) {
        const cb = pending.current.get(m.id);
        if (cb) {
          pending.current.delete(m.id);
          cb(m);
        }
      }
    };
    const analyst = createAnalyst({
      // The built worker is one file with no imports, so it starts as a classic script, which a page
      // opened from disk can do; the development server serves it as a module.
      spawn: () => new Worker(workerUrl, { type: import.meta.env.DEV ? "module" : "classic" }) as unknown as WorkerLike,
      deliver,
      local: onPage(window.__AV_TRACE__, deliver, () => createSession(deliver)),
    });
    workerRef.current = analyst;
    setWorkerReady(true);
    return () => {
      setWorkerReady(false);
      analyst.close();
    };
  }, []);
  const send = useCallback((m: ToWorker) => workerRef.current?.send(m), []);
  const ask = useCallback(<T extends FromWorker>(m: ToWorker & { id: number }) =>
    new Promise<T>((res) => {
      pending.current.set(m.id, res as (x: FromWorker) => void);
      send(m);
    }), [send]);
  const loadText = useCallback((text: string) => {
    rawRef.current = text;
    setLoadError(null);
    setGrain("semantic");
    send({ type: "reset" });
    const kind = classifyTrace(text);
    if (kind.kind === "empty") {
      setLoadError("That file is empty.");
      setSnap(null);
      return;
    }
    if (kind.kind === "v0") send({ type: "v0", json: kind.json });
    else {
      const lines = kind.lines;
      for (let q = 0; q < lines.length; q += 5000) send({ type: "lines", lines: lines.slice(q, q + 5000) });
    }
    setStatus("file");
  }, [send]);
  const onLines = useCallback((lines: string[]) => {
    rawRef.current = rawRef.current ? `${rawRef.current}\n${lines.join("\n")}` : lines.join("\n");
    send({ type: "lines", lines });
  }, [send]);
  const [pinned, setPinned] = useState<string[]>([]);
  // Wide enough that ordinary source lines do not wrap on a laptop screen.
  const [codeW, setCodeW] = useState(() => Math.min(480, Math.max(360, Math.round(window.innerWidth * 0.32))));
  const [panelQuery, setPanelQuery] = useState("");
  const fetchScenes = useCallback(async (ver: number, steps: number[]) => {
    const r = await ask<Extract<FromWorker, { type: "scenes" }>>({ type: "scenes", id: ++reqId.current, ver, steps, pinned });
    return { ver: r.ver, scenes: r.scenes };
  }, [ask, pinned]);
  const [renderer, setRenderer] = useState<Renderer>(() => {
    const q = new URLSearchParams(location.search).get("renderer");
    return q === "svg" || q === "canvas" ? q : "auto";
  });
  const [drawn, setDrawn] = useState<{ r: "svg" | "canvas"; marks: number } | null>(null);
  const onRenderer = useCallback((r: "svg" | "canvas", marks: number) => setDrawn((d) => (d && d.r === r && d.marks === marks ? d : { r, marks })), []);

  // standalone HTML export / __AV_TRACE__ boot, after the worker is listening.
  useEffect(() => {
    if (!workerReady) return;
    const boot = window.__AV_TRACE__;
    if (typeof boot === "string" && boot.length) loadText(boot);
  }, [workerReady, loadText]);

  // Redeem at once: until then this tab holds nothing that survives a reload.
  useEffect(() => {
    if (params.code) redeemed.current ??= redeemCode(params.code, params.token);
  }, [params]);

  // hub connection — wait for the worker so the first SSE batch is not dropped
  useEffect(() => {
    if (!workerReady) return;
    if (!params.token && !params.code) return;
    const ctl = new AbortController();
    (async () => {
      // One redemption per page, however often this effect runs.
      redeemed.current ??= params.code ? redeemCode(params.code, params.token) : Promise.resolve(params.token);
      const token = await redeemed.current;
      if (ctl.signal.aborted) return;
      if (!token) {
        setStatus("denied");
        return;
      }
      const sid = params.session ?? (await latestSession(token).catch(() => null));
      if (!sid) {
        setStatus("offline");
        return;
      }
      await follow(sid, token, onLines, setStatus, ctl.signal);
    })();
    return () => ctl.abort();
  }, [params, onLines, workerReady]);

  const timeline = useMemo(() => (snap ? new Timeline(snap.analysis) : null), [snap]);
  const n = timeline?.length ?? 0;
  const complete = !!snap?.ended;
  // Paused on the first step unless the link asks for playback.
  const autoplay = new URLSearchParams(location.search).get("autoplay") === "1";
  // Overview plays one call or loop pass at a time. A long finished recording opens in it
  // unless the reader, or the link, has said which detail to use.
  const [overview, setOverview] = useState<boolean | null>(() => {
    const asked = new URLSearchParams(location.search).get("detail");
    return asked === "overview" ? true : asked === "semantic" ? false : null;
  });
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const tree = snap?.analysis.outline;
  const cards = useMemo(() => (tree ? visibleCards(tree, toggled) : []), [tree, toggled]);
  const suggested = useMemo(() => complete && !!tree && n > OVERVIEW_FROM && visibleCards(tree).length * 2 < n, [complete, tree, n]);
  const inOverview = grain === "semantic" && cards.length > 0 && (overview ?? suggested);
  const durations = useMemo(
    () => (!timeline ? [] : inOverview ? overviewDurations(timeline.steps, cards) : timeline.steps.map(semanticDuration)),
    [timeline, inOverview, cards],
  );
  const pace = useMemo<Pace>(
    () => ({ duration: (i) => durations[i] ?? STEP_MS, stops: inOverview ? cards.map((c) => c.to) : undefined, instant: reduced }),
    [durations, inOverview, cards, reduced],
  );
  const pb = usePlayback(n, complete, autoplay, pace);
  const si = timeline ? stepIndexAt(timeline, pb.p) : 0;
  const step = timeline?.steps[si];
  const pbRef = useRef(pb);
  pbRef.current = pb;
  // A grain change rebuilds the steps from the recording already loaded.
  // Land on the step that covers the event the user was looking at.
  useEffect(() => {
    const target = holdSeq.current;
    if (target == null || !timeline) return;
    holdSeq.current = null;
    let best = 0;
    let dist = Number.POSITIVE_INFINITY;
    timeline.steps.forEach((s, i) => {
      const d = Math.abs(s.seq - target);
      if (d < dist) { dist = d; best = i; }
    });
    pbRef.current.pause();
    pbRef.current.seek(best);
  }, [snap?.ver, timeline]);
  // A very long recording is planned a page of steps at a time.
  const page = snap?.analysis.page;
  const first = page?.first ?? 0;
  const pageRange = `the timeline shows steps ${(first + 1).toLocaleString("en-US")} to ${(first + n).toLocaleString("en-US")}`;
  const verNow = useRef<number | undefined>(undefined);
  const scanSentAt = useRef<number | undefined>(undefined);
  const goPage = useCallback((from: number | "end", land: number | "last" | "scan") => {
    // Any move of the user's own ends a search that was still looking.
    if (land === "scan") scanSentAt.current = verNow.current; else scan.current = null;
    holdStep.current = land === "scan" ? null : land;
    pbRef.current.pause();
    send({ type: "page", from });
  }, [send]);
  useEffect(() => {
    const land = holdStep.current;
    if (land === null || !timeline) return;
    holdStep.current = null;
    pbRef.current.pause();
    pbRef.current.seek(land === "last" ? timeline.length - 1 : Math.max(0, Math.min(timeline.length - 1, land - first)));
  }, [snap?.ver, timeline, first]);
  const stepNext = useCallback(() => {
    scan.current = null;
    if (page?.next !== undefined && si >= n - 1) goPage(page.next, first + si + 1);
    else pb.next();
  }, [page, first, si, n, goPage, pb]);
  const stepPrev = useCallback(() => {
    scan.current = null;
    // A page holds 20,000 steps; starting one short of that before this page keeps the step before it.
    if (first > 0 && si === 0) goPage(Math.max(0, first - 19_000), first - 1);
    else pb.prev();
  }, [first, si, goPage, pb]);
  const stepHome = useCallback(() => { scan.current = null; if (first > 0) goPage(0, 0); else pb.home(); }, [first, goPage, pb]);
  const stepEnd = useCallback(() => { scan.current = null; if (page?.next !== undefined) goPage("end", "last"); else pb.end(); }, [page, goPage, pb]);
  const fault = step?.tone === "error" ? step.fault : undefined;
  const stepLines = useMemo(() => timeline?.steps.map((s) => s.line) ?? [], [timeline]);
  const shownLine = currentLine(stepLines, si);

  // Breakpoints are source lines. `c` / `C` run the recorded timeline to the next / previous hit.
  const runToBreak = useCallback(
    (dir: 1 | -1) => {
      if (!timeline) return;
      const at = nextBreak(stepLines, si, dir, bps);
      if (at !== null) { pb.pause(); pb.seek(at); return; }
      // Not on this page: search the pages beyond it, one at a time.
      const more = dir === 1 ? page?.next : first > 0 ? Math.max(0, first - 19_000) : undefined;
      if (more === undefined || !bps.size) return;
      scan.current = { dir, bound: dir === 1 ? first + si : first, origin: { first, at: first + si } };
      goPage(more, "scan");
    },
    [timeline, stepLines, si, bps, pb, page, first, goPage],
  );
  useEffect(() => {
    verNow.current = snap?.ver;
    const s = scan.current;
    // Only a page that arrived after the request is searched, not the one still showing.
    if (!s || !timeline || holdStep.current !== null || snap?.ver === scanSentAt.current) return;
    const hit = scanPage(stepLines, first, s, bps);
    if (hit !== null) { scan.current = null; pbRef.current.pause(); pbRef.current.seek(hit); return; }
    const after = scanned(s, first, stepLines.length);
    const more = s.dir === 1 ? page?.next : first > 0 ? Math.max(0, first - 19_000) : undefined;
    if (more === undefined) {
      // Nothing anywhere: go back to where the search began.
      scan.current = null;
      goPage(s.origin.first, s.origin.at);
      return;
    }
    scan.current = after;
    goPage(more, "scan");
  }, [snap?.ver, timeline, stepLines, first, page, bps, goPage]);
  const lastSi = useRef(si);
  useEffect(() => {
    const from = lastSi.current;
    lastSi.current = si;
    if (from === si || !pb.playing || !bps.size) return;
    // Quick steps can pass between two painted frames: look at every one crossed.
    for (let q = Math.min(from + 1, si); q <= si; q++) {
      const line = stepLines[q];
      if (line === undefined || !bps.has(line)) continue;
      pb.pause();
      if (q !== si) pb.seek(q);
      return;
    }
  }, [si, stepLines, bps, pb]);

  const at = inOverview ? cardAt(cards, si) : -1;
  const card: Card | undefined = inOverview ? cards[at] : undefined;
  const opened = inOverview && tree ? openAncestors(tree, si, toggled) : [];
  /** Open a card into its parts, or close an open one, and show the end of the first part or of the whole. */
  const toggleCard = (c: Card, opening: boolean) => {
    const next = new Set(toggled);
    if (!next.delete(c.key)) next.add(c.key);
    setToggled(next);
    pb.pause();
    pb.seek(opening && tree ? visibleCards([c], next)[0].to : c.to);
  };
  // A card's title stands for it while it plays; a failure or a gap is said in the step's own words.
  const own = step?.tone === "error" || step?.tone === "gap";
  const said = card && !own ? card.title : step?.sentence;

  const frame = useMemo(() => (timeline && n ? frameAt(timeline, pb.p) : null), [timeline, n, pb.p]);
  // Reduced motion shows the narrated step (si), not Math.floor(p), so the
  // stage matches the sentence when p is between integers.
  const lo = timeline && n ? frameAt(timeline, si) : null;

  const maxAbs = useMemo(() => {
    const a = snap?.analysis.array;
    if (!a || !snap) return 1;
    let m = Math.max(1, ...a.initial.map(Math.abs));
    for (const s of snap.analysis.steps) {
      const d = s.scene === "array" ? s.delta : undefined;
      if (d?.type === "set" || d?.type === "insert") m = Math.max(m, Math.abs(d.value));
      if (d?.type === "replace") m = Math.max(m, ...d.values.map(Math.abs));
    }
    return m;
  }, [snap]);

  const toggleFocus = useCallback(async () => {
    setFocusMode((v) => {
      const next = !v;
      if (next) document.documentElement.requestFullscreen?.().catch(() => undefined);
      else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined);
      return next;
    });
  }, []);

  const doExport = useCallback(async () => {
    const text = rawRef.current;
    if (!text) return;
    try {
      const html = await exportStandaloneHtml({
        trace: text,
        title: (snap?.analysis.entry?.name ?? "trace").replace(/_/g, " "),
        theme,
        workerHref: workerUrl,
      });
      const base = (snap?.analysis.entry?.name ?? "algoverse-trace").replace(/[^A-Za-z0-9._-]+/g, "-");
      downloadText(`${base}.html`, html);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, [snap, theme]);

  const openFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setStatus("file");
    try {
      loadText(await readFileText(file));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, [loadText]);

  // A mouse press does not move focus onto a button, so Space still plays and pauses and
  // Home still goes to the start, however soon the key follows. A button reached by keyboard
  // keeps focus and its own keys. The listener captures, because the dialog stops its clicks
  // from bubbling; inside the dialog, focus stays where the dialog put it.
  useEffect(() => {
    const keepFocusOff = (e: MouseEvent) => {
      const button = (e.target as Element | null)?.closest?.("button");
      if (!button || button.closest(".help-card")) return;
      e.preventDefault(); // the click still happens
      const at = document.activeElement;
      if (at instanceof HTMLElement && at !== document.body && !at.closest(".help-card")) at.blur();
    };
    window.addEventListener("mousedown", keepFocusOff, true);
    return () => window.removeEventListener("mousedown", keepFocusOff, true);
  }, []);

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT") {
        const type = (e.target as HTMLInputElement).type;
        if (type !== "range" && type !== "file") return;
      }
      if (tag === "SELECT" || tag === "TEXTAREA") return;
      if ((e.target as HTMLElement | null)?.isContentEditable) return;
      if (help && e.key !== "Escape" && e.key !== "?") return;
      // Space on a focused button presses that button.
      if (e.key === " " && (tag === "BUTTON" || tag === "SUMMARY")) return;
      if (e.key === " ") {
        e.preventDefault();
        pb.toggle();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepPrev();
      } else if (e.key === "Home") {
        e.preventDefault();
        stepHome();
      } else if (e.key === "End") {
        e.preventDefault();
        stepEnd();
      } else if ((e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        runToBreak(e.key === "C" ? -1 : 1);
      } else if (e.key === "i") setInspector((v) => !v);
      else if (e.key === "t") setTheme((v) => (v === "dark" ? "light" : "dark"));
      else if (e.key === "?") setHelp((v) => !v);
      else if (e.key === "o") {
        e.preventDefault();
        fileRef.current?.click();
      } else if (e.key === "e") {
        e.preventDefault();
        void doExport();
      } else if (e.key === "f") {
        e.preventDefault();
        void toggleFocus();
      } else if (e.key === "Escape") {
        if (help) setHelp(false);
        else if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => undefined);
          setFocusMode(false);
        } else if (focusMode) setFocusMode(false);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [pb, help, focusMode, doExport, toggleFocus, runToBreak, stepNext, stepPrev, stepHome, stepEnd]);

  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) setFocusMode(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (!help) return;
    const root = document.querySelector(".help-card") as HTMLElement | null;
    if (!root) return;
    const prev = document.activeElement as HTMLElement | null;
    const close = root.querySelector<HTMLElement>("[data-testid=help-close]");
    (close ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = [...root.querySelectorAll<HTMLElement>("button")];
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey) {
        if (i <= 0) {
          e.preventDefault();
          items[items.length - 1].focus();
        }
      } else if (i === items.length - 1 || i < 0) {
        e.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [help]);

  // inspector data
  const [inspection, setInspection] = useState<{ step: Step; state: StateView; events: IrEvent[] } | null>(null);
  const current = inspection?.step === step ? inspection : null;
  const stateView = current?.state ?? null;
  const needState = inspector || snap?.analysis.scene === "generic";
  useEffect(() => {
    if (!needState || !step) return;
    const id = ++reqId.current;
    let live = true;
    const t = setTimeout(async () => {
      const r = await ask<Extract<FromWorker, { type: "state" }>>({ type: "state", id, seq: step.seq, evidence: step.evidence });
      if (!live) return;
      setInspection({ step, state: r.state, events: [] });
      if (!inspector || tab !== "events") return;
      const cited = step.evidence.length ? step.evidence : [step.seq];
      const from = Math.min(step.seq - 3, ...cited);
      const to = Math.max(step.seq + 3, ...cited);
      const e = await ask<Extract<FromWorker, { type: "events" }>>({ type: "events", id: ++reqId.current, from, to });
      if (live) setInspection({ step, state: r.state, events: e.events });
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [needState, inspector, tab, step, ask]);

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    await openFile(e.dataTransfer.files[0]);
  };

  const a = snap?.analysis;
  const src = a && step?.fid ? snap?.sources.find((s) => s.fid === step.fid) : snap?.sources.find((s) => s.fid === a?.entry?.fid) ?? snap?.sources[0];
  // A script's entry is the module scope; its file name says more than "<module>".
  const file = snap?.sources.find((s) => s.fid === a?.entry?.fid)?.path?.split(/[\\/]/).pop();
  const title = !a?.entry?.name ? "Waiting for a trace" : a.entry.moduleScope && file ? file : prettyName(a.entry.name);
  const live = status === "live" && !complete;
  // The program's output belongs on the step where it finished. A run that returned without being
  // fully recorded has no "done" step: its last step, a note about the recording, stands for it.
  const finished = step?.tone === "done" || (step?.tone === "gap" && a?.outcome === "return" && si === n - 1 && page?.next === undefined);
  const stdout = finished && complete ? snap?.output?.find((o) => o.stream === "stdout") : undefined;

  return (
    <div
      className={`app ${reduced ? "reduced" : ""} ${focusMode ? "focus-mode" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <a className="skip" href="#visualization">Skip to visualization</a>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".avtrace,.json,.gz,application/json,application/x-ndjson"
        data-testid="file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void openFile(f);
        }}
      />
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            <i /><i /><i />
          </span>
          <span className="wordmark">algoverse</span>
          <span className="sep">/</span>
          <h1 className="crumb" data-testid="title">
            {title}
            {a && <span className="mode"> · {live ? "Live" : "Replay"}</span>}
            {a?.outcome === "exception" && <span className="mode err"> · raised an exception</span>}
          </h1>
        </div>
        <div className="top-right">
          <span className={`status status-${status}${complete ? " status-done" : ""}`} data-testid="status" title={statusTitle(status, complete)}>
            <i />
            {statusText(status, complete, snap)}
          </span>
          {a?.legacy && <span className="legacy-pill" data-testid="legacy" title="Reduced frames from a saved v0.x document; not IR v1 events">v{a.legacy.version}</span>}
          <button className="text-btn" onClick={() => fileRef.current?.click()} aria-label="Open a trace file" title="Open a trace (o)" data-testid="open">
            <Icon.open /> Open
          </button>
          <button className="text-btn" onClick={() => void doExport()} aria-label="Export standalone HTML" title="Export HTML (e)" data-testid="export" disabled={!rawRef.current && !snap}>
            <Icon.export /> Export
          </button>
          <button className="icon-btn" onClick={() => void toggleFocus()} aria-label={focusMode ? "Exit fullscreen" : "Enter fullscreen"} title="Fullscreen (f)" data-testid="fullscreen" aria-pressed={focusMode}>
            {focusMode ? <Icon.collapse /> : <Icon.expand />}
          </button>
          <button className="icon-btn" onClick={() => setHelp((v) => !v)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" data-testid="help">
            <Icon.keyboard />
          </button>
          <button className="icon-btn" onClick={() => setTheme((v) => (v === "dark" ? "light" : "dark"))} aria-label="Toggle theme" title="Toggle theme (t)" data-testid="theme">
            {theme === "dark" ? <Icon.sun /> : <Icon.moon />}
          </button>
        </div>
      </header>

      {!a || !timeline || !n ? (
        <>{loadError && <p className="load-error" data-testid="load-error" role="alert">{loadError}</p>}<Empty status={status} hasToken={!!(params.token || params.code)} dragging={dragging} onOpen={() => fileRef.current?.click()} /></>
      ) : (
        <>
        {/* Said here too: a file that was refused leaves this recording on screen. */}
        {loadError && <p className="load-error" data-testid="load-error" role="alert">{loadError} <button type="button" className="chip" onClick={() => setLoadError(null)}>Dismiss</button></p>}
        <main className="body" style={{ ["--code-w" as string]: `${codeW}px` }}>
          <section className="panel code-panel" aria-label="Algorithm">
            <div className="panel-label">Algorithm</div>
            <Code text={src?.text} entryLine={a.entry?.line} line={shownLine} fileFid={src?.fid} error={step?.tone === "error"} bps={bps} onToggle={(l) => setBps((s) => toggleBreak(s, l))} />
            <div className="op-box" data-testid="operation">
              <span className="op-label">Current operation{shownLine ? ` · line ${shownLine}` : ""}</span>
              <span className={`op-value tone-${step?.tone}`}>{step ? operationTitle(step) : ""}</span>
            </div>
          </section>
          <div
            className="splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize source panel"
            aria-valuemin={240}
            aria-valuemax={640}
            aria-valuenow={codeW}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setCodeW((w) => Math.max(240, w - 24));
              if (e.key === "ArrowRight") setCodeW((w) => Math.min(640, w + 24));
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const startX = e.clientX;
              const start = codeW;
              const move = (ev: PointerEvent) => setCodeW(Math.min(640, Math.max(240, start + ev.clientX - startX)));
              const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
          />

          <section className="panel stage-panel" id="visualization" aria-label="Live visualization">
            <div className="stage-head">
              <span className="panel-label">{live ? "Live visualization" : "Visualization"}</span>
              <div className="stage-tools">
                <Legend kind={a.scene} sorting={!!a.array?.settledFrom || !!a.array?.sortedAtEnd} panels={a.engine?.panels.map((p) => p.kind) ?? []} />
                {pb.fps !== null && (
                  <span className="chip" hidden={!DIAGNOSTICS} data-testid="fps" data-median={pb.frame?.median ?? ""} data-p95={pb.frame?.p95 ?? ""} data-frames={pb.frame?.n ?? ""} title={pb.frame ? `median ${pb.frame.median} ms, p95 ${pb.frame.p95} ms over ${pb.frame.n} frames` : "Frames painted per second while the timeline is moving"}>{pb.fps} fps</span>
                )}
                {a.scene === "structures" && drawn && (
                  <button className="chip" hidden={!DIAGNOSTICS} data-testid="renderer" data-renderer={drawn.r} data-marks={drawn.marks}
                    title={`${drawn.marks.toLocaleString()} marks · ${renderer === "auto" ? "chosen automatically (SVG up to 2,000 marks, Canvas above)" : "forced"} · click to switch`}
                    onClick={() => setRenderer(drawn.r === "svg" ? "canvas" : "svg")}>
                    {drawn.r === "svg" ? "SVG" : "Canvas"}
                  </button>
                )}
              </div>
            </div>
            <div className={`stage ${fault ? "has-fault" : ""}`} data-testid="stage" data-step={si} data-p={pb.p} data-fps={pb.fps ?? ""} data-line={step?.line ?? ""} data-evidence={step?.evidence.join(",") ?? ""} data-tone={step?.tone} data-prov={step?.p}>
              <div className="stage-main">
              {a.scene === "generic" ? (
                <GenericStage view={stateView} cursors={snap?.analysis.cursors} series={snap?.analysis.series} />
              ) : a.scene === "structures" && frame?.kind === "structures" ? (
                <EngineStage frame={frame as StructureFrame} ver={snap!.ver} fetch={fetchScenes} pinKey={pinned.join("\n")} reduced={reduced} renderer={renderer} onRenderer={onRenderer} />
              ) : reduced && lo ? (
                <Stage f={lo} a={a} maxAbs={maxAbs} />
              ) : (
                frame && <Stage f={frame} a={a} maxAbs={maxAbs} />
              )}
              </div>
              {fault && <FaultStrip fault={fault} />}
            </div>
            {(a.engine?.panels.length ?? 0) > 4 && (
              <details className="pin-more">
                <summary>Keep a structure in view{pinned.length ? ` · ${pinned.length} kept` : ""}</summary>
                <div className="pin-row" role="group" aria-label="Other structures">
                <input className="pin-find" value={panelQuery} placeholder="Find a structure" aria-label="Find a structure" onChange={(ev) => setPanelQuery(ev.target.value)} />
                {pinGroups(a.engine!.panels.filter((p) => `${p.title} ${p.caption ?? ""}`.toLowerCase().includes(panelQuery.trim().toLowerCase()))).map(({ label, ids }) => {
                  const on = ids.some((id) => pinned.includes(id));
                  const last = ids[ids.length - 1];
                  return (
                    <button key={label} type="button" className={`pin${on ? " on" : ""}`} aria-pressed={on}
                      onClick={() => setPinned((cur) => on ? cur.filter((x) => !ids.includes(x)) : [...cur, last].slice(-4))}>
                      {ids.length > 1 ? `${label} ×${ids.length}` : label}
                    </button>
                  );
                })}
                </div>
              </details>
            )}
            {(a.scene === "structures" || (step?.frames && step.frames.length > 0)) && (
              <div className="call-stack" role="navigation" aria-label="Call stack" data-testid="call-stack">
                {(step?.frames ?? []).map((f) => (
                  <button key={f.fr} type="button" className={`call-frame${f.fr === step?.fr ? " on" : ""}`} onClick={() => { pb.pause(); pb.seek(f.at); }}>
                    <span>{f.name}</span>
                    {f.line ? <span className="muted">:{f.line}</span> : null}
                  </button>
                ))}
              </div>
            )}
            <div className="narration">
              <div className="narration-main">
                <p className={`sentence ${step?.tone === "error" ? "err" : step?.tone === "gap" ? "warn" : ""}`} data-testid="sentence" aria-live="polite">
                  {step?.tone === "error" && <span className="err-dot" aria-hidden />}
                  {said}
                </p>
                {card && (card.cards || opened.length > 0) && (
                  <div className="card-nav" data-testid="card-nav">
                    {opened.map((c) => (
                      <button key={c.key} type="button" className="call-frame" title={`${c.title}: show as one card`} onClick={() => toggleCard(c, false)}>{c.title} ▴</button>
                    ))}
                    {card.cards && <button type="button" className="call-frame on" data-testid="card-open" onClick={() => toggleCard(card, true)}>Open {card.cards.length} parts ▾</button>}
                  </div>
                )}
                {card && !own ? (
                  <ul className="card-lines" data-testid="card-lines">
                    {card.lines.filter((line) => line !== card.title).map((line, q) => <li key={q}>{line}</li>)}
                    {card.changes > card.lines.length && <li className="muted">and {card.changes - card.lines.length} more changes</li>}
                  </ul>
                ) : step && (!stdout?.text || step.tone === "gap") && <Story step={step} />}
                {stdout?.text && (
                  <button className="stdout-preview" onClick={() => { setTab("output"); setInspector(true); }}>
                    Standard output · {stdout.text.slice(0, 160)}{stdout.truncated || stdout.text.length > 160 ? "…" : ""}
                  </button>
                )}
              </div>
              <span className="counter" data-testid="counter">
                {card ? "Part" : "Step"} {(card ? at + 1 : first + si + 1).toLocaleString("en-US")} <span className="of">/ {(card ? cards.length : first + n).toLocaleString("en-US")}{live || page?.next !== undefined ? "+" : ""}</span>
              </span>
            </div>
            {/* One row of fixed height. A long recording learns that it has pages only after its first one has loaded:
                the two buttons then join the timeline, and nothing above moves. */}
            {/* A div with a role, not a changed element: the scrubber keeps its focus when the pages arrive. */}
            <div className="timeline-row" data-testid={page ? "pager" : undefined} role={page ? "navigation" : undefined} aria-label={page ? `Pages of steps: ${pageRange}` : undefined} title={page ? `This recording is long: ${pageRange}.` : undefined}>
              {page && <button className="pager-btn" title={`Earlier steps (${pageRange})`} disabled={!first} onClick={() => goPage(Math.max(0, first - 19_000), first - 1)}>Earlier steps</button>}
              {card
                ? <Scrubber p={at} n={cards.length} onSeek={(k) => pb.seek(cards[k].to)} steps={NO_STEPS} />
                : <Scrubber p={si} n={n} onSeek={pb.seek} steps={timeline.steps} />}
              {page && <button className="pager-btn" title={`Later steps (${pageRange})`} disabled={page.next === undefined} onClick={() => goPage(page.next!, page.next!)}>Later steps</button>}
            </div>
            <div className="controls">
              <div className="ctl-left">
                <select className="speed" value={inOverview ? "overview" : grain} aria-label="Timeline detail" data-testid="grain" title="Overview plays one call or loop pass at a time. Semantic stops on every operation. Detailed adds assignments, lines and branches. Raw stops on every recorded event. The program is not run again." onChange={(e) => {
                  const chosen = e.target.value as "overview" | "semantic" | "detailed" | "raw";
                  setOverview(chosen === "overview");
                  const next = chosen === "overview" ? "semantic" : chosen;
                  if (next === grain) return;
                  holdSeq.current = step?.seq ?? null;
                  setGrain(next);
                  pb.pause();
                  send({ type: "grain", grain: next });
                }}>
                  {tree && <option value="overview">Overview</option>}
                  <option value="semantic">Semantic</option>
                  <option value="detailed">Detailed</option>
                  <option value="raw">Raw events</option>
                </select>
                <select className="speed" value={pb.speed} onChange={(e) => pb.setSpeed(Number(e.target.value))} aria-label="Playback speed" data-testid="speed">
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>{s}×</option>
                  ))}
                </select>
              </div>
              <div className="ctl-mid">
                <button className="ctl" onClick={stepHome} aria-label="First step" title="First (Home)"><Icon.start /></button>
                <button className="ctl" onClick={stepPrev} aria-label="Previous step" title="Previous (←)" data-testid="prev"><Icon.prev /></button>
                <button className="ctl play" onClick={pb.toggle} aria-label={pb.playing ? "Pause" : "Play"} title="Play/Pause (Space)" data-testid="play">
                  {pb.playing ? <Icon.pause /> : <Icon.play />}
                </button>
                <button className="ctl" onClick={stepNext} aria-label="Next step" title="Next (→)" data-testid="next"><Icon.next /></button>
                <button className="ctl" onClick={stepEnd} aria-label="Last step" title="Last (End)"><Icon.end /></button>
              </div>
              <div className="ctl-right">
                <span className="meta" title="A step can group several recorded events. Raw events stops on each one. Open Evidence to inspect the inputs.">{step && !a.legacy ? `Event ${step.seq}${step.evidence.length > 1 ? ` · ${step.evidence.length} events in this step` : ""} · ` : ""}{snap!.received.toLocaleString()} events{a.gaps ? ` · ${a.gaps} gap${a.gaps > 1 ? "s" : ""}` : ""}{!complete || !a.complete ? ` · ${recordingNote(a)}` : ""}{a.limits?.length ? " · parts left out of the drawing (see Diagnostics)" : ""}</span>
              </div>
            </div>
          </section>
        </main>
        </>
      )}

      {a && timeline && n > 0 && (
        <section className={`drawer ${inspector ? "open" : ""}`} aria-label="Inspector">
          <button className="drawer-toggle" onClick={() => setInspector((v) => !v)} aria-expanded={inspector} aria-label="Toggle inspector" title="Inspector (i)" data-testid="inspector-toggle">
            <Icon.chevron />
          </button>
          {inspector && (
            <div className="drawer-body">
              <div className="tabs" role="tablist">
                {(["diag", "output", "vars", "step", "stack", "events"] as const).map((k) => (
                  <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab on" : "tab"} onClick={() => setTab(k)} data-testid={`tab-${k}`}>
                    {k === "diag" ? "Diagnostics" : k === "output" ? "Output" : k === "vars" ? "Variables" : k === "step" ? "Evidence" : k === "stack" ? "Call stack" : "Raw events"}
                  </button>
                ))}
              </div>
              <div className="tab-body">
                {tab === "diag" && snap && <Diagnostics snap={snap} fault={fault} />}
                {tab === "output" && <OutputPanel output={snap?.output} complete={!!snap?.ended} />}
                {tab === "vars" && <Vars view={stateView} />}
                {tab === "step" && step && <Evidence step={step} events={stateView?.evidence ?? []} />}
                {tab === "stack" && <Stack view={stateView} />}
                {tab === "events" && <Events events={current?.events ?? []} evidence={step?.evidence ?? []} />}
              </div>
            </div>
          )}
        </section>
      )}

      {help && (
        <div className="help" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={() => setHelp(false)}>
          <div className="help-card" role="document" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="help-head">
              <h2 id="help-title">Keyboard shortcuts</h2>
              <button className="icon-btn" onClick={() => setHelp(false)} aria-label="Close shortcuts" data-testid="help-close">
                <Icon.close />
              </button>
            </div>
            {[["Space", "Play / pause"], ["← →", "Previous / next step"], ["Home End", "First / last step"], ["c  Shift+C", "Run to next / previous breakpoint (click a line number to set one)"], ["o", "Open a trace"], ["e", "Export HTML"], ["f", "Fullscreen"], ["i", "Inspector"], ["t", "Theme"], ["?", "This help"], ["Esc", "Close / exit fullscreen"]].map(([k, v]) => (
              <div key={k} className="help-row"><kbd>{k}</kbd><span>{v}</span></div>
            ))}
          </div>
        </div>
      )}
      {dragging && <div className="drop-veil">Drop an .avtrace or legacy .json file to replay it</div>}
    </div>
  );
}

function Stage({ f, a, maxAbs, opacity }: { f: ReturnType<typeof frameAt>; a: Snapshot["analysis"]; maxAbs: number; opacity?: number }) {
  if (f.kind === "array") return <ArrayStage frame={f as ArrayFrame} maxAbs={maxAbs} opacity={opacity} />;
  if (f.kind === "graph" && a.graph) return <GraphStage frame={f as GraphFrame} meta={a.graph} opacity={opacity} />;
  return <div className="generic-stage">This trace has no array or graph to draw yet. Follow it in the code panel and the inspector.</div>;
}

function Story({ step }: { step: Step }) {
  const note = "note" in step ? step.note : undefined;
  if (!note) return null;
  if (!note.changes.length && !note.reads.length && !note.eval && !note.result) return null;
  return (
    <div className="story" data-testid="story">
      {note.expr && <code className="story-expr">{note.expr.trim()}</code>}
      <div className="story-row">
        {note.changes.map((c) => (
          <span key={`${c.name}:${c.prev}:${c.next}`} className="story-change" data-testid="story-change">
            <b>{c.name}</b>
            <span className="story-prev">{c.prev}</span>
            <span className="story-arrow" aria-hidden>→</span>
            {c.next}
          </span>
        ))}
        {note.reads.map((r) => (
          <span key={r.name} className="story-read">
            <b>{r.name}</b>
            {r.value}
          </span>
        ))}
        {note.eval && <span className="story-eval" data-testid="story-eval">{note.eval}</span>}
        {note.result && <span className="story-result" data-testid="story-result">{note.result}</span>}
      </div>
    </div>
  );
}

function prettyName(n: string): string {
  const s = n.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Frame rate and renderer are for whoever works on the Studio: `?perf` or `?renderer=` shows them. */
const DIAGNOSTICS = typeof location !== "undefined" && /[?&](perf|renderer)\b/.test(location.search);

const STOPPED: Record<string, string> = {
  execution_timeout: "the program timed out and was stopped",
  time_budget: "recording hit its time budget",
  event_limit: "recording hit its event limit",
  tracer_error: "the tracer reported an error",
  unsupported: "part of the run could not be recorded", // a value, an object or another thread
  detached: "the debugger detached",
};

/** Says apart what happened to the recording and what happened to the program. */
function recordingNote(a: { recording?: { termination?: string; executionContinued?: boolean } }): string {
  const t = a.recording?.termination;
  if (!t) return "incomplete";
  const why = STOPPED[t] ?? "recording is incomplete";
  return a.recording?.executionContinued ? `incomplete: ${why}; the program kept running` : `incomplete: ${why}`;
}

function statusText(s: LinkStatus, complete: boolean, snap: Snapshot | null): string {
  if (s === "file") return "Local file";
  if (complete) return "Local session";
  if (s === "live") return snap ? "Live" : "Connected";
  if (s === "connecting") return "Connecting";
  if (s === "reconnecting") return "Reconnecting";
  if (s === "denied") return "Not authorised";
  if (s === "unreachable") return "Hub not running";
  if (s === "offline") return "Hub offline";
  return "Local session";
}
function statusTitle(s: LinkStatus, complete: boolean): string {
  if (complete) return "Program finished; the recording is loaded.";
  if (s === "live") return "Receiving events from the running program.";
  if (s === "unreachable") return "This page cannot reach AlgoVerse. The hub for this window has exited.";
  if (s === "connecting") return "Opening the connection. Not connected yet.";
  return s;
}

function Diagnostics({ snap, fault }: { snap: Snapshot; fault?: Fault }) {
  const confirmed: { title: string; detail: string; category?: string }[] = [];
  const inferred: { title: string; detail: string; category?: string }[] = [];
  const notes: { title: string; detail: string; category?: string }[] = [];
  if (snap.corrupt) confirmed.push({ title: "Corrupt recording", detail: "The event stream failed validation. Playback may be incomplete." });
  const recorded = snap.diags ?? [];
  const hasSyntax = recorded.some((d) => d.category === "syntax" || d.code.startsWith("syntax"));
  const hasCompile = recorded.some((d) => d.category === "compile" || d.code.startsWith("compile"));
  if (snap.analysis.outcome === "exception" && !hasSyntax && !hasCompile) {
    confirmed.push({ title: "The program raised an exception", detail: "This is the recorded outcome, not an inferred warning.", category: "runtime" });
  }
  for (const d of recorded) {
    const category = d.category;
    const title = d.message;
    const detail = d.hint ?? (category === "syntax"
      ? "The compiler rejected the file. It was not imported or executed."
      : category === "compile"
        ? "The source could not be compiled. It was not imported or executed."
        : category === "logic"
          ? "This explanation is a heuristic and may be wrong."
          : d.code);
    const item = { title, detail, category };
    if ((d.certainty ?? (category === "logic" ? "inferred" : "confirmed")) === "inferred") inferred.push(item);
    else confirmed.push(item);
  }
  if (snap.analysis.gaps > 0) {
    const missed = snap.analysis.gapDetails ?? [];
    confirmed.push({
      title: `Incomplete recording: ${snap.analysis.gaps} gap(s)`,
      detail: `${missed.slice(0, 8).join("; ")}${missed.length > 8 ? `; and ${missed.length - 8} more` : ""}. Nothing missing was guessed.`,
    });
  }
  for (const limit of snap.analysis.limits ?? []) confirmed.push({ title: "Left out of the drawing", detail: limit });
  for (const problem of snap.problems) {
    if (problem.startsWith("Legacy ")) notes.push({ title: "Legacy v0.x document", detail: problem });
    else confirmed.push({ title: "Recording problem", detail: problem });
  }
  if (fault) {
    inferred.push({
      title: fault.sentence,
      detail: "The failing location is taken from the interpreter (observed). The explanation of why it failed is re-evaluated from the recording (inferred).",
    });
  }
  return (
    <div className="diag" data-testid="diagnostics">
      <p className="diag-lead">
        {confirmed.length || inferred.length
          ? "Issues at this recording, labelled by how sure we are."
          : "No confirmed errors or inferred warnings at this recording."}
      </p>
      {confirmed.map((x, i) => (
        <div key={`c${i}`} className="diag-item confirmed" data-kind="confirmed" data-category={x.category ?? ""}>
          <span className="diag-tag">Confirmed</span>
          {x.category ? <span className="diag-cat">{x.category}</span> : null}
          <strong>{x.title}</strong>
          <p>{x.detail}</p>
        </div>
      ))}
      {inferred.map((x, i) => (
        <div key={`i${i}`} className="diag-item inferred" data-kind="inferred" data-category={x.category ?? ""}>
          <span className="diag-tag">Inferred</span>
          {x.category ? <span className="diag-cat">{x.category}</span> : null}
          <strong>{x.title}</strong>
          <p>{x.detail}</p>
        </div>
      ))}
      {notes.map((x, i) => (
        <div key={`n${i}`} className="diag-item note" data-kind="note">
          <span className="diag-tag">Note</span>
          <strong>{x.title}</strong>
          <p>{x.detail}</p>
        </div>
      ))}
    </div>
  );
}

function Empty({ status, hasToken, dragging, onOpen }: { status: LinkStatus; hasToken: boolean; dragging: boolean; onOpen: () => void }) {
  const heading = !hasToken
    ? "Open a trace"
    : status === "denied"
      ? "This link has expired"
      : status === "unreachable"
        ? "AlgoVerse is not running"
        : status === "offline"
        ? "This recording is gone"
        : "Waiting for your program";
  const detail = !hasToken
    ? "Run a function decorated with @trace, or open an .avtrace or legacy v0.x JSON file."
    : status === "denied"
      ? "This link was already used or it belongs to an older run. Run the program again; a new window opens."
      : status === "unreachable"
        ? "Nothing is listening at this address, so this window is from a run that has exited. Run the program again, or open the saved .avtrace file."
        : status === "offline"
        ? "The hub is up, but it no longer has this recording. Run the program again, or open the saved .avtrace file."
        : status === "connecting" || status === "reconnecting"
          ? "Reaching the local hub. The first animation appears once events arrive."
          : "The first step appears here as soon as your traced function starts.";
  return (
    <main className={`empty ${dragging ? "drag" : ""}`}>
      <div className="empty-card">
        <h1>{heading}</h1>
        <p>{detail}</p>
        {!hasToken && (
          <button className="text-btn primary" onClick={onOpen} data-testid="open-empty">
            Open a file
          </button>
        )}
        <pre className="snippet">{`from algoverse import trace\n\n@trace\ndef my_function(data):\n    ...`}</pre>
      </div>
    </main>
  );
}

function Code({ text, entryLine, line, fileFid, error, bps, onToggle }: { text?: string; entryLine?: number; line?: number; fileFid?: number; error?: boolean; bps: ReadonlySet<number>; onToggle: (line: number) => void }) {
  const lines = useMemo(() => (text ?? "").replace(/\r\n?/g, "\n").split("\n"), [text]);
  const range = useMemo(() => functionSpan(lines, line ?? entryLine), [lines, line, entryLine]);
  const [a, b] = range;
  const ref = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const center = () => {
      const el = box.querySelector(".code-line.on") as HTMLElement | null;
      if (!el || box.clientHeight < 8) return;
      const delta = el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2 + el.clientHeight / 2;
      const top = Math.max(0, box.scrollTop + delta);
      if (Math.abs(delta) < 2) return;
      box.scrollTop = top;
    };
    center();
    const id = requestAnimationFrame(center);
    return () => cancelAnimationFrame(id);
  }, [line]);
  if (!text) return <div className="code empty-code">Source not available.</div>;
  // One line number is in the tab order; arrow keys move among the rest.
  const tabLine = Math.min(b, Math.max(a, cursor ?? line ?? a));
  const onLineKey = (e: ReactKeyboardEvent, no: number) => {
    const to = e.key === "ArrowUp" ? no - 1 : e.key === "ArrowDown" ? no + 1 : e.key === "Home" ? a : e.key === "End" ? b : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation(); // Home and End otherwise move the recording
    const next = Math.min(b, Math.max(a, to));
    setCursor(next);
    ref.current?.querySelector<HTMLButtonElement>(`[data-line="${next}"] .ln`)?.focus();
  };
  return (
    <div className={`code${b - a + 1 > 30 ? " dense" : ""}`} ref={ref} data-fid={fileFid}>
      {lines.slice(a - 1, b).map((l, q) => {
        const no = a + q;
        return (
          <div key={no} className={`code-line ${no === line ? (error ? "on err" : "on") : ""}${bps.has(no) ? " bp" : ""}`} data-line={no}>
            <button type="button" className="ln" tabIndex={no === tabLine ? 0 : -1} aria-pressed={bps.has(no)} aria-label={`Breakpoint on line ${no}`} title="Toggle breakpoint (up and down arrows move between lines)" onFocus={() => setCursor(no)} onKeyDown={(e) => onLineKey(e, no)} onClick={() => onToggle(no)}>{no}</button>
            <span className="src">{highlight(l)}</span>
          </div>
        );
      })}
    </div>
  );
}

const PROV_TEXT: Record<string, string> = {
  observed: "seen directly by the runtime hooks (line, call, return, exception)",
  reconstructed: "rebuilt exactly from recorded state changes (object diffs, replayed values)",
  inferred: "an interpretation beyond the events (e.g. the role of a container); may be wrong",
};

function Evidence({ step, events }: { step: Step; events: IrEvent[] }) {
  return (
    <dl className="evid" data-testid="evidence">
      <dt>Provenance</dt>
      <dd><span className={`pbadge ${step.p}`}>{step.p}</span> <span className="muted">{PROV_TEXT[step.p]}</span></dd>
      <dt>Confidence</dt>
      <dd>{Math.round(step.confidence * 100)}%</dd>
      {step.ops?.length ? (
        <>
          <dt>Recognised</dt>
          <dd data-testid="recognised-ops">
            {step.ops.map((o, q) => (
              <div key={q} className="rop">
                <b>{o.op}</b> <span className={`pbadge ${o.p}`}>{o.p}</span> <span className="muted">basis {o.basis} · {Math.round(o.confidence * 100)}% · seq {o.evidence.join(", ")}</span>
                <div className="muted">{o.why}</div>
                {o.decision && <div>{o.decision.confirmed ? "Confirmed by a branch event" : "Reconstructed from captured operands"}{o.decision.effect && ` · ${o.decision.effect}`}</div>}
              </div>
            ))}
          </dd>
        </>
      ) : null}
      <dt>Evidence seq</dt>
      <dd>{step.evidence.length ? step.evidence.join(", ") : "none (scene start)"}</dd>
      <dt>Events</dt>
      <dd>{events.length ? events.map((e) => `${e.k}·${e.p}`).join("  ") : "–"}</dd>
      {step.fault && (
        <>
          <dt>Failing access</dt>
          <dd><span className="pbadge inferred">inferred</span> {step.fault.sentence} <span className="muted">(columns observed; values re-evaluated from replayed state)</span></dd>
        </>
      )}
    </dl>
  );
}

function FaultStrip({ fault }: { fault: Fault }) {
  const items = fault.items ?? [];
  const len = fault.length ?? items.length;
  const shownMax = 14;
  const vis = items.slice(0, shownMax);
  const out = fault.kind === "index" && fault.index !== undefined && fault.index >= len;
  const neg = fault.kind === "index" && fault.index !== undefined && fault.index < -len;
  return (
    <div className="fault" data-testid="fault" role="note">
      <div className="fault-title">
        <span className="err-dot" aria-hidden />
        <code>{fault.expr}</code>
        <span>{fault.sentence.startsWith(fault.expr) ? fault.sentence.slice(fault.expr.length).trim() : fault.sentence}</span>
      </div>
      {items.length > 0 && (
        <div className="fault-row" aria-label={fault.target}>
          {neg && (
            <>
              <div className="fault-cell"><div className="fault-box ghost">?</div><span className="fault-idx bad">{fault.index}</span></div>
              <span className="fault-gap">…</span>
            </>
          )}
          {vis.map((v, q) => (
            <div key={q} className="fault-cell">
              <div className={`fault-box ${fault.kind === "zero" && q === fault.index ? "zero" : ""}`}>{display(v)}</div>
              <span className={`fault-idx ${fault.kind === "zero" && q === fault.index ? "bad" : ""}`}>{q}</span>
            </div>
          ))}
          {items.length > shownMax && <span className="fault-gap">… {items.length - shownMax} more</span>}
          {out && (
            <>
              {fault.index! > len && <span className="fault-gap">…</span>}
              <div className="fault-cell" data-testid="fault-ghost"><div className="fault-box ghost">?</div><span className="fault-idx bad">{fault.index}</span></div>
            </>
          )}
        </div>
      )}
      <span className="fault-note">
        {fault.target ? <><code>{fault.target}</code> as last recorded · </> : null}
        location from the interpreter (observed) · values re-evaluated from the recording (inferred)
      </span>
    </div>
  );
}

function Legend({ kind, sorting, panels }: { kind: string; sorting: boolean; panels: string[] }) {
  const items =
    kind === "graph"
      ? [["node-idle", "Unseen"], ["node-frontier", "Frontier"], ["node-visited", "Visited"], ["node-current", "Current"], ["node-path", "Path"]]
      : kind === "array"
        ? sorting
          ? [["idle", "Unsorted"], ["active", "Active"], ["settled", "Sorted"]]
          : [["idle", "Value"], ["active", "Active"]]
        : kind === "structures"
          ? [["idle", "Element"], ["active", "Changed"], ["compare", "Compared"],
            ...(panels.some((k) => k === "linked_list" || k === "tree") ? [["node-path", "Link"]] : []),
            ...(panels.includes("calltree") ? [["node-frontier", "Waiting"], ["node-current", "Running"], ["node-visited", "Returned"]] : []),
            ...(panels.includes("graph") ? [["node-frontier", "Frontier"], ["node-visited", "Visited"]] : [])]
          : [];
  return (
    <div className="legend" aria-label="Legend">
      {items.map(([c, l]) => (
        <span key={c} className="legend-item"><i className={`sw sw-${c}`} />{l}</span>
      ))}
    </div>
  );
}

function Scrubber({ p, n, onSeek, steps }: { p: number; n: number; onSeek: (i: number) => void; steps: Step[] }) {
  const max = Math.max(1, n - 1);
  const ticks = useMemo(() => {
    if (n > 140) return [];
    return steps.filter((s) => s.tone === "swap" || s.tone === "visit" || s.tone === "done").map((s) => s.i);
  }, [steps, n]);
  return (
    <div className="scrubber">
      <div className="track">
        <div className="fill" style={{ width: `${(p / max) * 100}%` }} />
        {ticks.map((i) => (
          <i key={i} className="tick" style={{ left: `${(i / max) * 100}%` }} />
        ))}
      </div>
      <input type="range" min={0} max={max} step={1} value={Math.round(p)} onChange={(e) => onSeek(Number(e.target.value))} aria-label="Timeline" data-testid="scrubber" />
    </div>
  );
}

function fmt(v: Value | undefined, objs: Map<number, StateView["objects"][number][1]>, depth = 0): string {
  if (!v) return "?";
  if (v.t === "ref") {
    const o = objs.get(v.oid);
    if (!o) return `<object #${v.oid}>`;
    if (o.kind === "object") {
      // An instance: its type and fields, never an empty list.
      const name = o.type?.name ?? "object";
      if (depth > 1) return `${name} {…}`;
      const body = o.entries.slice(0, 8).map(([k, x]) => `${k.t === "str" ? k.v : fmt(k, objs, depth + 1)}: ${fmt(x, objs, depth + 1)}`).join(", ");
      return `${name} {${body}${o.trunc || o.entries.length > 8 ? ", …" : ""}}`;
    }
    if (depth > 1) return o.kind === "dict" ? "{…}" : "[…]";
    if (o.kind === "dict") {
      const body = o.entries.slice(0, 12).map(([k, x]) => `${fmt(k, objs, depth + 1)}: ${fmt(x, objs, depth + 1)}`).join(", ");
      return `{${body}${o.trunc || o.entries.length > 12 ? ", …" : ""}}`;
    }
    const body = o.items.slice(0, 24).map((x) => fmt(x, objs, depth + 1)).join(", ");
    const tn = o.type?.name ?? o.kind;
    const open = tn === "tuple" ? "(" : tn === "set" ? "{" : "[";
    const close = tn === "tuple" ? ")" : tn === "set" ? "}" : "]";
    return `${tn === "deque" ? "deque(" : ""}${open}${body}${o.trunc || o.items.length > 24 ? ", …" : ""}${close}${tn === "deque" ? ")" : ""}`;
  }
  return display(v);
}

function Vars({ view }: { view: StateView | null }) {
  if (!view) return <p className="muted">Loading…</p>;
  const top = view.frames[view.frames.length - 1];
  if (!top) return <p className="muted">No active frame at this step.</p>;
  const objs = new Map(view.objects);
  return (
    <>
      {view.returned && <p className="muted">Final values</p>}
      <table className="vars">
        <tbody>
          {Object.entries(top.locals).map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{fmt(v, objs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Stack({ view }: { view: StateView | null }) {
  if (!view) return <p className="muted">Loading…</p>;
  return (
    <ol className="stack">
      {[...view.frames].reverse().map((f) => (
        <li key={f.fr}>
          <code>{f.qualname ?? f.name}</code>
          <span className="muted"> line {f.line ?? "?"}{view.returned && f.fr === view.frames[view.frames.length - 1]?.fr ? " · returned" : ""}</span>
        </li>
      ))}
    </ol>
  );
}

function Events({ events, evidence }: { events: IrEvent[]; evidence: number[] }) {
  const ev = new Set(evidence);
  return (
    <div className="events">
      {events.map((e) => (
        <pre key={e.seq} className={ev.has(e.seq) ? "ev on" : "ev"}>
          {JSON.stringify(e)}
        </pre>
      ))}
    </div>
  );
}
