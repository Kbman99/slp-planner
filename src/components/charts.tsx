// Minimal SVG charts (no dependencies). Colors are CSS colors, typically var(--purple) etc.

export function BarChart({
  data,
  height = 160,
}: {
  data: { label: string; value: number; color: string }[];
  height?: number;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = 56;
  const gap = 28;
  const width = data.length * (bw + gap) + gap;
  const plot = height - 36;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img">
      {data.map((d, i) => {
        const h = (d.value / max) * (plot - 16);
        const x = gap + i * (bw + gap);
        const y = plot - h;
        return (
          <g key={d.label}>
            <rect x={x} y={y} width={bw} height={Math.max(h, 1)} rx={6} fill={d.color} />
            <text x={x + bw / 2} y={y - 4} textAnchor="middle" className="chart-val">
              {d.value}
            </text>
            <text x={x + bw / 2} y={height - 14} textAnchor="middle" className="chart-label">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function Donut({
  data,
  size = 150,
  center,
}: {
  data: { label: string; value: number; color: string }[];
  size?: number;
  center?: string;
}) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const r = size / 2 - 14;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="donut">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={22} />
        {total > 0 &&
          data.map((d) => {
            const len = (d.value / total) * c;
            const el = (
              <circle
                key={d.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={d.color}
                strokeWidth={22}
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            );
            offset += len;
            return el;
          })}
        <text x="50%" y="50%" dominantBaseline="middle" textAnchor="middle" className="donut-center">
          {center ?? total}
        </text>
      </svg>
      <ul className="legend">
        {data.map((d) => (
          <li key={d.label}>
            <span className="swatch" style={{ background: d.color }} />
            {d.label}: <b>{d.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Score-over-time line chart (0–100) with an optional dashed target line.
 * x values are ISO dates; points are placed proportionally between `from` and `to`.
 */
export function LineChart({
  points,
  from,
  to,
  target,
  color = 'var(--pink)',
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
          <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} stroke="var(--border)" />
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
          stroke="var(--green)"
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
