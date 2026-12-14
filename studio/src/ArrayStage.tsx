import type { ArrayFrame } from "@ir1/scene";

const W = 1000;
const H = 500;
const BASE = H - 84;

interface Props {
  frame: ArrayFrame;
  maxAbs: number;
  opacity?: number;
}

/** Bars with values, stable ids, dashed swap arc. Pure function of the frame. */
export function ArrayStage({ frame, maxAbs, opacity = 1 }: Props) {
  const n = Math.max(frame.slots, 1);
  const slot = W / n;
  const barW = Math.min(slot * 0.68, 96);
  const usable = BASE - 96;
  const fs = Math.max(10, Math.min(30, slot * 0.34));
  const idxFs = Math.max(9, Math.min(17, slot * 0.22));
  const showValues = slot >= 16;
  const showIdx = slot >= 22;
  const cx = (x: number) => slot * x + slot / 2;
  const h = (v: number) => Math.max(6, (Math.abs(v) / (maxAbs || 1)) * usable);
  const r = Math.min(10, barW * 0.18);
  const arc = frame.arc;
  let arcPath: string | null = null;
  let arcLen = 0;
  if (arc && arc.from !== arc.to) {
    const x1 = cx(arc.from);
    const x2 = cx(arc.to);
    const top = Math.min(
      ...frame.bars.filter((b) => b.x >= Math.min(arc.from, arc.to) - 0.5 && b.x <= Math.max(arc.from, arc.to) + 0.5).map((b) => BASE - h(b.value)),
    );
    const y = top - 26 - fs;
    const lift = Math.min(90, Math.max(46, Math.abs(x2 - x1) * 0.42));
    arcPath = `M ${x1} ${y} C ${x1} ${y - lift}, ${x2} ${y - lift}, ${x2} ${y}`;
    arcLen = Math.abs(x2 - x1) + lift * 1.2;
  }
  return (
    <svg className="stage-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Array state" style={{ opacity }}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1 L8 5 L1 9" fill="none" stroke="var(--active)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      </defs>
      <line x1={0} x2={W} y1={BASE + 0.5} y2={BASE + 0.5} className="baseline" />
      {frame.bars.map((b) => {
        const x = cx(b.x);
        const bh = h(b.value);
        return (
          <g key={b.id} className={`bar bar-${b.role}`} opacity={b.opacity} data-bar-id={b.id} data-role={b.role}>
            <rect x={x - barW / 2} y={BASE - bh} width={barW} height={bh} rx={r} ry={r} />
            {showValues && (
              <text x={x} y={BASE - bh - 12} className="bar-value" fontSize={fs} textAnchor="middle">
                {b.label}
              </text>
            )}
          </g>
        );
      })}
      {showIdx &&
        Array.from({ length: n }, (_, q) => (
          <text key={q} x={cx(q)} y={BASE + 30} className="bar-index" fontSize={idxFs} textAnchor="middle">
            {q}
          </text>
        ))}
      {(frame.cursors ?? []).length >= 2 && (() => {
        const xs = frame.cursors!.map((c) => c.x);
        const lo = Math.min(...xs);
        const hi = Math.max(...xs);
        if (hi <= lo) return null;
        const x = cx(lo) - barW / 2;
        const w = cx(hi) - cx(lo) + barW;
        return <rect className="index-span" data-testid="index-span" x={x} y={BASE + 6} width={Math.max(4, w)} height={5} rx={2.5} />;
      })()}
      {(frame.cursors ?? []).map((c, q, all) => {
        const stack = all.filter((o, r) => r < q && Math.round(o.x) === Math.round(c.x)).length;
        const x = cx(c.x);
        const y = BASE + 46 + stack * 17;
        return (
          <g key={`cur:${c.name}`} className="cursor" opacity={c.opacity} data-cursor={c.name}>
            <path d={`M ${x} ${y - 9} l -6 10 h 12 z`} />
            <text x={x} y={y + 14} textAnchor="middle" fontSize={13}>{c.name}</text>
          </g>
        );
      })}
      {arcPath && (
        <path
          d={arcPath}
          className="swap-arc"
          markerEnd="url(#arrow)"
          markerStart="url(#arrow)"
          style={{ strokeDashoffset: (1 - Math.min(1, frame.t * 1.6)) * -arcLen * 0.4 }}
        />
      )}
    </svg>
  );
}
