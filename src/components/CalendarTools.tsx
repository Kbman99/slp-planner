import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Ellipsis, X } from 'lucide-react';
import { addDays, fmtMD, mondayOf, parseISO, toISO } from '../lib/dates';
import { useNav } from '../lib/nav';
import { CalendarExportDialog } from './CalendarExportDialog';

type DateProps = { date: string; select: (date: string) => void };

/** Native light dismissal, Escape and focus return, anchored inside the current viewport. */
export function CalendarPopup({ title, close, children }: {
  title: string; close: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const panel = ref.current!;
    const previous = panel.previousElementSibling!;
    const anchor = (previous.querySelector('button') || previous) as HTMLElement;
    const position = () => {
      const r = anchor.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 10)) + 'px';
      panel.style.top = Math.max(8, Math.min(r.bottom + 7, innerHeight - panel.offsetHeight - 10)) + 'px';
    };
    const hide = () => dismiss.current();
    const toggle = (e: ToggleEvent) => { if (e.newState === 'closed') hide(); };
    panel.showPopover();
    position();
    panel.addEventListener('toggle', toggle);
    window.addEventListener('resize', position);
    panel.querySelector<HTMLElement>('[data-first], input')?.focus({ preventScroll: true });
    return () => {
      panel.removeEventListener('toggle', toggle);
      window.removeEventListener('resize', position);
      panel.hidePopover();
      if (document.activeElement === document.body || panel.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    };
  }, []);
  return <div className="tempo-popup" role="dialog" aria-label={title} popover="auto" ref={ref}>
    <div className="tempo-popup-head"><strong>{title}</strong>
      <button type="button" className="icon-btn" aria-label="Close" onClick={close}><X size={16} /></button>
    </div>
    {children}
  </div>;
}

function DatePicker({ date, select, close }: DateProps & { close: () => void }) {
  const nav = useNav();
  const [picked, setPicked] = useState(date);
  const [month, setMonth] = useState(() => parseISO(date)!);
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = mondayOf(first);
  const shift = (delta: number) => setMonth(new Date(first.getFullYear(), first.getMonth() + delta, 1));
  const valid = parseISO(picked);
  return <CalendarPopup title="Jump to date" close={close}>
    <form onSubmit={e => { e.preventDefault(); if (valid) { select(picked); close(); } }}>
      <input type="date" required aria-label="Jump to date" value={picked} onChange={e => {
        setPicked(e.target.value);
        const next = parseISO(e.target.value);
        if (next) setMonth(next);
      }} />
      <div className="tempo-popup-head">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={16}/></button>
        <b aria-live="polite">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={16}/></button>
      </div>
      <div className="tempo-picker">
        {'MTWTFSS'.split('').map((day,i) => <small key={i}>{day}</small>)}
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(start, i);
          const iso = toISO(d);
          return <button type="button" key={i} aria-label={iso} aria-pressed={iso === picked}
            className={d.getMonth() === first.getMonth() ? '' : 'outside'}
            onClick={() => { setPicked(iso); setMonth(d); }}>{d.getDate()}</button>;
        })}
      </div>
      <div className="tempo-popup-head">
        <button className="link-btn" type="button" disabled={!valid}
          onClick={() => nav.go('sessionLogs', { date: picked })}>Sessions {valid && fmtMD(picked)}</button>
        <button className="btn btn-primary btn-small" disabled={!valid}>Go to date</button>
      </div>
    </form>
  </CalendarPopup>;
}

export function CalendarDate({ date, select, children, heading }: DateProps & { children: ReactNode; heading?: boolean }) {
  const [open, setOpen] = useState(false);
  const Title = heading ? 'h1' : 'span';
  return <>
    <Title aria-live="polite"><button type="button" className="tempo-date-button" title="Jump to date" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(!open)}><span className="tempo-date-text">{children}</span><ChevronDown size={15} /></button></Title>
    {open && <DatePicker date={date} select={select} close={() => setOpen(false)} />}
  </>;
}

export function CalendarActions({ date, select }: DateProps) {
  const [mode, setMode] = useState<'menu' | 'jump' | 'export' | null>(null);
  const close = () => setMode(null);
  return <>
    <button type="button" className="icon-btn" aria-label="More calendar actions" title="More calendar actions"
      aria-expanded={!!mode} aria-haspopup="dialog" onClick={() => setMode(mode ? null : 'menu')}><Ellipsis size={21} /></button>
    {mode === 'menu' && <CalendarPopup title="Calendar actions" close={close}>
      <button type="button" data-first onClick={() => setMode('jump')}><CalendarDays size={17} /> Jump to date</button>
      <button type="button" onClick={() => setMode('export')}><Download size={17} /> Export .ics</button>
      <small>Meetings and due dates · Initials by default</small>
    </CalendarPopup>}
    {mode === 'jump' && <DatePicker date={date} select={select} close={close} />}
    {mode === 'export' && <CalendarExportDialog onClose={close} />}
  </>;
}
