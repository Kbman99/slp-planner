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
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img">
      {[0, 25, 50, 75, 100].map((v) => (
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
      {points.length > 1 && <path d={path} fill="none" stroke={color} strokeWidth={2.5} />}
      {points.map((p, i) => (
        <circle key={i} cx={x(p.date)} cy={y(p.value)} r={3.5} fill={color}>
          <title>{`${p.date}: ${Math.round(p.value)}%`}</title>
        </circle>
      ))}
      <text x={pad.l} y={height - 6} className="chart-label">
        {from}
      </text>
      <text x={width - pad.r} y={height - 6} textAnchor="end" className="chart-label">
        {to}
      </text>
    </svg>
  );
}
