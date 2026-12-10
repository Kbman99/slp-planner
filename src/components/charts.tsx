import { fmtDate } from '../lib/dates';

// Minimal SVG charts (no dependencies). Colors are CSS colors: semantic tokens, palette colors only for real categories.

/**
 * Score-over-time line chart (0–100) with an optional dashed target line.
 * x values are ISO dates; points are placed proportionally between `from` and `to`.
 */
export function LineChart({
  points,
  from,
  to,
  target,
  color = 'var(--accent)',
  height = 170,
  width = 420,
}: {
  points: { date: string; value: number }[];
  from: string;
  to: string;
  target?: number | null;
  color?: string;
  height?: number;
  width?: number;
}) {
  const pad = { l: 34, r: 10, t: 10, b: 24 };
  const t0 = Date.parse(from);
  const t1 = Math.max(Date.parse(to), t0 + 1);
  const x = (d: string) => pad.l + ((Date.parse(d) - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - Math.max(0, Math.min(100, v)) / 100) * (height - pad.t - pad.b);
  // A short chart only has room to name the ends of the scale.
  const ticks = height < 90 ? [0, 100] : [0, 25, 50, 75, 100];
  const small = width < 200;
  const label = points.length
    ? `Scores from ${fmtDate(from)} to ${fmtDate(to)}: ${points.map((p) => `${Math.round(p.value)}%`).join(', ')}${target !== null && target !== undefined ? `. Target ${target}%` : ''}`
    : 'No scores yet';
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label={label}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />
          <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="chart-label">
            {v}
          </text>
        </g>
      ))}
      {target !== null && target !== undefined && (
        <line
          x1={pad.l}
          x2={width - pad.r}
          y1={y(target)}
          y2={y(target)}
          stroke="var(--success)"
          strokeDasharray="5 4"
          strokeWidth={2}
        />
      )}
      {points.length > 1 && <path d={path} fill="none" stroke={color} strokeWidth={small ? 2 : 2.5} />}
      {points.map((p, i) => (
        <circle key={i} cx={x(p.date)} cy={y(p.value)} r={small ? 2.25 : 3.5} fill={color}>
          <title>{`${fmtDate(p.date)}: ${Math.round(p.value)}%`}</title>
        </circle>
      ))}
      <text x={pad.l} y={height - 6} className="chart-label">
        {fmtDate(from)}
      </text>
      <text x={width - pad.r} y={height - 6} textAnchor="end" className="chart-label">
        {fmtDate(to)}
      </text>
    </svg>
  );
}

/**
 * A goal's scores as a small line climbing toward its dashed target, evenly spaced by session.
 * The floor sits just under the lowest score or target, so a real climb reads as one. Carries its own label.
 */
export function GoalSpark({ values, target, width = 168, height = 44 }: {
  values: number[];
  target: number | null;
  width?: number;
  height?: number;
}) {
  const pad = 5;
  const n = values.length;
  const lowest = Math.min(...values, target ?? 100);
  const floor = Math.max(0, Math.floor((lowest - 10) / 10) * 10);
  const x = (i: number) => (n > 1 ? pad + (i / (n - 1)) * (width - 2 * pad) : width / 2);
  const y = (v: number) => pad + (1 - (Math.max(floor, Math.min(100, v)) - floor) / (100 - floor)) * (height - 2 * pad);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const label = n
    ? `Scores: ${values.map((v) => `${Math.round(v)}%`).join(', ')}${target !== null ? `. Target ${target}%` : ''}`
    : 'No scores yet';
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="goal-spark" role="img" aria-label={label}>
      <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} className="goal-spark-base" />
      {target !== null && <line x1={pad} x2={width - pad} y1={y(target)} y2={y(target)} className="goal-spark-target" />}
      {n > 1 && <path d={path} className="goal-spark-line" />}
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={i === n - 1 ? 3.5 : 2} className={`goal-spark-dot${i === n - 1 ? ' is-last' : ''}`} />
      ))}
    </svg>
  );
}
