import type { StructureFrame } from "@ir1/scene";
import type { CellView, PanelView } from "@ir1/structures";

const W = 1000;
const H = 520;
const PAD = 28;

interface Props {
  frame: StructureFrame;
  opacity?: number;
}

/**
 * Recognised structures drawn from replayed state (M4). Elements keep stable
 * keys (object id or slot index), so the only motion is a real change of
 * position between two recorded states; highlights come from the current
 * op's targets. Pure function of the frame.
 */
export function StructureStage({ frame, opacity = 1 }: Props) {
  const scene = frame.t >= 0.5 ? frame.to : frame.from;
  const panels = scene.view.panels;
  // panel height follows what it holds: an emptied heap or stack shrinks instead of leaving a void
  const weight = (p: PanelView) => {
    const n = p.cells?.length ?? p.nodes?.length ?? p.grid?.length ?? 0;
    if (p.kind === "tree") return n ? 2.4 : 0.6;
    if (p.kind === "heap") return n > (p.base ?? 0) ? 1.2 + Math.min(1.4, Math.log2(n + 1) * 0.45) : 0.6;
    if (p.kind === "matrix") return Math.min(2.4, 0.6 + n * 0.2);
    if (p.kind === "stack") return Math.min(1.8, 0.7 + n * 0.14);
    return 1;
  };
  const total = panels.reduce((s, p) => s + weight(p), 0) || 1;
  let y = 6;
  return (
    <svg className="stage-svg struct-stage" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Data structures" style={{ opacity }} data-panels={panels.map((p) => p.kind).join(",")}>
      <defs>
        <marker id="sarrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1 1 L9 5 L1 9 z" className="s-arrowhead" />
        </marker>
        <marker id="sarrow-hl" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1 1 L9 5 L1 9 z" className="s-arrowhead hl" />
        </marker>
      </defs>
      {panels.map((p) => {
        const h = ((H - 12) * weight(p)) / total;
        const top = y;
        y += h;
        return (
          <g key={`${p.kind}-${p.oid}`} transform={`translate(0 ${top})`} className={`s-panel s-${p.kind}`} data-kind={p.kind} data-oid={p.oid}>
            <text x={PAD} y={16} className="s-title">{p.title}{p.hidden ? ` · ${p.hidden} more not drawn` : ""}</text>
            <Panel p={p} h={h - 24} />
          </g>
        );
      })}
    </svg>
  );
}

function Panel({ p, h }: { p: PanelView; h: number }) {
  const area = { x: PAD, y: 26, w: W - 2 * PAD, h: Math.max(40, h - 6) };
  if (p.kind === "heap") return <Heap p={p} area={area} />;
  if (p.kind === "tree" || p.kind === "linked_list") return <Nodes p={p} area={area} />;
  if (p.kind === "matrix") return <Grid p={p} area={area} />;
  if (p.kind === "stack") return <Stack p={p} area={area} />;
  return <Row cells={p.cells ?? []} area={area} ends={p.kind === "queue" ? ["front", "back"] : undefined} />;
}

type Area = { x: number; y: number; w: number; h: number };
const fs = (s: number) => Math.max(10, Math.min(22, s));

function Cell({ c, x, y, w, h, idx }: { c: CellView; x: number; y: number; w: number; h: number; idx?: string }) {
  return (
    <g className={`s-cell ${c.hl ? `hl hl-${c.hl}` : ""}`} style={{ transform: `translate(${x}px, ${y}px)` }} data-key={c.key} data-hl={c.hl ?? ""}>
      <rect width={w} height={h} rx={Math.min(10, w * 0.2)} />
      <text x={w / 2} y={h / 2} dy="0.35em" textAnchor="middle" fontSize={fs(Math.min(w * 0.36, h * 0.42))}>{c.label}</text>
      {idx !== undefined && <text x={w / 2} y={h + 15} textAnchor="middle" className="s-idx">{idx}</text>}
    </g>
  );
}

