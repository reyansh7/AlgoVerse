import type { StateView } from "./protocol";
import type { ObjState } from "@ir1/replay";
import { display } from "@ir1/replay";
import type { IrEvent, Value } from "@ir1/types";

/**
 * Generic fallback scene: no algorithm is recognised, so draw what was
 * observed: the frame's containers (cells), its scalar locals, and the
 * mutation or assignment the current step is about. Pure function of the
 * replayed state at the step's seq plus that step's evidence events.
 */
export function GenericStage({ view }: { view: StateView | null }) {
  if (!view) return <div className="generic-stage muted">Loading state…</div>;
  const top = view.frames[view.frames.length - 1] ?? null;
  const objs = new Map(view.objects);
  const ev = view.evidence;
  const mut = ev.find((e) => e.k === "obj.mut") as (IrEvent & { k: "obj.mut" }) | undefined;
  const setVar = ev.find((e) => e.k === "var.set") as (IrEvent & { k: "var.set"; name: string }) | undefined;
  const locals = top ? Object.entries(top.locals) : [];
  const containers = locals.filter(([, v]) => v.t === "ref" && objs.has(v.oid));
  const scalars = locals.filter(([, v]) => v.t !== "ref");
  if (!top && !containers.length) {
    return <div className="generic-stage muted">The function has returned. Step back to inspect its state.</div>;
  }
  return (
    <div className="generic" data-testid="generic-stage">
      {containers.length > 0 && (
        <div className="g-objects">
          {containers.map(([name, v]) => {
            const o = objs.get((v as { oid: number }).oid)!;
            const hot = mut && mut.oid === o.oid;
            return (
              <div key={name} className={`g-card ${hot ? "hot" : ""}`} data-obj={name}>
                <div className="g-title">
                  <span className="g-name">{name}</span>
                  <span className="g-type">{o.type?.name ?? o.kind} · {o.kind === "dict" ? o.entries.length : o.items.length}</span>
                </div>
                <Cells o={o} objs={objs} hot={hot ? mut : undefined} />
              </div>
            );
          })}
        </div>
      )}
      {scalars.length > 0 && (
        <div className="g-locals">
          {scalars.map(([k, v]) => (
            <span key={k} className={`g-chip ${setVar?.name === k ? "hot" : ""}`} data-var={k}>
              <b>{k}</b> {display(v)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function short(v: Value, objs: Map<number, ObjState>, depth = 0): string {
  if (v.t !== "ref") return display(v);
  const o = objs.get(v.oid);
  if (!o) return "…";
  if (depth > 0) return o.kind === "dict" ? "{…}" : o.type?.name === "tuple" ? "(…)" : "[…]";
  if (o.kind === "dict") return `{${o.entries.slice(0, 3).map(([k, x]) => `${short(k, objs, 1)}: ${short(x, objs, 1)}`).join(", ")}${o.entries.length > 3 ? ", …" : ""}}`;
  const inner = o.items.slice(0, 4).map((x) => short(x, objs, 1)).join(", ");
  return o.type?.name === "tuple" ? `(${inner})` : `[${inner}${o.items.length > 4 ? ", …" : ""}]`;
}

function Cells({ o, objs, hot }: { o: ObjState; objs: Map<number, ObjState>; hot?: IrEvent & { k: "obj.mut" } }) {
  const p0 = hot?.path?.[0];
  if (o.kind === "dict") {
    const hk = p0 !== undefined && typeof p0 !== "number" ? JSON.stringify(p0) : null;
    return (
      <div className="g-dict">
        {o.entries.slice(0, 40).map(([k, v], q) => (
          <div key={q} className={`g-kv ${hk && JSON.stringify(k) === hk ? "hot" : ""}`}>
            <span className="g-k">{short(k, objs)}</span>
            <span className="g-v">{short(v, objs)}</span>
          </div>
        ))}
        {o.entries.length === 0 && <span className="g-empty">empty</span>}
      </div>
    );
  }
  const hotIdx = hot ? (typeof p0 === "number" ? p0 : hot.op === "append" ? o.items.length - 1 : -1) : -1;
  return (
    <div className="g-row">
      {o.items.slice(0, 60).map((v, q) => (
        <div key={q} className={`g-cell ${q === hotIdx ? "hot" : ""}`}>
          <span className="g-val">{short(v, objs)}</span>
          <span className="g-idx">{q}</span>
        </div>
      ))}
      {o.items.length === 0 && <span className="g-empty">empty</span>}
    </div>
  );
}
