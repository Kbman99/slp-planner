import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Card, Page, Stat } from '../components/Page';
import { DateInput, NumberInput, Select, toOpts } from '../components/cells';
import { useNav } from '../lib/nav';
import { addDays, fmtDate, fmtDowMD, fmtMD, mondayOf, parseISO, toISO, today } from '../lib/dates';
import { useStore } from '../lib/store';
import { computeTracker, type TrackerRow, type WeekType } from '../lib/tracker';
import { SCHEDULE_SLOTS, SCHEDULE_START, SLOT_MIN } from '../lib/schedule';
import type { TrackerSettings } from '../lib/types';

type Row = TrackerRow & { id: string };

const WEEK_TYPES: WeekType[] = ['Direct', 'Indirect', 'No School'];

/** The school day fits the Availability grid: 7:00 to 16:00. */
const DAY_MIN = SCHEDULE_START;
const DAY_MAX = SCHEDULE_START + SCHEDULE_SLOTS * SLOT_MIN;

/** Minutes after midnight as "HH:MM" for a time input. */
const toClock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** "HH:MM" from a time input as minutes after midnight; null when cleared. */
function fromClock(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** A 15-minute time input that saves on blur or Enter, so typing an hour digit by digit isn't clamped midway. */
function TimeField({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (min: number) => void }) {
  const [draft, setDraft] = useState(toClock(value));
  useEffect(() => setDraft(toClock(value)), [value]);
  const commit = () => {
    const v = fromClock(draft);
    if (v === null || v === value) setDraft(toClock(value));
    else onCommit(v);
  };
  return (
    <label className="field">
      {label}
      <input
        type="time"
        step={900}
        min={toClock(min)}
        max={toClock(max)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

/** Holidays and staff days inside a school week, shown as removable chips. */
function DaysOff({ cfg, onChange }: { cfg: TrackerSettings; onChange: (p: Partial<TrackerSettings>) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const days = cfg.noSchoolDays;
  const inWeekOff = (iso: string) => cfg.noSchoolWeeks.includes(toISO(mondayOf(parseISO(iso)!)));
  const picked: string[] = [];
  const start = parseISO(from);
  const end = to && to > from ? parseISO(to)! : start;
  for (let d = start; d && end && d <= end && picked.length < 60; d = addDays(d, 1)) {
    const iso = toISO(d);
    if (d.getDay() % 6 !== 0 && !days.includes(iso) && !inWeekOff(iso)) picked.push(iso);
  }
  const addDaysOff = () => {
    onChange({ noSchoolDays: [...days, ...picked].sort() });
    setFrom('');
    setTo('');
  };
  return (
    <div className="days-off" role="group" aria-labelledby="days-off-h">
      <h3 id="days-off-h">Single days off</h3>
      {days.length > 0 && (
        <ul className="days-off-list">
          {days.map((d) => (
            <li key={d}>
              {fmtDowMD(d)}
              <button type="button" aria-label={`Remove ${fmtDowMD(d)}`} title="Remove" onClick={() => onChange({ noSchoolDays: days.filter((x) => x !== d) })}>
                <X size={14} strokeWidth={2.4} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="days-off-add">
        <label className="field">
          Day off
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          Through (optional)
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={!picked.length} onClick={addDaysOff}>
          Add {picked.length > 1 ? `${picked.length} days` : 'day'}
        </button>
      </div>
      <p className="field-hint">
        {from && !picked.length
          ? 'That is already off: a weekend, a No School week, or a day on the list.'
          : 'Holidays and staff days. Legal deadlines count school days, and planned sessions skip these.'}
      </p>
    </div>
  );
}

function buildColumns(openStudent: (studentId: string) => void): Column<Row>[] {
  return [
    {
      key: 'name',
      header: 'Student',
      kind: 'computed',
      sticky: true,
      width: 170,
      sortValue: (r) => r.name,
      searchText: (r) => r.name,
      render: (r) => (
        <button type="button" className="link-btn" onClick={() => openStudent(r.studentId)}>
          {r.name}
        </button>
      ),
    },
    { key: 'sessions', header: 'Sessions', kind: 'computed', width: 72, render: (r) => r.sessions ?? '' },
    { key: 'perPeriod', header: 'Per period', kind: 'computed', width: 82, render: (r) => r.perPeriod },
    { key: 'expected', header: 'Sessions expected', kind: 'computed', width: 78, render: (r) => r.expected },
    { key: 'done', header: 'Sessions done', kind: 'computed', width: 74, render: (r) => r.done },
    {
      key: 'pctDone',
      header: '% done',
      kind: 'computed',
      width: 64,
      render: (r) => (r.pctDone === null ? '' : `${Math.round(r.pctDone * 100)}%`),
      cellClass: (r) => (r.pctDone !== null && r.pctDone < 0.8 ? 'warn-60' : undefined),
    },
    { key: 'excused', header: 'Excused misses', kind: 'computed', width: 74, render: (r) => r.excused },
    { key: 'makeupsDone', header: 'Makeups done', kind: 'computed', width: 74, render: (r) => r.makeupsDone },
    {
      key: 'owed',
      header: 'Makeups still owed',
      kind: 'computed',
      width: 80,
      render: (r) => r.owed,
      cellClass: (r) => (r.owed > 0 ? 'warn-30' : undefined),
    },
  ];
}

export default function SessionTracker() {
  const { data, setSettings } = useStore();
  const { go, params } = useNav();
  const [filter, setFilter] = useState<'all' | 'owed' | 'behind'>('all');
  const currentWeekRef = useRef<HTMLTableRowElement>(null);
  const td = today();
  const t = computeTracker(data, td);
  const cfg = data.settings.tracker;
  const reviewingCalendar = params.setup === 'calendar';
  const start = parseISO(cfg.firstMonday);
  const end = parseISO(cfg.lastDay);
  const calendarValid = start?.getDay() === 1 && !!end && end >= start;
  const finishCalendar = () => {
    setSettings((s) => ({ ...s, gettingStarted: { calendarReviewed: true, hidden: false } }));
    go('dashboard');
  };
  const cm = toISO(mondayOf(td));
  const allRows: Row[] = t.rows.map((r) => ({ ...r, id: r.studentId }));
  const rows = allRows.filter((r) =>
    filter === 'owed' ? r.owed > 0 : filter === 'behind' ? r.pctDone !== null && r.pctDone < 0.8 : true,
  );
  const columns = useMemo(() => buildColumns((studentId) => go('caseload', { studentId })), [go]);
  const goSessions = () => go('sessionLogs');
  const totalOwed = t.rows.reduce((a, r) => a + r.owed, 0);
  const hasCurrentWeek = t.weeks.some((w) => w.monday === cm);

  const setCfg = (p: Partial<TrackerSettings>) => setSettings((s) => ({ ...s, tracker: { ...s.tracker, ...p } }));
  const setWeekType = (monday: string, type: string) =>
    setSettings((s) => {
      const tr = s.tracker;
      const indirect = tr.indirectWeeks.filter((m) => m !== monday);
      const noSchool = tr.noSchoolWeeks.filter((m) => m !== monday);
      if (type === 'Indirect') indirect.push(monday);
      if (type === 'No School') noSchool.push(monday);
      return { ...s, tracker: { ...tr, indirectWeeks: indirect.sort(), noSchoolWeeks: noSchool.sort() } };
    });

  const day = data.settings.schoolDay;
  /** Start or end of the school day, snapped to 15 minutes and kept inside the 7:00–16:00 grid, end after start. */
  const setDay = (edge: 'start' | 'end', min: number) =>
    setSettings((s) => {
      const cur = s.schoolDay;
      const v = Math.round(min / SLOT_MIN) * SLOT_MIN;
      const next =
        edge === 'start'
          ? { ...cur, start: Math.min(Math.max(v, DAY_MIN), cur.end - SLOT_MIN) }
          : { ...cur, end: Math.max(Math.min(v, DAY_MAX), cur.start + SLOT_MIN) };
      return next.start === cur.start && next.end === cur.end ? s : { ...s, schoolDay: next };
    });

  return (
    <Page
      title="Session Tracker"
      stats={
        <>
          <Stat label={`direct weeks so far, as of ${fmtMD(td)}`} value={t.directWeeksSoFar} />
          <Stat
            label="makeups owed"
            value={totalOwed}
            tone={totalOwed ? 'warning' : undefined}
            onClick={goSessions}
          />
          <Stat label="students tracked" value={t.rows.length} />
        </>
      }
      actions={
        <button type="button" className="btn" onClick={goSessions}>
          Who's left this week
        </button>
      }
    >
      <div className="cards tracker-cards">
        <Card title="School year" tourAnchor="school-calendar">
          <div className="row">
            <label className="field">
              First Monday
              <DateInput value={cfg.firstMonday} onCommit={(firstMonday) => setCfg({ firstMonday })} />
            </label>
            <label className="field">
              Last day
              <DateInput value={cfg.lastDay} onCommit={(lastDay) => setCfg({ lastDay })} />
            </label>
            <label className="field">
              Session days / week
              <NumberInput
                value={cfg.sessionDays}
                onCommit={(n) => n !== null && n >= 1 && setCfg({ sessionDays: Math.round(n) })}
              />
            </label>
          </div>
          <DaysOff cfg={cfg} onChange={setCfg} />
          <label className="field tracker-next">
            First day next year
            <DateInput value={cfg.nextFirstDay ?? ''} onCommit={(nextFirstDay) => setCfg({ nextFirstDay })} />
            <span className="field-hint">
              {cfg.nextFirstDay && cfg.nextFirstDay <= cfg.lastDay
                ? 'This is before the last day, so next year is estimated.'
                : 'Optional. Deadlines that carry over summer are estimated without it.'}
            </span>
          </label>
          <p className="muted tracker-note">
            <b>{t.weeks.length}</b> weeks · <b>{t.weeks.filter((w) => w.type === 'Direct').length}</b> direct ·{' '}
            <b>{t.weeks.filter((w) => w.type === 'Indirect').length}</b> indirect ·{' '}
            <b>{t.weeks.filter((w) => w.type === 'No School').length}</b> no school
          </p>
          {!calendarValid && (
            <p className="tone-warning tracker-warn">
              Choose a Monday for First Monday and a Last day on or after it so weekly counts stay accurate.
            </p>
          )}
          {reviewingCalendar && (
            <>
              {calendarValid && <p className="muted">Mark school breaks and indirect weeks in the Weeks list below.</p>}
              <button type="button" className="btn btn-primary" disabled={!calendarValid} onClick={finishCalendar}>
                Use these dates
              </button>
            </>
          )}
        </Card>
        <Card title="School day">
          <div className="row">
            <TimeField label="Starts" value={day.start} min={DAY_MIN} max={day.end - SLOT_MIN} onCommit={(v) => setDay('start', v)} />
            <TimeField label="Ends" value={day.end} min={day.start + SLOT_MIN} max={DAY_MAX} onCommit={(v) => setDay('end', v)} />
          </div>
          <p className="muted tracker-note">The Availability grid shows this span.</p>
        </Card>
      </div>

      <div className="tracker-layout">
        <DataTable
          rows={rows}
          columns={columns}
          onPatch={() => undefined}
          toolbar={
            <div className="seg" role="group" aria-label="Filter tracked students">
              <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                All ({allRows.length})
              </button>
              <button type="button" aria-pressed={filter === 'owed'} className={filter === 'owed' ? 'on' : ''} onClick={() => setFilter('owed')}>
                Makeups owed
              </button>
              <button type="button" aria-pressed={filter === 'behind'} className={filter === 'behind' ? 'on' : ''} onClick={() => setFilter('behind')}>
                Under 80%
              </button>
            </div>
          }
          emptyText={
            filter === 'all'
              ? 'No active students yet. Add students on the Caseload page and they show up here.'
              : 'No students match this filter.'
          }
        />
        <Card
          title="Weeks"
          className="tracker-weeks"
          actions={
            hasCurrentWeek && (
              <button
                type="button"
                className="btn btn-small btn-quiet"
                onClick={() => currentWeekRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
              >
                This week
              </button>
            )
          }
        >
          {t.weeks.length === 0 && <p className="muted">Set the first Monday and last day.</p>}
          <table className="grid">
            <thead>
              <tr>
                <th>Week of</th>
                <th className="tracker-type">Type</th>
              </tr>
            </thead>
            <tbody>
              {t.weeks.map((w) => {
                const isCurrent = w.monday === cm;
                return (
                  <tr key={w.monday} ref={isCurrent ? currentWeekRef : undefined} className={isCurrent ? 'current-week' : undefined}>
                    <td>
                      {fmtDate(w.monday)}
                      {isCurrent && <span className="tracker-now">This week</span>}
                    </td>
                    <td>
                      <Select
                        value={w.type}
                        options={toOpts(WEEK_TYPES)}
                        onCommit={(v) => setWeekType(w.monday, v || 'Direct')}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>
    </Page>
  );
}
