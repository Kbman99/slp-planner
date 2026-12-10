import { useEffect, type ReactNode, type RefObject } from 'react';
import type { LucideIcon } from 'lucide-react';

/** Focus and select a page's search input on Ctrl+F / Cmd+F, unless a modal dialog or Log Session panel is open. */
export function useFindShortcut(inputRef?: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog[open], .ls-panel[role="dialog"]')) return;
      const box = inputRef ? inputRef.current : document.querySelector<HTMLInputElement>('.page input.search');
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inputRef]);
}

/** Standard page frame: optional art (Pip), title with an optional subtitle and summary line, actions on the right, then content. */
export function Page({
  title,
  subtitle,
  stats,
  actions,
  art,
  glow,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  stats?: ReactNode;
  actions?: ReactNode;
  art?: ReactNode;
  /** Brightens the welcome band (the week is complete). */
  glow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="page">
      <header className={`page-head${art ? ' has-art' : ''}${glow ? ' is-glowing' : ''}`} data-area="header">
        {art && <div className="page-art">{art}</div>}
        <div className="page-titles">
          <h1>{title}</h1>
          {subtitle && <p className="page-sub">{subtitle}</p>}
          {stats && <div className="stats">{stats}</div>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      <div className="page-body">{children}</div>
    </div>
  );
}

/** The soft tinted icon in front of a section heading. Violet by default; a status tone only when the section is that status. */
export function IconChip({ icon: Icon, tone, small }: { icon: LucideIcon; tone?: 'success' | 'warning'; small?: boolean }) {
  return (
    <span className={`icon-chip${tone ? ` is-${tone}` : ''}${small ? ' small' : ''}`} aria-hidden>
      <Icon size={small ? 14 : 16} strokeWidth={2.4} />
    </span>
  );
}

export type Tone = 'accent' | 'success' | 'warning' | 'danger';

/** One figure in a page's summary line: a bold number and its label. Tone only when the number needs attention. */
export function Stat({
  label,
  value,
  tone,
  onClick,
}: {
  label: string;
  value: ReactNode;
  tone?: Tone;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className={`stat-value${tone ? ` tone-${tone}` : ''}`}>{value}</span>
      <span className="stat-label">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="stat clickable" onClick={onClick}>
      {body}
    </button>
  ) : (
    <span className="stat">{body}</span>
  );
}

/** A titled section. Plain heading, hairline frame; actions sit at the right of the heading. */
export function Card({
  title,
  actions,
  children,
  className,
  tourAnchor,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  tourAnchor?: string;
}) {
  return (
    <section className={`card ${className ?? ''}`} data-area="card" data-tour-anchor={tourAnchor}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2 className="card-title">{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}
