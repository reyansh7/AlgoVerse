import type { StateView } from "./protocol";
import type { ObjState } from "@ir1/replay";
import { display, hiddenLabel, valueKey } from "@ir1/replay";
import type { IrEvent, Value } from "@ir1/types";
import type { NumSeries } from "@ir1/semantics";
import { SeriesStrip } from "./SeriesStrip";

/**
 * Generic fallback scene: no algorithm is recognised, so compose the objects
 * the frame actually holds: sequences as rows of tiles (tuples as segmented
 * tiles), mappings as key -> value rows, scalars as variable chips. Stable
 * identity: list tiles are keyed by slot, dict rows by key, chips by name, so
 * an append grows the row, an update re-strikes one tile and a new key slides
 * in. Pure function of the replayed state at the step's seq plus that step's
 * evidence events; nothing here is invented or keyed on names.
 */
type Mut = IrEvent & { k: "obj.mut" };

export function GenericStage({ view, cursors = [], series = [] }: { view: StateView | null; cursors?: string[]; series?: NumSeries[] }) {
  // Honest placeholder only: data-meaningful stays 0 until real trace values/ops appear.
  // Latency gates must not treat this chip as first-drawn marks.
  if (!view) {
    return (
      <div className="gx" data-testid="generic-stage" data-meaningful="0">
        <div className="gx-vars" aria-label="Variables">
          <span className="gx-var" data-placeholder="true"><span className="gx-var-name">…</span><span className="gx-var-val">loading</span></span>
        </div>
      </div>
    );
  }
  const top = view.frames[view.frames.length - 1] ?? null;
  const objs = new Map(view.objects);
  const mut = view.evidence.find((e) => e.k === "obj.mut") as Mut | undefined;
  const setVar = view.evidence.find((e) => e.k === "var.set") as (IrEvent & { k: "var.set"; name: string }) | undefined;
  const receivers = new Set(top?.receivers ?? []);
  const locals = (top ? Object.entries(top.locals) : []).filter(([name, v]) => {
    if (!receivers.has(name) || v.t !== "ref") return true;
    const o = objs.get(v.oid);
    if (!o || o.kind !== "object") return true;
    return o.entries.some(([, x]) => x.t !== "none" && x.t !== "ref");
  });
  const containers = locals.filter(([, v]) => v.t === "ref" && objs.has(v.oid));
  const scalars = locals.filter(([, v]) => v.t !== "ref");
  if (!top) {
    return (
      <div className="gx" data-testid="generic-stage" data-meaningful="0">
        <div className="gx-vars" aria-label="Variables">
          <span className="gx-var" data-placeholder="true">
            <span className="gx-var-name">status</span>
            <span className="gx-var-val">{view.returned ? "returned" : "waiting"}</span>
          </span>
        </div>
      </div>
    );
  }
  const keyed = (v: Value) => { const k = objs.get((v as { oid: number }).oid)!.kind; return k === "dict" || k === "object"; };
  const seqs = containers.filter(([, v]) => !keyed(v));
  const maps = containers.filter(([, v]) => keyed(v));
  // Evidence-discovered index variables (see ir1/cursors.ts): drawn under the cell they currently address.
  const curAt = new Map<number, string[]>();
  for (const name of cursors) {
    const v = top.locals[name];
    if (v && v.t === "int") { const n = "v" in v ? v.v : Number(v.s); (curAt.get(n) ?? curAt.set(n, []).get(n)!).push(name); }
  }
  const empty = seqs.length === 0 && maps.length === 0 && scalars.length === 0 && series.length === 0;
  // Meaningful = evidence-backed values or container tiles from the trace (not placeholders).
  const meaningful = seqs.length > 0 || maps.length > 0 || scalars.length > 0 || series.length > 0 || !!mut || !!setVar;
  return (
    <div className="gx" data-testid="generic-stage" data-meaningful={meaningful ? "1" : "0"}>
      {view.returned && <div className="gx-returned">final state · the function has returned</div>}
      <div className="gx-structs">
        {seqs.length > 0 && (
          <div className="gx-col">
            {seqs.map(([name, v]) => (
              <Sequence key={name} name={name} o={objs.get((v as { oid: number }).oid)!} objs={objs} mut={mut} curAt={curAt} />
            ))}
          </div>
        )}
        {maps.length > 0 && (
          <div className="gx-col gx-maps">
            {maps.map(([name, v]) => (
              <Mapping key={name} name={name} o={objs.get((v as { oid: number }).oid)!} objs={objs} mut={mut} />
            ))}
          </div>
        )}
      </div>
      {series.length > 0 && seqs.length === 0 && maps.length === 0 && <SeriesStrip series={series} seq={view.seq} />}
      {(scalars.length > 0 || empty) && (
        <div className="gx-vars" aria-label="Variables">
          {scalars.map(([k, v]) => (
            <span key={k} className={`gx-var ${setVar?.name === k ? "hot" : ""}`} data-var={k} data-evidence="1">
              <span className="gx-var-name">{k}</span>
              <span key={valueKey(v)} className="gx-var-val">{display(v)}</span>
            </span>
          ))}
          {empty && (
            <span className="gx-var" data-placeholder="true">
              <span className="gx-var-name">…</span>
              <span className="gx-var-val">running</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Header({ name, o, hot, op }: { name: string; o: ObjState; hot: boolean; op?: string }) {
  const n = o.kind === "dict" || o.kind === "object" ? o.entries.length : o.items.length;
  return (
    <div className="gx-head">
      <span className="gx-name">{name}</span>
      <span className="gx-type">{o.kind === "object" ? `${o.type?.name ?? "object"} object` : `${o.type?.name ?? o.kind} · ${n}${o.trunc ? "+" : ""}`}</span>
      {hot && op && <span className="gx-op">{opLabel(op)}</span>}
    </div>
  );
}

function opLabel(op: string): string {
  return ({ "attr.set": "set attribute", "attr.del": "delete attribute", append: "append", set: "update", insert: "insert", delete: "delete", pop: "pop", extend: "extend", reorder: "reorder", replace: "replace", add: "add", discard: "discard", clear: "clear" } as Record<string, string>)[op] ?? op;
}

function Sequence({ name, o, objs, mut, curAt }: { name: string; o: ObjState; objs: Map<number, ObjState>; mut?: Mut; curAt: Map<number, string[]> }) {
  const hot = !!mut && mut.oid === o.oid;
  const p0 = hot ? mut!.path?.[0] : undefined;
  const hotIdx = hot ? (typeof p0 === "number" ? p0 : mut!.op === "append" ? o.items.length - 1 : -1) : -1;
  const shown = o.items.slice(0, 48);
  return (
    <section className={`gx-struct ${hot ? "hot" : ""}`} data-obj={name}>
      <Header name={name} o={o} hot={hot} op={mut?.op} />
      <div className="gx-row">
        {shown.map((v, q) => (
          <div key={q} className="gx-slot">
            <Tile v={v} objs={objs} hot={q === hotIdx} cur={curAt.has(q)} k={`${q}:${valueKey(v)}:${tupleKey(v, objs)}`} />
            <span className="gx-idx">{q}</span>
            {curAt.get(q)?.map((c) => <span key={c} className="gx-cur" data-cursor={c}>▲ {c}</span>)}
          </div>
        ))}
        {(o.trunc || o.items.length > shown.length) && <span className="gx-more">{hiddenLabel(o, o.items.length, shown.length)}</span>}
        {o.items.length === 0 && <span className="gx-empty">empty</span>}
      </div>
    </section>
  );
}

function tupleKey(v: Value, objs: Map<number, ObjState>): string {
  if (v.t !== "ref") return "";
  const o = objs.get(v.oid);
  return o ? o.items.map((x) => valueKey(x)).join(",") + "|" + o.entries.map(([a, b]) => valueKey(a) + ":" + valueKey(b)).join(",") : "";
}

function Tile({ v, objs, hot, k, cur }: { v: Value; objs: Map<number, ObjState>; hot: boolean; k: string; cur?: boolean }) {
  const o = v.t === "ref" ? objs.get(v.oid) : undefined;
  if (o && (o.kind === "tuple" || o.kind === "list") && o.items.length > 0 && o.items.length <= 4 && o.items.every((x) => x.t !== "ref")) {
    return (
      <div key={k} className={`gx-tile seg ${hot ? "hot" : ""} ${cur ? "cur" : ""}`}>
        {o.items.map((x, q) => (
          <span key={q} className={`gx-seg ${q === 0 ? "first" : ""}`}>{display(x)}</span>
        ))}
      </div>
    );
  }
  return (
    <div key={k} className={`gx-tile ${hot ? "hot" : ""} ${cur ? "cur" : ""}`}>
      <span className="gx-seg first">{short(v, objs)}</span>
    </div>
  );
}

function Mapping({ name, o, objs, mut }: { name: string; o: ObjState; objs: Map<number, ObjState>; mut?: Mut }) {
  const hot = !!mut && mut.oid === o.oid;
  const p0 = hot ? mut!.path?.[0] : undefined;
  const hk = p0 !== undefined && typeof p0 !== "number" ? valueKey(p0 as Value) : null;
  const isObj = o.kind === "object";
  return (
    <section className={`gx-struct gx-map ${hot ? "hot" : ""}`} data-obj={name}>
      <Header name={name} o={o} hot={hot} op={mut?.op} />
      <div className="gx-kvs">
        {o.entries.slice(0, 24).map(([k, v]) => {
          const inner = isObj ? nestedOf(v, objs) : undefined;
          const innerHot = !!inner && !!mut && mut.oid === inner.oid;
          const isHot = (!!hk && valueKey(k) === hk) || innerHot;
          return (
            <div key={valueKey(k)} className={`gx-kv ${isHot ? "hot" : ""} ${inner ? "nested" : ""}`}>
              <span className="gx-k">{isObj && k.t === "str" ? `.${k.v}` : short(k, objs)}</span>
              <span className="gx-arrow" aria-hidden>{isObj ? "=" : "→"}</span>
              {inner ? (
                <Nested o={inner} objs={objs} mut={innerHot ? mut : undefined} />
              ) : (
                <span key={valueKey(v)} className="gx-v">{short(v, objs)}</span>
              )}
            </div>
          );
        })}
        {o.entries.length === 0 && <span className="gx-empty">empty</span>}
        {(o.trunc || o.entries.length > 24) && <span className="gx-more">{hiddenLabel(o, o.entries.length, 24)}</span>}
      </div>
    </section>
  );
}

const NESTABLE = new Set(["list", "tuple", "dict", "set", "frozenset", "deque"]);

/** A built-in container held in an object attribute: drawn with the same tile /
 * key-row language as top-level containers (not as a text dump). Identity is
 * the container's oid, so `self.order.append(x)` grows this row in place. */
function nestedOf(v: Value, objs: Map<number, ObjState>): ObjState | undefined {
  if (v.t !== "ref") return undefined;
  const o = objs.get(v.oid);
  return o && NESTABLE.has(o.kind) ? o : undefined;
}

function Nested({ o, objs, mut }: { o: ObjState; objs: Map<number, ObjState>; mut?: Mut }) {
  const tname = o.type?.name ?? o.kind;
  const p0 = mut?.path?.[0];
  if (o.kind === "dict") {
    const hk = p0 !== undefined && typeof p0 !== "number" ? valueKey(p0 as Value) : null;
    return (
      <div className="gx-nest gx-nest-map" data-nested={tname} data-oid={o.oid}>
        {o.entries.slice(0, 12).map(([k, v]) => (
          <span key={valueKey(k)} className={`gx-nkv ${hk && valueKey(k) === hk ? "hot" : ""}`}>
            <span className="gx-nk">{short(k, objs, 1)}</span>
            <span className="gx-arrow" aria-hidden>→</span>
            <span key={valueKey(v)} className="gx-nv">{short(v, objs, 1)}</span>
          </span>
        ))}
        {(o.trunc || o.entries.length > 12) && <span className="gx-more">{hiddenLabel(o, o.entries.length, 12)}</span>}
        {o.entries.length === 0 && <span className="gx-empty">empty {tname}</span>}
        {mut && <span className="gx-op">{opLabel(mut.op)}</span>}
      </div>
    );
  }
  const ordered = o.kind === "list" || o.kind === "tuple" || o.kind === "deque";
  const hotIdx = mut ? (typeof p0 === "number" ? p0 : mut.op === "append" ? o.items.length - 1 : -1) : -1;
  const shown = o.items.slice(0, 16);
  return (
    <div className={`gx-nest gx-row ${ordered ? "" : "unordered"}`} data-nested={tname} data-oid={o.oid}>
      {shown.map((v, q) => (
        <div key={ordered ? q : valueKey(v)} className="gx-slot">
          <Tile v={v} objs={objs} hot={q === hotIdx} k={`${q}:${valueKey(v)}`} />
          {ordered && <span className="gx-idx">{q}</span>}
        </div>
      ))}
      {(o.trunc || o.items.length > shown.length) && <span className="gx-more">{hiddenLabel(o, o.items.length, shown.length)}</span>}
      {o.items.length === 0 && <span className="gx-empty">empty {tname}</span>}
      {mut && <span className="gx-op">{opLabel(mut.op)}</span>}
    </div>
  );
}

function short(v: Value, objs: Map<number, ObjState>, depth = 0): string {
  if (v.t !== "ref") return display(v);
  const o = objs.get(v.oid);
  if (!o) return "…";
  if (o.kind === "object") {
    if (depth > 0) return `${o.type?.name ?? "object"}(…)`;
    return `${o.type?.name ?? "object"}(${o.entries.slice(0, 3).map(([k, x]) => `${k.t === "str" ? k.v : "?"}=${short(x, objs, 1)}`).join(", ")}${o.trunc || o.entries.length > 3 ? ", …" : ""})`;
  }
  if (depth > 0) return o.kind === "dict" ? "{…}" : o.type?.name === "tuple" ? "(…)" : "[…]";
  if (o.kind === "dict") return `{${o.entries.slice(0, 3).map(([k, x]) => `${short(k, objs, 1)}: ${short(x, objs, 1)}`).join(", ")}${o.trunc || o.entries.length > 3 ? ", …" : ""}}`;
  const inner = o.items.slice(0, 4).map((x) => short(x, objs, 1)).join(", ");
  return o.type?.name === "tuple" ? `(${inner})` : `[${inner}${o.trunc || o.items.length > 4 ? ", …" : ""}]`;
}

