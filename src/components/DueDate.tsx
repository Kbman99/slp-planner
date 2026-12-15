import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtDate, fmtMD } from '../lib/dates';
import { dueHeading, dueLabel, dueText, legalLabel, passedLabel, targetLabel, type DueMark } from '../lib/dueMarks';

export function DueDetails({ mark: m, closed = false, id }: { mark: DueMark; closed?: boolean; id: string }) {
  return <div id={id} role="tooltip" className="due-details">
    <b>{dueHeading(m)}</b>
    {m.target && <p><b>{targetLabel(m)} {fmtDate(m.target)}</b>{m.typed ? 'A date you entered, used instead of the target' : m.rule}</p>}
    {m.typed && m.ruleTarget && <p><b>Target {fmtDate(m.ruleTarget)}</b>{m.rule}</p>}
    {m.legal && <p><b>{legalLabel(m)} {fmtDate(m.legal)}</b>{m.legalRule}</p>}
    {!m.target && !m.legal && <p>{fmtDate(m.shown)} · {m.rule}</p>}
    {!closed && m.passed && <p>{m.kind === 'targetPassed' && !m.overdue ? `${passedLabel(m)}. Use the legal deadline now.` : `${passedLabel(m)} ${fmtDate(m.target)}`}</p>}
    {!closed && m.typed && m.legal && m.target > m.legal && <p>Lists use the earlier legal deadline.</p>}
    {!closed && m.overdue && <p className="tone-danger">{m.legal ? 'Legal deadline passed' : 'Overdue'}</p>}
  </div>;
}

let activeAnchor: HTMLElement | null = null;

type Props = { children?: React.ReactNode; mark: DueMark; both?: boolean; closed?: boolean; compact?: boolean; full?: boolean };

/** Use the row's own focus stop inside a button. Native popovers also work inside modal drawers. */
export function DueDate({ mark: m, both, closed, compact, full, children }: Props) {
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    const row = a.closest<HTMLElement>('button, a, [role="button"]');
    const focus = row || a;
    if (row) a.removeAttribute('tabindex');
    else a.tabIndex = 0;
    const show = () => {
      if (activeAnchor !== a) {
        activeAnchor?.dispatchEvent(new Event('due-dismiss'));
        activeAnchor = a;
      }
      setHost(a.closest('dialog, .app') || document.body);
    };
    const hide = () => setHost(null);
    const enter = () => {
      if (!row || row.querySelector('.due-mark') === a) show();
    };
    const leave = () => { if (!focus.matches(':focus-visible')) hide(); };
    const tap = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !panel.current && row) {
        e.preventDefault();
        row.addEventListener('click', intercept, { once: true, capture: true });
      }
      show();
    };
    const intercept = (e: Event) => {
      if (a.contains(e.target as Node)) { e.stopPropagation(); e.preventDefault(); }
    };
    a.addEventListener('due-dismiss', hide);
    a.addEventListener('mouseenter', show);
    a.addEventListener('mouseleave', leave);
    a.addEventListener('pointerdown', tap);
    focus.addEventListener('focus', enter);
    focus.addEventListener('blur', hide);
    return () => {
      if (activeAnchor === a) activeAnchor = null;
      a.removeEventListener('due-dismiss', hide);
      a.removeEventListener('mouseenter', show);
      a.removeEventListener('mouseleave', leave);
      a.removeEventListener('pointerdown', tap);
      row?.removeEventListener('click', intercept, true);
      focus.removeEventListener('focus', enter);
      focus.removeEventListener('blur', hide);
    };
  }, [m.shown]);

  useLayoutEffect(() => {
    const p = panel.current;
    const a = anchor.current;
    if (!host || !p || !a) return;
    const focus = a.closest('button, a, [role="button"]') || a;
    const prior = focus.getAttribute('aria-describedby');
    focus.setAttribute('aria-describedby', [prior, id].filter(Boolean).join(' '));
    const position = () => {
      const r = a.getBoundingClientRect();
      const row = focus.getBoundingClientRect();
      const bottom = Math.max(row.bottom, r.bottom);
      const top = Math.min(row.top, r.top);
      p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
      p.style.top = Math.max(8, bottom + p.offsetHeight + 15 <= innerHeight ? bottom + 7 : top - p.offsetHeight - 7) + 'px';
    };
    const hide = () => setHost(null);
    const outside = (e: PointerEvent) => { if (!a.contains(e.target as Node)) hide(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
    };
    p.showPopover();
    position();
    window.addEventListener('resize', position);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', position, true);
    return () => {
      if (prior) focus.setAttribute('aria-describedby', prior);
      else focus.removeAttribute('aria-describedby');
      window.removeEventListener('resize', position);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', position, true);
      if (p.isConnected) p.hidePopover();
    };
  }, [host, id, m.shown]);

  if (!m.shown) return null;
  const label = dueLabel(m);
  const other = m.kind === 'target' || m.kind === 'yourDate' ? m.legal : m.target;
  return <span ref={anchor} className={compact ? 'due-mark due-compact' : 'due-mark'} role="group" data-kind={m.kind} aria-label={dueText(m, fmtDate, closed) + (!closed && m.overdue ? ' · Overdue' : '')}>
    {children ?? <>{label && <em>{label}</em>}{(!compact || !label) && <time dateTime={m.shown}>{full || both || !compact ? fmtDate(m.shown) : fmtMD(m.shown)}</time>}
    {both && other && <small>{m.kind === 'target' || m.kind === 'yourDate' ? legalLabel(m) : targetLabel(m)} {fmtDate(other)}</small>}
    {!closed && (m.overdue ? <small className="tone-danger">Overdue</small> :
      m.passed && (!compact || m.kind === 'targetPassed') && <small>{passedLabel(m)}</small>)}
    {!closed && m.typed && m.legal && m.target > m.legal && !compact && <small>Your date is later</small>}
    </>}
    {host && createPortal(<div className="tempo-popup due-popup" popover="manual" ref={panel}>
      <DueDetails mark={m} closed={closed} id={id} />
    </div>, host)}
  </span>;
}
