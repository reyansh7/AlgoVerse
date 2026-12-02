import type { NumSeries } from "@ir1/semantics";

/**
 * Small multiples for numeric variables that move: one sparkline per variable, drawn up to the
 * current step, so convergence, growth and oscillation read at a glance. Axes are per variable and
 * fixed for the whole run (the curve extends; nothing rescales as you step). Evidence only: each point
 * is an observed assignment.
 */
const W = 236, H = 84, PAD = 8;

export function SeriesStrip({ series, seq }: { series: NumSeries[]; seq: number }) {
  const x0 = Math.min(...series.map((s) => s.pts[0][0]));
  const x1 = Math.max(...series.map((s) => s.pts[s.pts.length - 1][0]));
  const sx = (q: number) => PAD + ((q - x0) / Math.max(1, x1 - x0)) * (W - 2 * PAD);
  return (
    <div className="sr" aria-label="Variable history" data-testid="series-strip">
      {series.map((s, idx) => {
        const lo = Math.min(...s.pts.map((p) => p[1])), hi = Math.max(...s.pts.map((p) => p[1]));
        const sy = (v: number) => H - PAD - ((v - lo) / Math.max(1e-12, hi - lo)) * (H - 2 * PAD - 6);
        const upto = s.pts.filter((p) => p[0] <= seq);
        const cur = upto[upto.length - 1];
        const d = upto.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join(" ");
        const area = upto.length > 1 ? `${d} L${sx(cur[0]).toFixed(1)} ${H - PAD} L${sx(upto[0][0]).toFixed(1)} ${H - PAD} Z` : "";
        return (
          <figure key={s.name} className="sr-card" data-series={s.name} style={{ ["--k" as string]: `var(--c${idx % 4})` }}>
            <figcaption><span className="sr-name">{s.name}</span><span className="sr-val">{cur ? fmtNum(cur[1]) : "–"}</span></figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${s.name} over the run`}>
              <line className="sr-base" x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} />
              {area && <path className="sr-area" d={area} />}
              {d && <path className="sr-line" d={d} />}
              {cur && <circle className="sr-dot" cx={sx(cur[0])} cy={sy(cur[1])} r={4} />}
            </svg>
            <div className="sr-range"><span>{fmtNum(lo)}</span><span>{fmtNum(hi)}</span></div>
          </figure>
        );
      })}
    </div>
  );
}

function fmtNum(v: number): string {
  if (Number.isInteger(v)) return String(v);
  const a = Math.abs(v);
  return a >= 1000 || a < 0.001 ? v.toExponential(3) : String(Number(v.toPrecision(7)));
}
