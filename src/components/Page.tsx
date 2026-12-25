import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Search, type LucideIcon } from 'lucide-react';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
/** This computer's shortcut modifier, as shown to the user and as `aria-keyshortcuts` spells it. */
export const MOD = IS_MAC ? 'Cmd' : 'Ctrl';
export const ARIA_MOD = IS_MAC ? 'Meta' : 'Control';

/** Shared student search box for agenda/progress views (Ctrl/Cmd+F, Escape to clear, optional Enter jump). */
export function StudentSearch({
  value,
  onChange,
  onClear,
  ariaLabel = 'Find a student',
  onEnter,
}: {
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  ariaLabel?: string;
  onEnter?: () => void;
}) {
  return (
    <label className="goal-search">
      <Search size={16} strokeWidth={2.4} aria-hidden />
      <input
        type="search"
        className="search"
        placeholder={`Find a student  (${MOD}+F)`}
        aria-label={ariaLabel}
        aria-keyshortcuts={`${ARIA_MOD}+F`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onClear();
          } else if (e.key === 'Enter' && value && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
    </label>
  );
}

/** Focus and select a page's search input on Ctrl+F / Cmd+F, unless a modal dialog is open. */
export function useFindShortcut(inputRef?: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog[open]')) return;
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

function showModal(dialog: HTMLDialogElement) {
  dialog.showModal();
  (dialog.querySelector<HTMLElement>('[data-initial-focus]') ?? dialog).focus();
}

/**
 * The shell of a centered modal: a native dialog, so it sits above whatever is already open, keeps focus inside and
 * makes the page behind it unreachable. Focus starts on `[data-initial-focus]`, or the dialog itself without one, and
 * goes back to where it was on close. Leave out `onDismiss` when the question has to be answered: Esc does nothing then.
 */
export function Modal({
  className,
  area,
  label,
  labelledBy,
  returnFocus,
  onDismiss,
  children,
}: {
  className?: string;
  area?: string;
  label?: string;
  labelledBy?: string;
  /** Where focus was when the dialog was asked for, if that can be lost before it opens. */
  returnFocus?: RefObject<Element | null>;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = box.current!;
    const opener = returnFocus?.current ?? document.activeElement;
    showModal(dialog);
    return () => {
      dialog.close();
      const at = document.activeElement;
      if (opener instanceof HTMLElement && opener.isConnected && (!at || at === document.body || dialog.contains(at))) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={box}
      tabIndex={-1}
      className={`dlg-overlay${className ? ` ${className}` : ''}`}
      data-area={area}
      aria-label={label}
      aria-labelledby={labelledBy}
      closedby={onDismiss ? undefined : 'none'}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (onDismiss) onDismiss();
        else e.currentTarget.focus();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        // Handled here, so page shortcuts never see it once the dialog is gone.
        e.preventDefault();
        e.stopPropagation();
        onDismiss?.();
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onDismiss?.();
      }}
      onClose={(e) => {
        // Chromium can close a dialog on a repeated Esc without asking first.
        if (e.target !== e.currentTarget || e.currentTarget.open) return;
        if (onDismiss) onDismiss();
        else showModal(e.currentTarget);
      }}
    >
      {children}
    </dialog>
  );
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
