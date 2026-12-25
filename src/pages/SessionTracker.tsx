import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { X } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { Card, Page, Stat } from '../components/Page';
import { DateInput, NumberInput, Select, toOpts } from '../components/cells';
import { useNav } from '../lib/nav';
import { addDays, fmtDate, fmtDowMD, fmtMD, mondayOf, parseISO, toISO, today, WEEKDAY_NAMES } from '../lib/dates';
import { useStore } from '../lib/store';
import { computeTracker, type TrackerRow, type TrackerWeek, type WeekType } from '../lib/tracker';
import { firstSchoolDay, weeklyDaysOff } from '../lib/schoolDays';
import { fromTimeInput, GRID_MIN, SCHEDULE_SLOTS, SCHEDULE_START, SLOT_MIN, toTimeInput } from '../lib/schedule';
import { WEEKDAYS, type TrackerSettings } from '../lib/types';

export type TrackerFilter = 'all' | 'owed' | 'behind';
type Row = TrackerRow & { id: string };

export interface TrackerViewRows {
  all: Row[];
  owed: Row[];
  behind: Row[];
  totalOwed: number;
}

export interface WeekSummary {
  total: number;
  direct: number;
  indirect: number;
  noSchool: number;
  hasCurrentWeek: boolean;
}

const WEEK_TYPES: WeekType[] = ['Direct', 'Indirect', 'No School'];
const WEEK_TYPE_OPTIONS = toOpts(WEEK_TYPES);
const NOOP_PATCH = () => undefined;

/** The school day fits the Availability grid: 7:00 to 16:00. */
const DAY_MIN = SCHEDULE_START;
const DAY_MAX = SCHEDULE_START + SCHEDULE_SLOTS * GRID_MIN;

/** Build all/owed/behind table views and total makeups owed in a single pass, preserving row order. */
export function deriveTrackerRows(rows: readonly TrackerRow[]): TrackerViewRows {
  const all: Row[] = new Array(rows.length);
  const owed: Row[] = [];
  const behind: Row[] = [];
  let totalOwed = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const row: Row = { ...r, id: r.studentId };
    all[i] = row;
    totalOwed += row.owed;
    if (row.owed > 0) owed.push(row);
    if (row.pctDone !== null && row.pctDone < 0.8) behind.push(row);
  }
  return { all, owed, behind, totalOwed };
}

/** Count week types and whether the current week appears in a single pass. */
export function summarizeWeeks(weeks: readonly TrackerWeek[], currentMonday: string): WeekSummary {
  let direct = 0;
  let indirect = 0;
  let noSchool = 0;
  let hasCurrentWeek = false;
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (w.type === 'Direct') direct++;
    else if (w.type === 'Indirect') indirect++;
    else if (w.type === 'No School') noSchool++;
    if (w.monday === currentMonday) hasCurrentWeek = true;
  }
  return { total: weeks.length, direct, indirect, noSchool, hasCurrentWeek };
}

/** Expand a single date or inclusive range into new weekday single-days-off not already covered by a No School week. */
export function pickDaysOff(
  from: string,
  to: string,
  noSchoolDays: readonly string[],
  noSchoolWeeks: readonly string[],
): string[] {
  const start = parseISO(from);
  if (!start) return [];
  const end = to && to > from ? parseISO(to) : start;
  if (!end) return [];
  const existingDays = new Set(noSchoolDays);
  const offWeeks = new Set(noSchoolWeeks);
  const picked: string[] = [];
  for (let d = start; d <= end && picked.length < 60; d = addDays(d, 1)) {
    if (d.getDay() % 6 === 0) continue;
    const iso = toISO(d);
    if (!existingDays.has(iso) && !offWeeks.has(toISO(mondayOf(d)))) picked.push(iso);
  }
  return picked;
}

/** Commit a time field draft and always return the stored time string so clamped/no-op edits don't linger. */
export function commitTimeDraft(draft: string, value: number, onCommit: (min: number) => void): string {
  const v = fromTimeInput(draft);
  if (v !== null && v !== value) onCommit(v);
  return toTimeInput(value);
}