function Row({ cells, area, ends }: { cells: CellView[]; area: Area; ends?: [string, string] }) {
  const n = Math.max(1, cells.length);
  const gap = 8;
  const w = Math.min(72, (area.w - 120 - gap * (n - 1)) / n);
  const h = Math.min(56, area.h - 24);
  const total = n * w + (n - 1) * gap;
  const x0 = area.x + (area.w - total) / 2;
  const y = area.y + (area.h - h) / 2 - 6;
  return (
    <g>
      {cells.length === 0 && <text x={W / 2} y={y + h / 2} textAnchor="middle" className="s-empty">empty</text>}
      {cells.map((c, q) => <Cell key={c.key} c={c} x={x0 + q * (w + gap)} y={y} w={w} h={h} idx={c.key} />)}
      {ends && cells.length > 0 && (
        <>
          <text x={x0 - 12} y={y + h / 2} dy="0.35em" textAnchor="end" className="s-end">{ends[0]}</text>
          <text x={x0 + total + 12} y={y + h / 2} dy="0.35em" className="s-end">{ends[1]}</text>
        </>
      )}
    </g>
  );
}

function Stack({ p, area }: { p: PanelView; area: Area }) {
  const cells = p.cells ?? [];
  const n = Math.max(1, cells.length);
  const h = Math.max(16, Math.min(40, (area.h - 10) / n - 6));
  const w = 150;
  const x = area.x + (area.w - w) / 2;
  const bottom = area.y + area.h - 4;
  return (
    <g>
      <path d={`M ${x - 12} ${area.y + 4} V ${bottom + 4} H ${x + w + 12} V ${area.y + 4}`} className="s-well" />
      {cells.length === 0 && <text x={W / 2} y={bottom - 16} textAnchor="middle" className="s-empty">empty</text>}
      {cells.map((c, q) => <Cell key={c.key} c={c} x={x} y={bottom - (q + 1) * (h + 6)} w={w} h={h} />)}
      {cells.length > 0 && <text x={x + w + 24} y={bottom - n * (h + 6) + h / 2} dy="0.35em" className="s-end">top</text>}
    </g>
  );
}

function Grid({ p, area }: { p: PanelView; area: Area }) {
  const rows = p.grid ?? [];
  const nr = Math.max(1, rows.length);
  const nc = Math.max(1, ...rows.map((r) => r.length));
  const s = Math.min(54, (area.w - 40) / nc - 4, (area.h - 4) / nr - 4);
  const x0 = area.x + (area.w - nc * (s + 4)) / 2;
  const y0 = area.y + (area.h - nr * (s + 4)) / 2;
  return (
    <g>
      {rows.map((r, ri) => r.map((c, ci) => <Cell key={c.key} c={c} x={x0 + ci * (s + 4)} y={y0 + ri * (s + 4)} w={s} h={s} />))}
    </g>
  );
}

function Heap({ p, area }: { p: PanelView; area: Area }) {
  const cells = p.cells ?? [];
  const base = p.base ?? 0;
  const items = cells.slice(base);
  const depth = Math.max(1, Math.floor(Math.log2(Math.max(1, items.length))) + 1);
  const rowH = Math.min(72, (area.h - 84) / depth);
  const r = Math.max(13, Math.min(24, rowH * 0.36, area.w / Math.pow(2, depth - 1) / 2.6));
  const pos = items.map((_, k) => {
    const d = Math.floor(Math.log2(k + 1));
    const at = k + 1 - Math.pow(2, d);
    return { x: area.x + ((at + 0.5) / Math.pow(2, d)) * area.w, y: area.y + r + d * rowH };
  });
  // the backing list sits directly under the tree: the heap IS this list
  const rowY = Math.min(area.y + area.h - 52, area.y + 2 * r + (depth - 1) * rowH + 30);
  return (
    <g>
      {items.map((_, k) => (k === 0 ? null : <line key={`e${k}`} x1={pos[Math.floor((k - 1) / 2)].x} y1={pos[Math.floor((k - 1) / 2)].y} x2={pos[k].x} y2={pos[k].y} className="s-edge" />))}
      {items.map((c, k) => (
        <g key={c.key} className={`s-node ${c.hl ? `hl hl-${c.hl}` : ""}`} style={{ transform: `translate(${pos[k].x}px, ${pos[k].y}px)` }} data-key={c.key} data-hl={c.hl ?? ""}>
          <circle r={r} />
          <text dy="0.35em" textAnchor="middle" fontSize={fs(r * 0.8)}>{c.label}</text>
        </g>
      ))}
      {items.length === 0 && <text x={W / 2} y={area.y + 20} textAnchor="middle" className="s-empty">empty</text>}
      {items.length > 0 && <Row cells={cells} area={{ x: area.x, y: rowY, w: area.w, h: 62 }} />}
    </g>
  );
}

