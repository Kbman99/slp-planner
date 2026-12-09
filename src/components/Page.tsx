import type { ReactNode } from 'react';

/** Standard page frame: colored title band, optional stat chips, then content. */
export function Page({
  title,
  icon,
  stats,
  actions,
  children,
}: {
  title: string;
  icon?: string;
  stats?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-head" data-area="header">
        <h1>
          {icon && <span className="page-icon">{icon}</span>}
          {title}
        </h1>
        {stats && <div className="stats">{stats}</div>}
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      <div className="page-body">{children}</div>
    </div>
  );
}

/** Small labelled number, as in the sheet's header tiles. */
export function Stat({
  label,
  value,
  icon,
  color = 'var(--purple)',
  onClick,
}: {
  label: string;
  value: ReactNode;
  icon?: string;
  color?: string;
  onClick?: () => void;
}) {
  return (
    <div className={`stat${onClick ? ' clickable' : ''}`} style={{ borderColor: color }} onClick={onClick}>
      {icon && <span className="stat-icon">{icon}</span>}
      <span className="stat-value" style={{ color }}>
        {value}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

export function Card({
  title,
  color,
  children,
  className,
}: {
  title?: ReactNode;
  color?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className ?? ''}`} data-area="card">
      {title && (
        <h2 className="card-title" style={color ? { background: color } : undefined}>
          {title}
        </h2>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}