/** A 15-minute time input that saves on blur or Enter, so typing an hour digit by digit isn't clamped midway. */
function TimeField({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (min: number) => void }) {
  const [draft, setDraft] = useState(toTimeInput(value));
  useEffect(() => setDraft(toTimeInput(value)), [value]);
  const commit = () => setDraft(commitTimeDraft(draft, value, onCommit));
  return (
    <label className="field">
      {label}
      <input
        type="time"
        step={900}
        min={toTimeInput(min)}
        max={toTimeInput(max)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

/** Holidays and staff days inside a school week, shown as removable chips. */
const DaysOff = memo(function DaysOff({
  noSchoolDays,
  noSchoolWeeks,
  onChange,
}: {
  noSchoolDays: string[];
  noSchoolWeeks: string[];
  onChange: (p: Partial<TrackerSettings>) => void;
}) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const picked = useMemo(
    () => pickDaysOff(from, to, noSchoolDays, noSchoolWeeks),
    [from, to, noSchoolDays, noSchoolWeeks],
  );
  const addDaysOff = () => {
    onChange({ noSchoolDays: [...noSchoolDays, ...picked].sort() });
    setFrom('');
    setTo('');
  };
  return (
    <div className="days-off" role="group" aria-labelledby="days-off-h">
      <h3 id="days-off-h">Single days off</h3>
      {noSchoolDays.length > 0 && (
        <ul className="days-off-list">
          {noSchoolDays.map((d) => {
            const label = fmtDowMD(d);
            return (
              <li key={d}>
                {label}
                <button type="button" aria-label={`Remove ${label}`} title="Remove" onClick={() => onChange({ noSchoolDays: noSchoolDays.filter((x) => x !== d) })}>
                  <X size={14} strokeWidth={2.4} aria-hidden />
                </button>
              </li>
            );
          })}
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
          : 'Holidays and staff days. Legal deadlines count school days. Planned sessions skip these and count as excused (no school), so no makeup is owed.'}
      </p>
    </div>
  );
});

/** Weekdays the school never meets. At least one weekday stays open so deadline counts can finish. */
const WeeklyDaysOff = memo(function WeeklyDaysOff({ cfg, onChange }: { cfg: TrackerSettings; onChange: (p: Partial<TrackerSettings>) => void }) {
  const off = weeklyDaysOff(cfg);
  return (
    <fieldset className="days-off weekly-off">
      <legend>No school every week on</legend>
      <div className="weekly-off-days">
        {WEEKDAYS.map((d) => (
          <label key={d}>
            <input
              type="checkbox"
              checked={off.includes(d)}
              disabled={!off.includes(d) && off.length === WEEKDAYS.length - 1}
              onChange={(e) => onChange({ weeklyDaysOff: WEEKDAYS.filter((x) => (x === d ? e.target.checked : off.includes(x))) })}
            />
            {WEEKDAY_NAMES[d]}
          </label>
        ))}
      </div>
      <p className="field-hint">
        For four-day weeks. If classes meet on some of these days, leave the day unchecked and add each day off below, or legal deadlines will show too late.
      </p>
    </fieldset>
  );
});

const SchoolYearCard = memo(function SchoolYearCard({
  cfg,
  weekSummary,
  reviewingCalendar,
  onSetCfg,
  onFinishCalendar,
}: {
  cfg: TrackerSettings;
  weekSummary: WeekSummary;
  reviewingCalendar: boolean;
  onSetCfg: (p: Partial<TrackerSettings>) => void;
  onFinishCalendar: () => void;
}) {
  const start = parseISO(cfg.firstMonday);
  const end = parseISO(cfg.lastDay);
  const firstDay = firstSchoolDay(cfg);
  const calendarValid = start?.getDay() === 1 && !!end && end >= start;
  return (
    <Card title="School year" tourAnchor="school-calendar">
      <div className="row">
        <label className="field">
          First Monday
          <DateInput value={cfg.firstMonday} onCommit={(firstMonday) => onSetCfg({ firstMonday })} />
        </label>
        <label className="field">
          Last day
          <DateInput value={cfg.lastDay} onCommit={(lastDay) => onSetCfg({ lastDay })} />
        </label>
        <label className="field">
          Session days / week
          <NumberInput
            value={cfg.sessionDays}
            onCommit={(n) => n !== null && n >= 1 && onSetCfg({ sessionDays: Math.round(n) })}
          />
        </label>
      </div>
      <label className="field tracker-next">
        First day of school
        <DateInput value={cfg.firstDay ?? ''} onCommit={(firstDay) => onSetCfg({ firstDay })} />
        <span className={`field-hint${cfg.firstDay && !firstDay.entered ? ' tone-warning' : ''}`}>
          {cfg.firstDay && !firstDay.entered
            ? "This doesn't match the school year above, so legal deadlines count from First Monday."
            : firstDay.entered
              ? 'Legal deadlines count school days from here. Weekly session counts still start on First Monday.'
              : 'The first day students have class. Until you enter it, legal deadlines count from First Monday and can show too late.'}
        </span>
      </label>
      <WeeklyDaysOff cfg={cfg} onChange={onSetCfg} />
      <DaysOff noSchoolDays={cfg.noSchoolDays} noSchoolWeeks={cfg.noSchoolWeeks} onChange={onSetCfg} />
      <label className="field tracker-next">
        First day next year
        <DateInput value={cfg.nextFirstDay ?? ''} onCommit={(nextFirstDay) => onSetCfg({ nextFirstDay })} />
        <span className="field-hint">
          {cfg.nextFirstDay && cfg.nextFirstDay <= cfg.lastDay
            ? 'This is before the last day, so next year is estimated.'
            : 'Optional. Deadlines that carry over summer are estimated without it.'}
        </span>
      </label>
      <p className="muted tracker-note">
        <b>{weekSummary.total}</b> weeks · <b>{weekSummary.direct}</b> direct ·{' '}
        <b>{weekSummary.indirect}</b> indirect ·{' '}
        <b>{weekSummary.noSchool}</b> no school
      </p>
      {!calendarValid && (
        <p className="tone-warning tracker-warn">
          Choose a Monday for First Monday and a Last day on or after it so weekly counts stay accurate.
        </p>
      )}
      {reviewingCalendar && (
        <>
          {calendarValid && <p className="muted">Mark school breaks and indirect weeks in the Weeks list below.</p>}
          <button type="button" className="btn btn-primary" disabled={!calendarValid} onClick={onFinishCalendar}>
            Use these dates
          </button>
        </>
      )}
    </Card>
  );
});

const SchoolDayCard = memo(function SchoolDayCard({
  start,
  end,
  onSetDay,
}: {
  start: number;
  end: number;
  onSetDay: (edge: 'start' | 'end', min: number) => void;
}) {
  return (
    <Card title="School day">
      <div className="row">
        <TimeField label="Starts" value={start} min={DAY_MIN} max={end - SLOT_MIN} onCommit={(v) => onSetDay('start', v)} />
        <TimeField label="Ends" value={end} min={start + SLOT_MIN} max={DAY_MAX} onCommit={(v) => onSetDay('end', v)} />
      </div>
      <p className="muted tracker-note">The Availability grid shows this span.</p>
    </Card>
  );
});

const WeekRow = memo(function WeekRow({
  monday,
  type,
  isCurrent,
  currentWeekRef,
  onSetWeekType,
}: {
  monday: string;
  type: WeekType;
  isCurrent: boolean;
  currentWeekRef?: RefObject<HTMLTableRowElement | null>;
  onSetWeekType: (monday: string, type: string) => void;
}) {
  const handleCommit = useCallback((v: string) => onSetWeekType(monday, v || 'Direct'), [monday, onSetWeekType]);
  return (
    <tr ref={currentWeekRef} className={isCurrent ? 'current-week' : undefined}>
      <td>
        {fmtDate(monday)}
        {isCurrent && <span className="tracker-now">This week</span>}
      </td>
      <td>
        <Select
          value={type}
          options={WEEK_TYPE_OPTIONS}
          onCommit={handleCommit}
        />
      </td>
    </tr>
  );
});

const WeeksCard = memo(function WeeksCard({
  weeks,
  cm,
  hasCurrentWeek,
  onSetWeekType,
}: {
  weeks: TrackerWeek[];
  cm: string;
  hasCurrentWeek: boolean;
  onSetWeekType: (monday: string, type: string) => void;
}) {
  const currentWeekRef = useRef<HTMLTableRowElement>(null);
  return (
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
      {weeks.length === 0 && <p className="muted">Set the first Monday and last day.</p>}
      <table className="grid">
        <thead>
          <tr>
            <th>Week of</th>
            <th className="tracker-type">Type</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => {
            const isCurrent = w.monday === cm;
            return (
              <WeekRow
                key={w.monday}
                monday={w.monday}
                type={w.type}
                isCurrent={isCurrent}
                currentWeekRef={isCurrent ? currentWeekRef : undefined}
                onSetWeekType={onSetWeekType}
              />
            );
          })}
        </tbody>
      </table>
    </Card>
  );
});

const TrackerTable = memo(function TrackerTable({
  rows,
  columns,
  filter,
  allCount,
  onFilterChange,
}: {
  rows: Row[];
  columns: Column<Row>[];
  filter: TrackerFilter;
  allCount: number;
  onFilterChange: (next: TrackerFilter) => void;
}) {
  const toolbar = useMemo(
    () => (
      <div className="seg" role="group" aria-label="Filter tracked students">
        <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => onFilterChange('all')}>
          All ({allCount})
        </button>
        <button type="button" aria-pressed={filter === 'owed'} className={filter === 'owed' ? 'on' : ''} onClick={() => onFilterChange('owed')}>
          Makeups owed
        </button>
        <button type="button" aria-pressed={filter === 'behind'} className={filter === 'behind' ? 'on' : ''} onClick={() => onFilterChange('behind')}>
          Under 80%
        </button>
      </div>
    ),
    [filter, allCount, onFilterChange],
  );
  return (
    <DataTable
      rows={rows}
      columns={columns}
      onPatch={NOOP_PATCH}
      toolbar={toolbar}
      emptyText={
        filter === 'all'
          ? 'No active students yet. Add students on the Caseload page and they show up here.'
          : 'No students match this filter.'
      }
    />
  );
});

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
  const [filter, setFilter] = useState<TrackerFilter>('all');
  const td = today();
  const todayKey = toISO(td);
  const cm = useMemo(() => toISO(mondayOf(td)), [todayKey]);
  const todayLabel = useMemo(() => fmtMD(td), [todayKey]);
  const cfg = data.settings.tracker;
  const t = useMemo(() => computeTracker(data, td), [data, todayKey]);
  const reviewingCalendar = params.setup === 'calendar';
  const finishCalendar = useCallback(() => {
    setSettings((s) => ({ ...s, gettingStarted: { calendarReviewed: true, hidden: false } }));
    go('dashboard');
  }, [setSettings, go]);
  const viewRows = useMemo(() => deriveTrackerRows(t.rows), [t.rows]);
  const rows = filter === 'owed' ? viewRows.owed : filter === 'behind' ? viewRows.behind : viewRows.all;
  const columns = useMemo(() => buildColumns((studentId) => go('caseload', { studentId })), [go]);
  const goSessions = useCallback(() => go('sessionLogs'), [go]);
  const weekSummary = useMemo(() => summarizeWeeks(t.weeks, cm), [t.weeks, cm]);

  const setCfg = useCallback(
    (p: Partial<TrackerSettings>) => setSettings((s) => ({ ...s, tracker: { ...s.tracker, ...p } })),
    [setSettings],
  );
  const setWeekType = useCallback(
    (monday: string, type: string) =>
      setSettings((s) => {
        const tr = s.tracker;
        const wasIndirect = tr.indirectWeeks.includes(monday);
        const wasNoSchool = tr.noSchoolWeeks.includes(monday);
        const wantIndirect = type === 'Indirect';
        const wantNoSchool = type === 'No School';
        if (wasIndirect === wantIndirect && wasNoSchool === wantNoSchool) return s;
        const indirectWeeks =
          wasIndirect === wantIndirect
            ? tr.indirectWeeks
            : wantIndirect
              ? [...tr.indirectWeeks, monday].sort()
              : tr.indirectWeeks.filter((m) => m !== monday);
        const noSchoolWeeks =
          wasNoSchool === wantNoSchool
            ? tr.noSchoolWeeks
            : wantNoSchool
              ? [...tr.noSchoolWeeks, monday].sort()
              : tr.noSchoolWeeks.filter((m) => m !== monday);
        return { ...s, tracker: { ...tr, indirectWeeks, noSchoolWeeks } };
      }),
    [setSettings],
  );

  const day = data.settings.schoolDay;
  /** Start or end of the school day, snapped to 15 minutes and kept inside the 7:00–16:00 grid, end after start. */
  const setDay = useCallback(
    (edge: 'start' | 'end', min: number) =>
      setSettings((s) => {
        const cur = s.schoolDay;
        const v = Math.round(min / SLOT_MIN) * SLOT_MIN;
        const next =
          edge === 'start'
            ? { ...cur, start: Math.min(Math.max(v, DAY_MIN), cur.end - SLOT_MIN) }
            : { ...cur, end: Math.max(Math.min(v, DAY_MAX), cur.start + SLOT_MIN) };
        return next.start === cur.start && next.end === cur.end ? s : { ...s, schoolDay: next };
      }),
    [setSettings],
  );

  return (
    <Page
      title="Session Tracker"
      stats={
        <>
          <Stat label={`direct weeks so far, as of ${todayLabel}`} value={t.directWeeksSoFar} />
          <Stat
            label="makeups owed"
            value={viewRows.totalOwed}
            tone={viewRows.totalOwed ? 'warning' : undefined}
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
        <SchoolYearCard
          cfg={cfg}
          weekSummary={weekSummary}
          reviewingCalendar={reviewingCalendar}
          onSetCfg={setCfg}
          onFinishCalendar={finishCalendar}
        />
        <SchoolDayCard start={day.start} end={day.end} onSetDay={setDay} />
      </div>

      <div className="tracker-layout">
        <TrackerTable
          rows={rows}
          columns={columns}
          filter={filter}
          allCount={viewRows.all.length}
          onFilterChange={setFilter}
        />
        <WeeksCard
          weeks={t.weeks}
          cm={cm}
          hasCurrentWeek={weekSummary.hasCurrentWeek}
          onSetWeekType={setWeekType}
        />
      </div>
    </Page>
  );
}