function Nodes({ p, area }: { p: PanelView; area: Area }) {
  const nodes = p.nodes ?? [];
  const list = p.kind === "linked_list";
  const maxX = Math.max(0, ...nodes.map((n) => n.x));
  const maxY = Math.max(0, ...nodes.map((n) => n.y));
  const perRow = list ? Math.min(nodes.length, 10) || 1 : 0;
  const rowsN = list ? Math.ceil(nodes.length / perRow) || 1 : 0;
  const r = list ? Math.min(28, area.h / (rowsN * 2.6), area.w / (perRow * 2.9)) : Math.max(13, Math.min(26, area.w / ((maxX + 1) * 2.4), area.h / ((maxY + 1) * 2.4)));
  const place = (n: { x: number; y: number }) => {
    if (list) {
      const row = Math.floor(n.x / perRow);
      const col = n.x % perRow;
      const sx = perRow > 1 ? (area.w - 2 * r - 20) / (perRow - 1) : 0;
      return { x: area.x + r + 10 + col * sx + (perRow === 1 ? area.w / 2 - r - 10 : 0), y: area.y + (area.h / (rowsN + 1)) * (row + 1) };
    }
    return { x: area.x + ((n.x + 0.5) / (maxX + 1)) * area.w, y: area.y + r + 4 + (maxY ? (n.y / maxY) * (area.h - 2 * r - 8) : 0) };
  };
  const at = new Map(nodes.map((n) => [n.id, place(n)]));
  return (
    <g>
      {(p.edges ?? []).map((e) => {
        const a = at.get(e.from), b = at.get(e.to);
        if (!a || !b) return null;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const ux = dx / d, uy = dy / d;
        return (
          <line key={`${e.from}-${e.to}-${e.slot}`} x1={a.x + ux * r} y1={a.y + uy * r} x2={b.x - ux * (r + 3)} y2={b.y - uy * (r + 3)}
            className={`s-edge ${e.hl ? "hl" : ""}`} markerEnd={list ? (e.hl ? "url(#sarrow-hl)" : "url(#sarrow)") : undefined} data-edge={`${e.from}-${e.to}`} />
        );
      })}
      {nodes.map((n) => {
        const q = at.get(n.id)!;
        return (
          <g key={n.id} className={`s-node ${n.hl ? `hl hl-${n.hl}` : ""}`} style={{ transform: `translate(${q.x}px, ${q.y}px)` }} data-oid={n.id} data-hl={n.hl ?? ""}>
            {list ? <rect x={-r} y={-r * 0.8} width={2 * r} height={1.6 * r} rx={10} /> : <circle r={r} />}
            <text dy="0.35em" textAnchor="middle" fontSize={fs(r * 0.72)}>{n.label}</text>
          </g>
        );
      })}
      {nodes.length === 0 && <text x={W / 2} y={area.y + area.h / 2} textAnchor="middle" className="s-empty">empty</text>}
    </g>
  );
}
