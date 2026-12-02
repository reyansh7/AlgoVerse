import { useMemo } from "react";
import type { GraphMeta } from "@ir1/semantics";
import { layoutGraph, type GraphFrame, type NodeRole } from "@ir1/scene";

const W = 1000;
const H = 520;

const ROLE_VAR: Record<NodeRole, string> = {
  idle: "var(--node-idle)",
  frontier: "var(--node-frontier)",
  visited: "var(--node-visited)",
  current: "var(--node-current)",
  path: "var(--node-path)",
};

interface Props {
  meta: GraphMeta;
  frame: GraphFrame;
  opacity?: number;
}

/** Nodes and edges on a stable layout; roles cross-fade with t (pure). */
export function GraphStage({ meta, frame, opacity = 1 }: Props) {
  const geo = useMemo(() => {
    const pos = layoutGraph(meta);
    const pts = [...pos.values()];
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const pad = 54;
    const sx = (W - 2 * pad) / Math.max(1e-6, maxX - minX || 1);
    const sy = (H - 2 * pad - 70) / Math.max(1e-6, maxY - minY || 1);
    const s = Math.min(sx, sy);
    const ox = (W - s * (maxX - minX)) / 2;
    const oy = (H - 70 - s * (maxY - minY)) / 2;
    const xy = new Map<string, { x: number; y: number }>();
    for (const [k, p] of pos) xy.set(k, { x: ox + (p.x - minX) * s, y: oy + (p.y - minY) * s });
    let dmin = Infinity;
    for (const [a, b] of meta.edges) {
      const p = xy.get(a)!;
      const q = xy.get(b)!;
      dmin = Math.min(dmin, Math.hypot(p.x - q.x, p.y - q.y));
    }
    if (!Number.isFinite(dmin)) dmin = 120;
    const r = Math.max(12, Math.min(30, dmin * 0.3));
    return { xy, r };
  }, [meta]);
  const { from, to, t } = frame;
  const tree = new Set(to.tree.map(([a, b]) => `${a}|${b}`));
  const treeFrom = new Set(from.tree.map(([a, b]) => `${a}|${b}`));
  const pathKeys = new Set(Object.entries(to.roles).filter(([, r]) => r === "path").map(([k]) => k));
  const label = new Map(meta.nodes.map((n) => [n.key, n.label]));
  const fe = to.focusEdge;
  return (
    <svg className="stage-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Graph state" style={{ opacity }}>
      <g className="edges">
        {meta.edges.map(([a, b]) => {
          const p = geo.xy.get(a)!;
          const q = geo.xy.get(b)!;
          const key1 = `${a}|${b}`;
          const key2 = `${b}|${a}`;
          const inTo = tree.has(key1) || tree.has(key2);
          const inFrom = treeFrom.has(key1) || treeFrom.has(key2);
          const onPath = pathKeys.has(a) && pathKeys.has(b) && inTo;
          const w = inTo && inFrom ? 1 : inTo ? t : inFrom ? 1 - t : 0;
          return (
            <g key={key1}>
              <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} className="edge" />
              {w > 0 && <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={onPath ? "edge edge-path" : "edge edge-tree"} opacity={w} />}
            </g>
          );
        })}
        {fe && geo.xy.get(fe[0]) && geo.xy.get(fe[1]) && (
          <line
            x1={geo.xy.get(fe[0])!.x}
            y1={geo.xy.get(fe[0])!.y}
            x2={geo.xy.get(fe[0])!.x + (geo.xy.get(fe[1])!.x - geo.xy.get(fe[0])!.x) * t}
            y2={geo.xy.get(fe[0])!.y + (geo.xy.get(fe[1])!.y - geo.xy.get(fe[0])!.y) * t}
            className="edge edge-focus"
          />
        )}
      </g>
      <g className="nodes">
        {meta.nodes.map((n) => {
          const p = geo.xy.get(n.key)!;
          const ra = from.roles[n.key] ?? "idle";
          const rb = to.roles[n.key] ?? "idle";
          const isCur = to.focus === n.key;
          const wasCur = from.focus === n.key;
          const ring = isCur && wasCur ? 1 : isCur ? t : wasCur ? 1 - t : 0;
          const order = (t >= 0.5 ? to.order : from.order).indexOf(n.key);
          return (
            <g key={n.key} transform={`translate(${p.x} ${p.y})`} data-node={n.label} data-role={rb}>
              {ring > 0 && <circle r={geo.r + 7 + 3 * ring} className="node-ring" opacity={ring} />}
              <circle r={geo.r} fill={ROLE_VAR[ra]} className="node" />
              {ra !== rb && <circle r={geo.r} fill={ROLE_VAR[rb]} className="node" opacity={t} />}
              <text className={`node-label role-${t >= 0.5 ? rb : ra}`} fontSize={Math.max(11, geo.r * 0.72)} textAnchor="middle" dy="0.35em">
                {label.get(n.key)}
              </text>
              {order >= 0 && (
                <text className="node-order" y={geo.r + 16} textAnchor="middle" fontSize={11}>
                  {order + 1}
                </text>
              )}
            </g>
          );
        })}
      </g>
      <g className="queue" transform={`translate(${W / 2} ${H - 30})`}>
        <text className="queue-label" x={-W / 2 + 40} y={5}>
          Frontier
        </text>
        {(t >= 0.5 ? to.queue : from.queue).slice(0, 18).map((k, q, arr) => {
          const cw = 44;
          const x0 = -((arr.length - 1) * cw) / 2 + q * cw;
          return (
            <g key={k} transform={`translate(${x0} 0)`}>
              <rect x={-19} y={-15} width={38} height={30} rx={8} className="chip" />
              <text textAnchor="middle" dy="0.35em" className="chip-text">
                {label.get(k)}
              </text>
            </g>
          );
        })}
        {(t >= 0.5 ? to.queue : from.queue).length === 0 && (
          <text textAnchor="middle" dy="0.35em" className="chip-empty">
            empty
          </text>
        )}
      </g>
    </svg>
  );
}
