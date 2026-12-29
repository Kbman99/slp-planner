import { DueDate } from './DueDate';
import { dueText } from '../lib/dueMarks';
import { useMemo, useState } from 'react';
import { CalendarActions, CalendarDate, CalendarPopup } from './CalendarTools';
import { AudioLines, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { CalendarEvent } from '../lib/calendarEvents';
import { addDays, addDaysISO, fmtDowMD, mondayOf, parseISO, today, todayISO, toISO } from '../lib/dates';
import { useNav, useVisitState } from '../lib/nav';
import { DEFAULT_SCHOOL_DAY, fmtClock, weekdayOf } from '../lib/schedule';
import { projectSessionWeek } from '../lib/sessionWeekProjection';
import { useStore } from '../lib/store';
import { newPlannedSession } from '../lib/defaults';
import { track } from '../lib/telemetry';
import type { PlannedSession } from '../lib/types';
import { Select, type Opt } from './cells';
import { useLogSession } from './LogSession';
import { MonthTiles, monthRecordLabel, type MonthTileDay } from './MonthTiles';
import { PlanSessionDrawer } from './PlanSessionDrawer';
import { calendarTitle, plannerRecords, weekTotals, type CalendarLayer } from '../lib/tempoCalendar';

type CalendarMode = 'week' | 'month' | 'availability';

export function CalendarViews({ active, date, studentId, onView }: {
  active: CalendarMode;
  date: string;
  studentId?: string;
  onView?: (view: 'week' | 'month') => void;
}) {
  const nav = useNav();
  const context = { date, ...(studentId ? { studentId } : {}) };
  return (
    <div className="seg tempo-views" role="group" aria-label="Calendar view">
      {(['week', 'month', 'availability'] as const).map(view => (
        <button key={view} type="button" className={view === active ? 'on' : ''}
          aria-pressed={view === active} onClick={() => {
            if (view === active) return;
            if (view === 'availability') nav.go('availability', context);
            else if (onView) onView(view);
            else nav.go('calendar', { ...context, view });
          }}>{view[0].toUpperCase() + view.slice(1)}</button>
      ))}
    </div>
  );
}

function label(record: CalendarEvent) {
  if (record.kind === 'milestone') return (record.mark?.overdue ?? (record.date < todayISO())) ? 'Overdue' : 'Due';
  return record.startMinute == null ? 'Time unset' : fmtClock(record.startMinute);
}

function RecordLink({ record }: { record: CalendarEvent }) {
  const nav = useNav();
  return (
    <button type="button" className={record.kind === 'milestone' ? 'tempo-record is-due' : 'tempo-record'} title={record.mark ? undefined : record.summary} aria-label={(record.mark ? (record.mark.overdue ? 'Overdue · ' : '') + dueText(record.mark) : label(record)) + ' · ' + record.summary} data-return-id={record.uid}
      onClick={() => nav.go(record.page, record.params)}>
      <strong>{record.mark && record.mark.kind !== 'plain' ? <DueDate compact mark={record.mark} /> : label(record)}</strong> <span>{calendarTitle(record)}</span>
    </button>
  );
}

export function DeadlineSummary({ dates, today }: { dates: CalendarEvent[]; today: string }) {
  const [open, setOpen] = useState(false);
  const due = dates.filter(r => r.kind === 'milestone');
  if (!due.length) return null;
  const late = due.filter(r => r.mark?.overdue ?? (r.date < today)).length;
  const passed = due.filter(r => r.mark?.passed && !r.mark.overdue).length;
  return <div className="tempo-deadlines">
    <button className="link-btn tempo-warning" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      {due.length} deadline{due.length !== 1 && 's'}{passed > 0 && ` · ${passed} target${passed === 1 ? '' : 's'} passed`}{late > 0 && ` · ${late} overdue`}
    </button>
    {open && <CalendarPopup title="Deadlines this week" close={() => setOpen(false)}>
      {due.map(r => <div key={r.uid} className="tempo-deadline"><b>{fmtDowMD(r.date)}</b><RecordLink record={r} /></div>)}
    </CalendarPopup>}
  </div>;
}

export function DateLane({ dates, monday, integrated }: { dates: CalendarEvent[]; monday: string; integrated?: boolean }) {
  if (!dates.length) return null;
  const weekend = dates.filter(r => r.date > addDaysISO(monday, 4));
  return (
    <section className="tempo-lane" aria-label="Deadlines and appointments without a time">
      <span>Dates</span>
      {[0, 1, 2, 3, 4].map(i => {
        const day = addDaysISO(monday, i);
        const items = dates.filter(r => r.date === day);
        return (
          <div key={day} role="group" aria-label={fmtDowMD(day)}>
            {!integrated && items.length > 0 && <small>{fmtDowMD(day)}</small>}
            {items[0] && <RecordLink record={items[0]} />}
            {items.length > 1 && <details><summary>+{items.length - 1} more</summary>
              {items.slice(1).map(r => <RecordLink key={r.uid} record={r} />)}
            </details>}
          </div>
        );
      })}
      {!!weekend.length && <details className="tempo-weekend"><summary>Weekend ({weekend.length})</summary>
        {weekend.map(r => <div key={r.uid}>{fmtDowMD(r.date)}<RecordLink record={r} /></div>)}
      </details>}
    </section>
  );
}

export function CalendarSchedule({ date, plan, addEvent }: {
  date: string;
  plan: () => void;
  addEvent?: (kind: 'testing' | 'meeting') => void;
}) {
  const nav = useNav();
  const logSession = useLogSession();
  return (
    <label className="btn btn-primary tempo-schedule"><Plus size={17} /> Schedule
      <Select ariaLabel="Add appointment" value="" placeholder="Schedule" options={[
        { value: 'plan', label: 'Plan session' },
        { value: 'log', label: 'Log session' },
        ...(addEvent ? [
          { value: 'testing', label: 'Testing block' },
          { value: 'otherMeeting', label: 'Other meeting / event' },
        ] : []),
        { value: 'iep', label: 'ARD / IEP meeting' },
        { value: 'caseloadEvals', label: 'Reevaluation' },
        { value: 'initialEvals', label: 'Initial evaluation' },
        { value: 'daysOff', label: 'School calendar & days off' },
      ]} onCommit={v => {
        if (v === 'plan') plan();
        if (v === 'log') logSession({ studentIds: [], date });
        if (v === 'testing') addEvent?.('testing');
        if (v === 'otherMeeting') addEvent?.('meeting');
        if (v === 'daysOff') nav.go('tracker', {}, 'link');
        if (v === 'iep' || v === 'caseloadEvals' || v === 'initialEvals') nav.go(v, { createOn: date });
      }} />
    </label>
  );
}

interface MonthProps {
  date: string;
  who: string;
  setWho: (id: string) => void;
  options: Opt[];
  select: (date: string) => void;
  openWeek: (date: string) => void;
}

export function CalendarMonth({ date, who, setWho, options, select, openWeek }: MonthProps) {
  const { data, add } = useStore();
  const [expanded, setExpanded] = useVisitState<string | null>('calendar.month.expanded', null);
  const [layer, setLayer] = useVisitState<CalendarLayer>('calendar.month.layer', 'all');
  const [plan, setPlan] = useState<PlannedSession | null>(null);
  const active = parseISO(date) || today();
  const year = active.getFullYear(), month = active.getMonth();
  const td = todayISO();
  const records = useMemo(() => plannerRecords(data, today(), who), [data, who, td]);
  // Project a full Monday–Sunday grid. The trailing dates stay interactive but
  // only the month in the heading contributes to the totals.
  const days = useMemo(() => {
    const byDate = new Map<string, CalendarEvent[]>();
    for (const record of records) {
      if (layer === 'therapy' || (layer !== 'all' && (layer === 'due') !== (record.kind === 'milestone'))) continue;
      const items = byDate.get(record.date) ?? [];
      items.push(record);
      byDate.set(record.date, items);
    }
    const result: MonthTileDay[] = [];
    const last = new Date(year, month + 1, 0);
    for (let d = mondayOf(new Date(year, month, 1)); d <= last; d = addDays(d, 7)) {
      const monday = toISO(d);
      const p = projectSessionWeek({ data, monday, todayIso: td, who });
      const sessions = layer === 'all' || layer === 'therapy' ? [...p.events, ...p.weekendEvents] : [];
      for (let index = 0; index < 7; index++) {
        const iso = addDaysISO(monday, index);
        result.push({
          iso, outside: addDays(d, index).getMonth() !== month,
          closure: p.days[index]?.closure?.label, items: byDate.get(iso) ?? [],
          sessions: sessions.filter(e => e.date === iso).sort((a,b) => (a.startMin ?? 1440) - (b.startMin ?? 1440)),
        });
      }
    }
    return result;
  }, [data, month, year, records, who, td, layer]);
  const inMonth = days.filter(d => !d.outside);
  const totals = weekTotals(inMonth.flatMap(d => d.sessions), inMonth.flatMap(d => d.items));
  const selected = days.find(d => d.iso === date);
  const jump = (iso: string) => { setExpanded(null); select(iso); };
  const shift = (delta: number) => jump(toISO(new Date(year, month + delta, 1)));
  const newPlan = () => {
    const weekday = weekdayOf(date);
    const studentIds = data.students.some(s => s.id === who && !s.dismissed && s.enrolled !== false) ? [who] : [];
    setPlan({ ...newPlannedSession(), date, studentIds, weekdays: weekday ? [weekday] : [],
      everyWeeks: weekday ? 1 : 0, start: Math.max(540, (data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY).start) });
  };
  const showDay = expanded === date;
  return (
    <div className="page tempo-month-page">
      <header className="sw-toolbar tempo-toolbar">
        <div className="tempo-controls tempo-range">
          <CalendarDate heading date={date} select={jump}>{active.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</CalendarDate>
          <button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={18} /></button>
          <button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={18} /></button>
        </div>
        <CalendarViews active="month" date={date} studentId={who} onView={() => openWeek(date)} />
        <div className="tempo-controls tempo-actions">
          <button className="btn" onClick={() => jump(td)}>Today</button>
          <CalendarSchedule date={date} plan={newPlan} />
          <CalendarActions date={date} select={jump} />
        </div>
      </header>
      <div className="tempo-summary">
        <div className="tempo-counts" aria-live="polite">
          {(layer === 'all' || layer === 'therapy') && <span><AudioLines size={17} /><b>{totals.therapy}</b> session{totals.therapy !== 1 && 's'}</span>}
          {!!totals.meetings && <span><b>{totals.meetings}</b> ARD{totals.meetings !== 1 && 's'}</span>}
          {!!totals.assessments && <span><b>{totals.assessments}</b> assessment{totals.assessments !== 1 && 's'}</span>}
          {!!totals.deadlines && <span><b>{totals.deadlines}</b> deadline{totals.deadlines !== 1 && 's'}</span>}
          {layer === 'appointments' && !totals.meetings && !totals.assessments && <span>No appointments this month</span>}
          {layer === 'due' && !totals.deadlines && <span>No deadlines this month</span>}
        </div>
        <div className="tempo-controls">
          <Select className="filter" ariaLabel="Calendar layers" placeholder="All layers" value={layer === 'all' ? '' : layer}
            options={[{ value: 'therapy', label: 'Therapy only' }, { value: 'appointments', label: 'Meetings & evals' },
              { value: 'due', label: 'Deadlines' }]} onCommit={v => setLayer((v || 'all') as CalendarLayer)} />
          <Select className="filter" ariaLabel="Filter month by student" value={who} options={options}
            onCommit={setWho} placeholder="All students" />
        </div>
      </div>
      <section className="tempo-month-frame" aria-label="Calendar month">
        <MonthTiles days={days} date={date} today={td} select={select} openWeek={openWeek}
          expanded={showDay ? date : null} setExpanded={setExpanded} />
        {!showDay && selected && <div className="tempo-day-footer">
          <button className="link-btn" onClick={() => setExpanded(date)}>{fmtDowMD(date)}</button>
          <span>{selected.closure || (selected.sessions.length
            ? `${selected.sessions.length} session${selected.sessions.length === 1 ? '' : 's'}`
            : selected.items.length ? '' : 'Nothing scheduled')}</span>
          {selected.items.slice(0, 2).map(r => <button key={r.uid} className={`mt-pill mt-${r.kind}`}
            onClick={() => setExpanded(date)}>{r.mark && <DueDate compact mark={r.mark} />}<span>{!r.mark && label(r) + ' · '}{monthRecordLabel(r)}</span></button>)}
          {selected.items.length > 2 && <button className="link-btn" onClick={() => setExpanded(date)}>+{selected.items.length - 2} more</button>}
          <button className="link-btn" onClick={() => openWeek(date)}>Open week <ChevronRight size={15} /></button>
        </div>}
      </section>
      {plan && <PlanSessionDrawer data={data} initial={plan} isNew onCancel={() => setPlan(null)}
        onSave={p => {
          add('plannedSessions', p);
          track('feature', 'plan_session', 'add');
          setPlan(null);
          select(p.date);
          setExpanded(p.date);
        }} />}
    </div>
  );
}
