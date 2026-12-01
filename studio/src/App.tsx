import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Timeline, frameAt, stepIndexAt, type ArrayFrame, type GraphFrame, type StructureFrame } from "@ir1/scene";
import type { Step } from "@ir1/semantics";
import type { Fault } from "@ir1/fault";
import { display } from "@ir1/replay";
import type { IrEvent, Value } from "@ir1/types";
import type { FromWorker, Snapshot, StateView, ToWorker } from "./protocol";
import { follow, latestSession, readFile, readParams, type LinkStatus } from "./source";
import { usePlayback, SPEEDS } from "./playback";
import { ArrayStage } from "./ArrayStage";
import { GraphStage } from "./GraphStage";
import { EngineStage, type Renderer } from "./EngineStage";
import { highlight } from "./highlight";
import { Icon } from "./icons";
import { GenericStage } from "./GenericStage";

type Theme = "dark" | "light";

function initialTheme(): Theme {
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
  const forced = new URLSearchParams(location.search).get("motion") === "reduce";
  const [rm, setRm] = useState(() => forced || matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setRm(forced || mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [forced]);
  return rm;
}

const TONE_LABEL: Record<Step["tone"], string> = {
  start: "Start",
  compare: "Compare",
  swap: "Swap elements",
  write: "Write",
  structure: "Restructure",
  visit: "Visit node",
  discover: "Discover node",
  look: "Inspect edge",
  path: "Build path",
  done: "Finished",
  note: "Step",
  error: "Exception",
  gap: "Recording gap",
};

export function App() {
  const workerRef = useRef<Worker | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<LinkStatus>("idle");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [inspector, setInspector] = useState(false);
  const [tab, setTab] = useState<"vars" | "step" | "stack" | "events">("vars");
  const [help, setHelp] = useState(false);
  const [dragging, setDragging] = useState(false);
  const reduced = useReducedMotion();
  const params = useMemo(readParams, []);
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

  // worker
  useEffect(() => {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    workerRef.current = w;
    w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === "snapshot") setSnap(m.snap);
      else {
        const cb = pending.current.get(m.id);
        if (cb) {
          pending.current.delete(m.id);
          cb(m);
        }
      }
    };
    return () => w.terminate();
  }, []);
  const send = useCallback((m: ToWorker) => workerRef.current?.postMessage(m), []);
  const ask = useCallback(<T extends FromWorker>(m: ToWorker & { id: number }) =>
    new Promise<T>((res) => {
      pending.current.set(m.id, res as (x: FromWorker) => void);
      send(m);
    }), [send]);
  const onLines = useCallback((lines: string[]) => send({ type: "lines", lines }), [send]);
  const fetchScenes = useCallback(async (ver: number, steps: number[]) => {
    const r = await ask<Extract<FromWorker, { type: "scenes" }>>({ type: "scenes", id: ++reqId.current, ver, steps });
    return { ver: r.ver, scenes: r.scenes };
  }, [ask]);
  const [renderer, setRenderer] = useState<Renderer>(() => {
    const q = new URLSearchParams(location.search).get("renderer");
    return q === "svg" || q === "canvas" ? q : "auto";
  });
  const [drawn, setDrawn] = useState<{ r: "svg" | "canvas"; marks: number } | null>(null);
  const onRenderer = useCallback((r: "svg" | "canvas", marks: number) => setDrawn((d) => (d && d.r === r && d.marks === marks ? d : { r, marks })), []);

  // hub connection
  useEffect(() => {
    if (!params.token) return;
    const ctl = new AbortController();
    (async () => {
      const sid = params.session ?? (await latestSession(params.token!).catch(() => null));
      if (!sid) {
        setStatus("offline");
        return;
      }
      await follow(sid, params.token!, onLines, setStatus, ctl.signal);
    })();
    return () => ctl.abort();
  }, [params, onLines]);

  const timeline = useMemo(() => (snap ? new Timeline(snap.analysis) : null), [snap]);
  const n = timeline?.length ?? 0;
  const complete = !!snap?.complete;
  const autoplay = new URLSearchParams(location.search).get("autoplay") !== "0";
  const pb = usePlayback(n, complete, autoplay);
  const si = timeline ? stepIndexAt(timeline, pb.p) : 0;
  const step = timeline?.steps[si];
  const fault = step?.tone === "error" ? step.fault : undefined;

  const frame = useMemo(() => (timeline && n ? frameAt(timeline, pb.p) : null), [timeline, n, pb.p]);
  const lo = timeline && n ? frameAt(timeline, Math.floor(pb.p)) : null;
  const hi = timeline && n ? frameAt(timeline, Math.min(n - 1, Math.ceil(pb.p))) : null;
  const fade = pb.p - Math.floor(pb.p);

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

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
      if (tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === " ") {
        e.preventDefault();
        pb.toggle();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        pb.next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        pb.prev();
      } else if (e.key === "Home") {
        e.preventDefault();
        pb.home();
      } else if (e.key === "End") {
        e.preventDefault();
        pb.end();
      } else if (e.key === "i") setInspector((v) => !v);
      else if (e.key === "t") setTheme((v) => (v === "dark" ? "light" : "dark"));
      else if (e.key === "?") setHelp((v) => !v);
      else if (e.key === "Escape") setHelp(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [pb]);

  // inspector data
  const [stateView, setStateView] = useState<StateView | null>(null);
  const [events, setEvents] = useState<IrEvent[]>([]);
  const needState = inspector || snap?.analysis.scene === "generic";
  useEffect(() => {
    if (!needState || !step) return;
    const id = ++reqId.current;
    let live = true;
    const t = setTimeout(async () => {
      const r = await ask<Extract<FromWorker, { type: "state" }>>({ type: "state", id, seq: step.seq, evidence: step.evidence });
      if (!live) return;
      setStateView(r.state);
      if (!inspector) return;
      const ev = step.evidence.length ? step.evidence : [step.seq];
      const e = await ask<Extract<FromWorker, { type: "events" }>>({ type: "events", id: ++reqId.current, from: Math.min(...ev) - 3, to: Math.max(...ev) + 3 });
      if (live) setEvents(e.events);
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [needState, inspector, step, ask]);

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    setStatus("file");
    await readFile(f, onLines);
  };

  const a = snap?.analysis;
  const src = a && step?.fid ? snap?.sources.find((s) => s.fid === step.fid) : snap?.sources.find((s) => s.fid === a?.entry?.fid) ?? snap?.sources[0];
  const title = a?.entry?.name ? prettyName(a.entry.name) : "Waiting for a trace";
  const live = status === "live" && !complete;

  return (
    <div
      className={`app ${reduced ? "reduced" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            <i /><i /><i />
          </span>
          <span className="wordmark">algoverse</span>
          <span className="sep">/</span>
          <span className="crumb" data-testid="title">
            {title}
            {a && <span className="mode"> · {live ? "Live" : "Replay"}</span>}
            {a?.outcome === "exception" && <span className="mode err"> · raised an exception</span>}
          </span>
        </div>
        <div className="top-right">
          <span className={`status status-${status}${complete ? " status-done" : ""}`} data-testid="status" title={statusTitle(status, complete)}>
            <i />
            {statusText(status, complete, snap)}
          </span>
          <button className="icon-btn" onClick={() => setHelp((v) => !v)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
            <Icon.keyboard />
          </button>
          <button className="icon-btn" onClick={() => setTheme((v) => (v === "dark" ? "light" : "dark"))} aria-label="Toggle theme" title="Toggle theme (t)" data-testid="theme">
            {theme === "dark" ? <Icon.sun /> : <Icon.moon />}
          </button>
        </div>
      </header>

      {!a || !timeline || !n ? (
        <Empty status={status} hasToken={!!params.token} dragging={dragging} />
      ) : (
        <main className="body">
          <section className="panel code-panel" aria-label="Algorithm">
            <div className="panel-label">Algorithm</div>
            <Code text={src?.text} entryLine={a.entry?.line} line={step?.line} fileFid={src?.fid} error={step?.tone === "error"} />
            <div className="op-box" data-testid="operation">
              <span className="op-label">Current operation</span>
              <span className={`op-value tone-${step?.tone}`}>{step ? (((step.scene === "generic" || step.scene === "structures") && step.label) || TONE_LABEL[step.tone]) : ""}</span>
            </div>
          </section>

          <section className="panel stage-panel" aria-label="Live visualization">
            <div className="stage-head">
              <span className="panel-label">{live ? "Live visualization" : "Visualization"}</span>
              <div className="stage-tools">
                <Legend kind={a.scene} sorting={!!a.array?.settledFrom || !!a.array?.sortedAtEnd} panels={a.engine?.panels.map((p) => p.kind) ?? []} />
                {a.scene === "structures" && drawn && (
                  <button className="chip" data-testid="renderer" data-renderer={drawn.r} data-marks={drawn.marks}
                    title={`${drawn.marks.toLocaleString()} marks · ${renderer === "auto" ? "chosen automatically (SVG up to 2,000 marks, Canvas above)" : "forced"} · click to switch`}
                    onClick={() => setRenderer(drawn.r === "svg" ? "canvas" : "svg")}>
                    {drawn.r === "svg" ? "SVG" : "Canvas"}
                  </button>
                )}
              </div>
            </div>
            <div className={`stage ${fault ? "has-fault" : ""}`} data-testid="stage" data-step={si} data-p={pb.p} data-line={step?.line ?? ""} data-evidence={step?.evidence.join(",") ?? ""} data-tone={step?.tone} data-prov={step?.p}>
              <div className="stage-main">
              {a.scene === "generic" ? (
                <GenericStage view={stateView && stateView.seq === step?.seq ? stateView : null} />
              ) : a.scene === "structures" && frame?.kind === "structures" ? (
                <EngineStage frame={frame as StructureFrame} ver={snap!.ver} fetch={fetchScenes} reduced={reduced} renderer={renderer} onRenderer={onRenderer} />
              ) : reduced && lo && hi ? (
                <div className="xfade">
                  <Stage f={lo} a={a} maxAbs={maxAbs} opacity={1 - fade} />
                  {fade > 0 && <Stage f={hi} a={a} maxAbs={maxAbs} opacity={fade} />}
                </div>
              ) : (
                frame && <Stage f={frame} a={a} maxAbs={maxAbs} />
              )}
              </div>
              {fault && <FaultStrip fault={fault} />}
            </div>
            <div className="narration">
              <p className={`sentence ${step?.tone === "error" ? "err" : step?.tone === "gap" ? "warn" : ""}`} data-testid="sentence" aria-live="polite">
                {step?.tone === "error" && <span className="err-dot" aria-hidden />}
                {step?.sentence}
              </p>
              <span className="counter" data-testid="counter">
                Step {si + 1} <span className="of">/ {n}{live ? "+" : ""}</span>
              </span>
            </div>
            <Scrubber p={pb.p} n={n} onSeek={pb.seek} steps={timeline.steps} />
            <div className="controls">
              <div className="ctl-left">
                <select className="speed" value={pb.speed} onChange={(e) => pb.setSpeed(Number(e.target.value))} aria-label="Playback speed" data-testid="speed">
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>{s}×</option>
                  ))}
                </select>
              </div>
              <div className="ctl-mid">
                <button className="ctl" onClick={pb.home} aria-label="First step" title="First (Home)"><Icon.start /></button>
                <button className="ctl" onClick={pb.prev} aria-label="Previous step" title="Previous (←)" data-testid="prev"><Icon.prev /></button>
                <button className="ctl play" onClick={pb.toggle} aria-label={pb.playing ? "Pause" : "Play"} title="Play/Pause (Space)" data-testid="play">
                  {pb.playing ? <Icon.pause /> : <Icon.play />}
                </button>
                <button className="ctl" onClick={pb.next} aria-label="Next step" title="Next (→)" data-testid="next"><Icon.next /></button>
                <button className="ctl" onClick={pb.end} aria-label="Last step" title="Last (End)"><Icon.end /></button>
              </div>
              <div className="ctl-right">
                <span className="meta">{snap!.received.toLocaleString()} events{a.gaps ? ` · ${a.gaps} gap${a.gaps > 1 ? "s" : ""}` : ""}</span>
              </div>
            </div>
          </section>
        </main>
      )}

      {a && timeline && n > 0 && (
        <section className={`drawer ${inspector ? "open" : ""}`} aria-label="Inspector">
          <button className="drawer-toggle" onClick={() => setInspector((v) => !v)} aria-expanded={inspector} aria-label="Toggle inspector" title="Inspector (i)" data-testid="inspector-toggle">
            <Icon.chevron />
          </button>
          {inspector && (
            <div className="drawer-body">
              <div className="tabs" role="tablist">
                {(["vars", "step", "stack", "events"] as const).map((k) => (
                  <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab on" : "tab"} onClick={() => setTab(k)} data-testid={`tab-${k}`}>
                    {k === "vars" ? "Variables" : k === "step" ? "Evidence" : k === "stack" ? "Call stack" : "Raw events"}
                  </button>
                ))}
              </div>
              <div className="tab-body">
                {tab === "vars" && <Vars view={stateView} />}
                {tab === "step" && step && <Evidence step={step} events={stateView?.evidence ?? []} />}
                {tab === "stack" && <Stack view={stateView} />}
                {tab === "events" && <Events events={events} evidence={step?.evidence ?? []} />}
              </div>
            </div>
          )}
        </section>
      )}

      {help && (
        <div className="help" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setHelp(false)}>
          <div className="help-card">
            {[["Space", "Play / pause"], ["← →", "Previous / next step"], ["Home End", "First / last step"], ["i", "Inspector"], ["t", "Theme"], ["?", "This help"]].map(([k, v]) => (
              <div key={k} className="help-row"><kbd>{k}</kbd><span>{v}</span></div>
            ))}
          </div>
        </div>
      )}
      {dragging && <div className="drop-veil">Drop an .avtrace file to replay it</div>}
    </div>
  );
}

function Stage({ f, a, maxAbs, opacity }: { f: ReturnType<typeof frameAt>; a: Snapshot["analysis"]; maxAbs: number; opacity?: number }) {
  if (f.kind === "array") return <ArrayStage frame={f as ArrayFrame} maxAbs={maxAbs} opacity={opacity} />;
  if (f.kind === "graph" && a.graph) return <GraphStage frame={f as GraphFrame} meta={a.graph} opacity={opacity} />;
  return <div className="generic-stage">This trace has no array or graph to draw yet. Follow it in the code panel and the inspector.</div>;
}

function prettyName(n: string): string {
  const s = n.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function statusText(s: LinkStatus, complete: boolean, snap: Snapshot | null): string {
  if (s === "file") return "Local file";
  if (complete) return "Local session";
  if (s === "live") return snap ? "Live" : "Connected";
  if (s === "connecting") return "Connecting";
  if (s === "reconnecting") return "Reconnecting";
  if (s === "denied") return "Not authorised";
  if (s === "offline") return "Hub offline";
  return "Local session";
}
function statusTitle(s: LinkStatus, complete: boolean): string {
  if (complete) return "Program finished; the full trace is loaded.";
  if (s === "live") return "Receiving events from the running program.";
  return s;
}

function Empty({ status, hasToken, dragging }: { status: LinkStatus; hasToken: boolean; dragging: boolean }) {
  return (
    <main className={`empty ${dragging ? "drag" : ""}`}>
      <div className="empty-card">
        <h1>{hasToken ? (status === "denied" ? "This link has expired" : "Waiting for your program") : "Open a trace"}</h1>
        <p>
          {hasToken
            ? status === "denied"
              ? "Run your program again to get a fresh link."
              : "The first step appears here as soon as your traced function starts."
            : "Run a function decorated with @trace, or drop an .avtrace file anywhere on this page."}
        </p>
        <pre className="snippet">{`from algoverse import trace\n\n@trace\ndef my_function(data):\n    ...`}</pre>
      </div>
    </main>
  );
}

function Code({ text, entryLine, line, fileFid, error }: { text?: string; entryLine?: number; line?: number; fileFid?: number; error?: boolean }) {
  const lines = useMemo(() => (text ?? "").replace(/\r\n?/g, "\n").split("\n"), [text]);
  const range = useMemo(() => {
    if (!entryLine || !lines.length) return [1, lines.length] as const;
    let start = entryLine;
    while (start > 1 && lines[start - 2]?.trim().startsWith("@")) start--;
    const defIdx = lines.findIndex((l, q) => q >= entryLine - 1 && /^\s*(async\s+)?def\s/.test(l));
    const indent = defIdx >= 0 ? (lines[defIdx].match(/^\s*/)?.[0].length ?? 0) : 0;
    let end = defIdx >= 0 ? defIdx + 1 : lines.length;
    for (let q = end; q < lines.length; q++) {
      const l = lines[q];
      if (!l.trim()) continue;
      if ((l.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
      end = q + 1;
    }
    return [start, end] as const;
  }, [lines, entryLine]);
  const [a, b] = line && (line < range[0] || line > range[1]) ? [1, lines.length] : range;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector(".code-line.on") as HTMLElement | null;
    if (el && ref.current) {
      const box = ref.current;
      if (el.offsetTop < box.scrollTop + 40 || el.offsetTop > box.scrollTop + box.clientHeight - 90)
        box.scrollTo({ top: el.offsetTop - box.clientHeight / 2, behavior: "smooth" });
    }
  }, [line]);
  if (!text) return <div className="code empty-code">Source not available.</div>;
  return (
    <div className={`code${b - a + 1 > 30 ? " dense" : ""}`} ref={ref} data-fid={fileFid}>
      {lines.slice(a - 1, b).map((l, q) => {
        const no = a + q;
        return (
          <div key={no} className={`code-line ${no === line ? (error ? "on err" : "on") : ""}`} data-line={no}
            style={{ ["--ind" as string]: `${(l.match(/^\s*/)?.[0].length ?? 0) + 4}ch` }}>
            <span className="ln">{no}</span>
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
    if (depth > 1) return o.kind === "dict" ? "{…}" : "[…]";
    if (o.kind === "dict") {
      const body = o.entries.slice(0, 12).map(([k, x]) => `${fmt(k, objs, depth + 1)}: ${fmt(x, objs, depth + 1)}`).join(", ");
      return `{${body}${o.entries.length > 12 ? ", …" : ""}}`;
    }
    const body = o.items.slice(0, 24).map((x) => fmt(x, objs, depth + 1)).join(", ");
    const tn = o.type?.name ?? o.kind;
    const open = tn === "tuple" ? "(" : tn === "set" ? "{" : "[";
    const close = tn === "tuple" ? ")" : tn === "set" ? "}" : "]";
    return `${tn === "deque" ? "deque(" : ""}${open}${body}${o.items.length > 24 ? ", …" : ""}${close}${tn === "deque" ? ")" : ""}`;
  }
  return display(v);
}

function Vars({ view }: { view: StateView | null }) {
  if (!view) return <p className="muted">Loading…</p>;
  const top = view.frames[view.frames.length - 1];
  if (!top) return <p className="muted">No active frame at this step.</p>;
  const objs = new Map(view.objects);
  return (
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
  );
}

function Stack({ view }: { view: StateView | null }) {
  if (!view) return <p className="muted">Loading…</p>;
  return (
    <ol className="stack">
      {[...view.frames].reverse().map((f) => (
        <li key={f.fr}>
          <code>{f.qualname ?? f.name}</code>
          <span className="muted"> line {f.line ?? "?"}</span>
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
