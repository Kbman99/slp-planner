import { DueDate } from './DueDate';
import { dueLabel, dueText } from '../lib/dueMarks';
import { CalendarDays, ChevronRight, ClipboardCheck, Flag, X } from 'lucide-react';
import { Fragment, useId, useLayoutEffect, useRef } from 'react';
import type { CalendarEvent } from '../lib/calendarEvents';
import { parseISO } from '../lib/dates';
import { useNav } from '../lib/nav';
import { fmtClock, fmtRange } from '../lib/schedule';
import type { ProjectedWeekEvent } from '../lib/sessionWeekProjection';
import { calendarTitle } from '../lib/tempoCalendar';
import './MonthTiles.css';

export interface MonthTileDay {
  iso: string;
  outside: boolean;
  closure?: string;
  sessions: readonly ProjectedWeekEvent[];
  items: readonly CalendarEvent[];
}

interface MonthTilesProps {
  days: readonly MonthTileDay[];
  date: string;
  today: string;
  select: (iso: string) => void;
  openWeek: (iso: string) => void;
  expanded: string | null;
  setExpanded: (iso: string | null) => void;
}

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const icons = { meeting: CalendarDays, appointment: ClipboardCheck, milestone: Flag };
const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

export function monthRecordLabel(record: CalendarEvent) {
  const [what, person] = record.summary.split(' – ');
  const label = record.kind === 'meeting' ? (record.tentative ? 'Tentative ARD' : 'ARD')
    : record.kind === 'appointment' ? 'Eval'
    : what.replace('Send parents the finished IEP', 'IEP copy').replace('Send ARD notice', 'ARD notice')
      .replace('Give parents the eval report', 'Report copy').replace(/ due$/i, '');
  return person ? `${label} · ${person}` : label;
}

function time(start?: number | null, length?: number | null) {
  if (start == null) return 'Time unset';
  return length ? fmtRange(start, length) : fmtClock(start);
}

function DayDetails({ day, today, close, openWeek, id }: {
  day: MonthTileDay; today: string; close: () => void; openWeek: () => void; id: string;
}) {
  const nav = useNav();
  const entries = [
    ...day.sessions.map(session => ({ start: session.startMin, session })),
    ...day.items.map(record => ({ start: record.startMinute, record })),
  ].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));

  return (
    <section id={id} className="mt-details" aria-labelledby={id + '-date'}>
      <div className="mt-details-head">
        <strong id={id + '-date'}>{dateLabel.format(parseISO(day.iso)!)}</strong>
        <button type="button" className="link-btn" onClick={openWeek}>Open week <ChevronRight size={15} aria-hidden /></button>
        <button type="button" className="icon-btn" aria-label="Collapse day" onClick={close}><X size={16} aria-hidden /></button>
      </div>
      {day.closure && <p>{day.closure}</p>}
      {!entries.length && !day.closure && <p>No events to show for this day.</p>}
      {!!entries.length && <ul className="mt-agenda">
        {entries.map(entry => {
          if ('session' in entry) {
            const s = entry.session;
            return <li key={s.id} className="mt-session">
              <strong>{time(s.startMin, s.durationMin)}</strong>
              <span>{s.participants.map(p => p.name).join(', ') || s.title || 'Session'}</span>
              <small>{s.statusLabel}</small>
            </li>;
          }
          const r = entry.record;
          const Icon = icons[r.kind];
          const when = r.kind === 'milestone' ? ((r.mark?.overdue ?? (r.date < today)) ? 'Overdue' : 'Due') : time(r.startMinute, r.durationMinutes);
          return <li key={r.uid}>
            <button type="button" data-return-id={r.uid} className={`mt-record mt-${r.kind}`}
              onClick={() => nav.go(r.page, r.params)}>
              <strong>{r.mark ? <DueDate mark={r.mark} /> : when}</strong>
              <span><Icon size={15} aria-hidden />{r.tentative && 'Tentative '}{calendarTitle(r)}</span>
              <ChevronRight size={15} aria-hidden />
            </button>
          </li>;
        })}
      </ul>}
    </section>
  );
}

export function MonthTiles({ days, date, today, select, openWeek, expanded, setExpanded }: MonthTilesProps) {
  const id = useId();
  const current = useRef<HTMLButtonElement>(null);
  const close = () => {
    current.current?.focus({ preventScroll: true });
    setExpanded(null);
  };

  // Opening a date near the bottom should reveal its agenda without hiding the date.
  useLayoutEffect(() => {
    const tile = current.current;
    if (!expanded || !tile) return;
    tile.focus({ preventScroll: true });
    const row = tile.parentElement!;
    const pane = row.closest('.main');
    row.scrollIntoView({ block: pane && row.offsetHeight > pane.clientHeight ? 'start' : 'nearest' });
  }, [expanded]);

  const weeks = [];
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7);
    weeks.push(
      <div className="mt-week" key={week[0].iso}>
        {week.map((day, index) => {
          const { iso, outside, closure, sessions, items } = day;
          const open = expanded === iso;
          const weekend = index >= 5;
          const count = sessions.length;
          const sessionLabel = count + (count === 1 ? ' session' : ' sessions');
          const records = items.length + (weekend ? count : 0);
          const room = weekend ? 0 : closure ? 1 : 2;
          const visible = items.length > room ? Math.max(0, room - 1) : items.length;
          const summary = [dateLabel.format(parseISO(iso)!), closure, count && sessionLabel, ...items.map(r => [r.mark && dueText(r.mark), monthRecordLabel(r)].filter(Boolean).join(' '))].filter(Boolean).join(', ');
          return (
            <Fragment key={iso}>
              <button type="button" className={`mt-day${outside ? ' mt-outside' : ''}${closure ? ' mt-closed' : ''}${weekend ? ' mt-weekend' : ''}`}
                data-month-day={iso} aria-label={summary} aria-pressed={date === iso} aria-current={iso === today ? 'date' : undefined}
                aria-expanded={open} aria-controls={open ? id : undefined} ref={open ? current : undefined}
                onClick={() => {
                  if (open) return close();
                  select(iso);
                  setExpanded(iso);
                }}>
                <span className="mt-line">
                  <b>{Number(iso.slice(-2))}</b>
                  {!weekend && count > 0 && <span className="mt-count">{sessionLabel}</span>}
                </span>
                {closure && !weekend && <span className="mt-closure" title={closure}>{closure}</span>}
                {items.slice(0, visible).map(r => {
                  const Icon = icons[r.kind];
                  return <span className={`mt-pill mt-${r.kind}`} key={r.uid} title={r.mark ? undefined : r.summary}>
                    {r.mark && dueLabel(r.mark) ? <DueDate mark={r.mark} compact /> : <Icon size={13} aria-hidden />}<span>{monthRecordLabel(r)}</span>
                  </span>;
                })}
                {records > visible && <span className="mt-overflow">
                  {weekend ? `${records} ${records === 1 ? 'item' : 'items'}` : `+${records - visible} more`}
                </span>}
              </button>
              {open && <DayDetails day={day} today={today} close={close} openWeek={() => openWeek(iso)} id={id} />}
            </Fragment>
          );
        })}
      </div>
    );
  }
  return (
    <div className="tempo-month" onKeyDown={e => {
      if (expanded && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }}>
      <div className="mt-week mt-head">
        {weekdays.map(name => <strong key={name}>{name}</strong>)}
      </div>
      {weeks}
    </div>
  );
}
