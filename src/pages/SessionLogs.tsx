import { CalendarFindTime } from '../components/CalendarFindTime';
import { CalendarActions, CalendarDate } from '../components/CalendarTools';
import { catName } from '../components/AvailabilityBrushes';
import { CalendarSchedule, CalendarViews, CalendarMonth, DateLane, DeadlineSummary } from '../components/CalendarOverview';
import { findNextScheduledDate } from '../lib/calendarEvents';
import { calendarPlanWarnings, weekTotals, composeWeek, plannerRecords, type CalendarLayer } from '../lib/tempoCalendar';
import { fmtClock } from '../lib/schedule';
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Clock3, ScanLine, AudioLines,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Flame,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { useNav, useVisitState, type NavParams } from '../lib/nav';
import { DataTable, type Column } from '../components/DataTable';
import { BirthdayCake } from '../components/BirthdayCake';
import { useDialogs } from '../components/Dialog';
import { IconChip, Page, Stat, useFindShortcut } from '../components/Page';
import { PlanSessionDrawer } from '../components/PlanSessionDrawer';
import { MoveSessionActionButton, SessionOccurrenceMoveDialog, type PendingOccurrenceMoveConfirmation } from '../components/SessionOccurrenceMove';
import { SessionDragAvailabilityLayer, SessionDragAvailabilityLegend, useDragAvailabilityMap } from '../components/SessionDragAvailabilityLayer';
import {
  MoveStudentActionButton,
  SessionStudentDragHandle,
  SessionStudentDragPreview,
  SessionStudentMoveDialog,
  SessionStudentSlotHighlight,
  createWeekGridDropResolver,
  useSessionStudentDrag,
  type StudentMoveSource,
} from '../components/SessionStudentMove';
import { SessionWeekGrid, type SessionWeekEvent, type SessionWeekParticipant } from '../components/SessionWeekGrid';
import { useLogSession } from '../components/LogSession';
import { Select, toOpts, type Opt } from '../components/cells';
import { Confetti } from '../components/Confetti';
import { EmptyState, Mascot } from '../components/Mascot';
import { isBillableLog, matchesPersonFilter } from '../lib/billing';
import { emptyGoalScore, newPlannedSession, newSessionLog } from '../lib/defaults';
import { MONTH_NAMES, addDays, addDaysISO, diffDays, fmtDowMD, fmtMD, isBirthday, mondayOf, parseISO, toISO, today, todayISO } from '../lib/dates';
import { birthdaysOn, findPerson, listShortName, personName, personOptions, scoreLabel, studentOptions } from '../lib/people';
import { computeTracker, weekStreak, type TrackerResult } from '../lib/tracker';
import { streakLine } from '../lib/pip';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { track, trackSessionPeek } from '../lib/telemetry';
import { opensPlan } from '../lib/sessionPeek';
import { peekContent, useListPeek } from '../components/SessionPeek';
import {
  ATTENDANCE_OPTIONS,
  LEVEL_OPTIONS,
  RATING_OPTIONS,
  SETTING_OPTIONS,
  SUPPORT_OPTIONS,
  type AppData,
  type GoalScore,
  type PlannedSession,
  type SessionLog,
  levelText,
} from '../lib/types';
import { DEFAULT_SCHOOL_DAY, SLOT_MIN, conflictLines, effectivePlanStudentIds, fmtRange, planConflicts, plansOn, weekdayOf } from '../lib/schedule';
import { plannedOpenRequest } from '../lib/sessionDraft';
import { effectivePlanSetting } from '../lib/sessionSetting';
import type { StudentMoveDestination } from '../lib/sessionMove';
import { checkSourceOccurrenceReadiness, type OccurrenceMoveSource, type OccurrenceMoveTargetSummary } from '../lib/sessionOccurrenceMove';
import { checkSourceParticipantReadiness } from '../lib/sessionMoveReadiness';
import { minuteToOffsetPx, computeWeekTimeRange, DEFAULT_EVENT_DURATION_MIN, DEFAULT_HOUR_HEIGHT_PX } from '../lib/sessionWeekGridGeometry';
import {
  patchGroupSessionLogs,
  projectSessionWeek,
  remainingPlanStudents,
  type ProjectedWeekEvent,
} from '../lib/sessionWeekProjection';
import { UnfinishedSessions, sessionPersonLabel } from '../components/UnfinishedSessions';
import './sessionWeek.css';

const SLOTS = ['A', 'B', 'C'] as const;

/** Active students first, then dismissed ones, then pending initial evals. */
export function sessionPersonOptions(data: AppData): Opt[] {
  const all = personOptions(data);
  const active = new Set(studentOptions(data, false).map((o) => o.value));
  return [
    ...all.filter((o) => o.kind === 'student' && active.has(o.value)),
    ...all.filter((o) => o.kind === 'student' && !active.has(o.value)),
    ...all.filter((o) => o.kind === 'initialEval'),
  ];
}

export { sessionPersonLabel };

function rememberDrafts(all: boolean) {
  place.allDrafts = all;
}

/** Write one field of the session's n-th goal entry, padding the list with blank entries if needed. */
function setSlot(row: SessionLog, slot: number, p: Partial<GoalScore>): Partial<SessionLog> {
  const goals = [...row.goals];
  while (goals.length <= slot) goals.push(emptyGoalScore());
  goals[slot] = { ...goals[slot], ...p };
  return { goals };
}

/** The student's goals as picker options ("1 – /k/ initial words"), marking ones not active on the session date. */
function goalOpts(data: AppData, log: SessionLog): Opt[] {
  const personId = findPerson(data, log.studentId)?.rec.id ?? log.studentId;
  return data.goals
    .filter((g) => g.studentId === personId)
    .sort((a, b) => a.goal.localeCompare(b.goal) || a.start.localeCompare(b.start))
    .map((g) => {
      const ended = (g.end && log.date && g.end < log.date) || g.status === 'Mastered' || g.status === 'Discontinued';
      return { value: g.id, label: `${g.goal.replace('Goal ', '')} – ${g.nickname || g.goal}${ended ? ' (ended)' : ''}` };
    });
}

const goalLabel = (data: AppData, gs: GoalScore | undefined) => {
  const g = gs?.goalId ? data.goals.find((x) => x.id === gs.goalId) : undefined;
  return g ? g.nickname || g.goal : '';
};

function slotColumns(data: AppData, slot: number): Column<SessionLog>[] {
  const group = `GOAL ${SLOTS[slot]}`;
  const field = (
    key: Exclude<keyof GoalScore, 'goalId'>,
    header: string,
    options: readonly string[],
    width?: number,
  ): Column<SessionLog> => ({
    key: `g${slot}-${key}`,
    header,
    kind: 'select',
    group,
    width,
    options: toOpts(options),
    get: (r) => r.goals[slot]?.[key] ?? '',
    set: (v: string, r) => setSlot(r, slot, { [key]: v }),
  });
  return [
    {
      key: `g${slot}-goal`,
      header: `Goal ${SLOTS[slot]}`,
      kind: 'select',
      group,
      width: 190,
      options: (r) => goalOpts(data, r),
      get: (r) => r.goals[slot]?.goalId ?? '',
      set: (v: string, r) => setSlot(r, slot, { goalId: v }),
      sortValue: (r) => goalLabel(data, r.goals[slot]),
      searchText: (r) => goalLabel(data, r.goals[slot]),
    },
    {
      key: `g${slot}-score`,
      header: 'Score',
      kind: 'text',
      group,
      width: 70,
      get: (r) => r.goals[slot]?.score ?? '',
      set: (v: string, r) => setSlot(r, slot, { score: v }),
    },
    field('level', 'Level', LEVEL_OPTIONS, 110),
    field('support', 'Support', SUPPORT_OPTIONS, 110),
    field('rating', 'Rating', RATING_OPTIONS, 130),
  ];
}

function columns(data: AppData, edit: (id: string) => void, view: (log: SessionLog) => void): Column<SessionLog>[] {
  const name = (r: SessionLog) => personName(data, r.studentId);
  return [
    {
      key: 'edit',
      header: '',
      kind: 'computed',
      width: 70,
      cellClass: () => 'sl-edit',
      render: (r) => (
        <button
          type="button"
          className="btn btn-small btn-subtle"
          title="Open in the session form"
          aria-label={['Edit session', name(r) && `for ${name(r)}`, r.date && `on ${fmtDowMD(r.date)}`].filter(Boolean).join(' ')}
          data-return-id={r.id}
          onClick={() => edit(r.id)}
        >
          <Pencil size={14} strokeWidth={2.4} aria-hidden /> Edit
        </button>
      ),
    },
    { key: 'billed', header: 'Billed', kind: 'check', width: 50 },
    { key: 'date', header: 'Date', kind: 'date', sticky: true },
    {
      key: 'studentId',
      header: 'Student',
      kind: 'select',
      width: 200,
      sticky: true,
      get: (r) => findPerson(data, r.studentId)?.rec.id ?? r.studentId,
      options: sessionPersonOptions(data),
      sortValue: name,
      searchText: name,
    },
    {
      key: 'group',
      header: 'Group',
      kind: 'computed',
      width: 50,
      render: (r) => {
        if (!r.groupId) return '';
        const n = data.sessionLogs.filter((l) => l.groupId === r.groupId).length;
        return <span className="grp-count" title={`Group session (${n} students)`}><Users size={14} strokeWidth={2.4} aria-hidden /> {n}</span>;
      },
      sortValue: (r) => r.groupId,
    },
    { key: 'attendance', header: 'Attendance', kind: 'select', width: 180, options: toOpts(ATTENDANCE_OPTIONS) },
    { key: 'setting', header: 'Setting', kind: 'select', width: 150, options: toOpts(SETTING_OPTIONS) },
    { key: 'minutes', header: 'Minutes', kind: 'number' },
    ...slotColumns(data, 0),
    ...slotColumns(data, 1),
    ...slotColumns(data, 2),
    {
      key: 'more',
      header: 'More goals',
      kind: 'computed',
      width: 90,
      render: (r) =>
        r.goals.length > 3 ? (
          <button type="button" className="btn btn-small" onClick={() => view(r)}>
            +{r.goals.length - 3} more
          </button>
        ) : (
          ''
        ),
    },
    { key: 'notes', header: 'Notes', kind: 'longtext', width: 260 },
    {
      key: 'groupNotes',
      header: 'Group notes',
      kind: 'computed',
      width: 240,
      render: (r) => r.groupNotes,
      sortValue: (r) => r.groupNotes,
      searchText: (r) => r.groupNotes,
    },
  ];
}

type View = 'today' | 'week' | 'month' | 'table';
type Range = 'week' | '2weeks' | 'month' | 'all';
const RANGE_OPTS = [
  { value: 'week', label: 'This week' },
  { value: '2weeks', label: 'Last 2 weeks' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All sessions' },
];

const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Week of Dec 7–11" for the Monday given. */
function weekLabel(monday: Date): string {
  const fri = addDays(monday, 4);
  const end = fri.getMonth() === monday.getMonth() ? `${fri.getDate()}` : `${MONTH_SHORT[fri.getMonth()]} ${fri.getDate()}`;
  return `Week of ${MONTH_SHORT[monday.getMonth()]} ${monday.getDate()}–${end}`;
}

/** Logs that count as a session the student received (sheet: billable attendance). */
const counts = (l: SessionLog) => isBillableLog(l);

/** Students seen and absent in a set of logs: the one unit the day tiles, month cells and day headings count in. */
interface Tally {
  seen: number;
  absent: number;
}
function tally(logs: SessionLog[]): Tally {
  const out = { seen: 0, absent: 0 };
  for (const l of logs) {
    if (!l.studentId) continue;
    if (counts(l)) out.seen++;
    else out.absent++;
  }
  return out;
}
/** "2 seen · 1 absent". */
const tallyText = ({ seen, absent }: Tally) => [seen ? `${seen} seen` : '', absent ? `${absent} absent` : ''].filter(Boolean).join(' · ');

/** The school day a session shows under on the calendars: Saturday and Sunday fold into that week's Friday. */
function schoolDay(iso: string): string {
  const dow = parseISO(iso)?.getDay();
  return dow === 6 ? addDaysISO(iso, -1) : dow === 0 ? addDaysISO(iso, -2) : iso;
}
/** Resolve an optional nav date param to WeekView's { offset, day }, folding weekends to Friday; null when missing or malformed. */
function resolveSessionWeekDate(rawDate: string | undefined, nowDate: Date = today()): { offset: number; day: string } | null {
  const parsed = parseISO(rawDate);
  if (!parsed) return null;
  const iso = toISO(parsed);
  const offset = Math.round(diffDays(mondayOf(nowDate), mondayOf(parsed)) / 7);
  return { offset, day: schoolDay(iso) };
}
/** "Sat" / "Sun" for weekend dates, otherwise ''. */
function weekendTag(iso: string): string {
  const dow = parseISO(iso)?.getDay();
  return dow === 6 ? 'Sat' : dow === 0 ? 'Sun' : '';
}

/** Fields a group session shares: editing one in the table edits the whole group. */
const GROUP_FIELDS = ['date', 'startMinute', 'setting', 'minutes', 'plannedOccurrence'] as const;

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

/** A session's identity in the lists: its group, or the single log. */
const sessionKey = (l: SessionLog) => l.groupId || l.id;

/**
 * Where the user was on this page. Logging happens on a page of its own, so without this every save or Back would
 * drop them on this week's Today, and the sessions they just logged would never get their check.
 */
interface Place {
  /** Coming back from the logger passes the very same params object; any other way in makes a new one and starts fresh. */
  params: NavParams | null;
  /** The date it was recorded on: past midnight, start fresh. */
  on: string;
  view: View;
  who: string;
  picked: string[];
  /** Every session that existed, so the ones logged since can be told apart. */
  keys: Set<string>;
  toSee: number;
  week: { offset: number; day: string };
  month: { month: Date; day: string };
  /** Vertical scroll offsets restored after returning from the logger. */
  weekScrollTop: number;
  pageScrollTop: number;
  /** Event id focused/opened in the week grid before entering the logger. */
  focusedEventId: string | null;
  /** Every unfinished session was listed, not just the first few. */
  allDrafts: boolean;
  /** The button last used, as its section and place in it: once a student is logged, that place is the next student's. */
  focus: { area: string; index: number } | null;
}
const place: Place = {
  params: null,
  on: '',
  view: 'week',
  who: '',
  picked: [],
  keys: new Set(),
  toSee: 0,
  week: { offset: 0, day: '' },
  month: { month: new Date(0), day: '' },
  weekScrollTop: 0,
  pageScrollTop: 0,
  focusedEventId: null,
  allDrafts: false,
  focus: null,
};
/** The place to pick up from, and the school day of the session logged meanwhile ('' when none was). */
type Back = Place & { landed: string };

const areaButtons = (area: Element) => [...area.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];

/** Remembers the last button/event used on the page and, when coming back from the logger, returns focus and scroll. */
function useFocusPlace(back: Back | null) {
  useEffect(() => {
    if (back) {
      const main = document.querySelector<HTMLElement>('.main');
      if (main && back.pageScrollTop > 0) {
        main.scrollTop = back.pageScrollTop;
      }
      let focused = false;
      if (back.focusedEventId) {
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(back.focusedEventId) : back.focusedEventId.replace(/"/g, '\\"');
        const evBtn = document.querySelector<HTMLElement>(`.page [data-event-id="${escaped}"]`);
        if (evBtn) {
          evBtn.focus({ preventScroll: true });
          const { top, bottom } = evBtn.getBoundingClientRect();
          if (top < 0 || bottom > window.innerHeight) evBtn.scrollIntoView({ behavior: 'instant', block: 'center' });
          focused = true;
        }
      }
      if (!focused && back.focus) {
        const area = document.querySelector(`.page [data-area="${back.focus.area}"]`);
        const buttons = area ? areaButtons(area) : [];
        // The whole section can be gone (the last unfinished session was saved): start again from the page title.
        const target =
          buttons[Math.min(back.focus.index, buttons.length - 1)] ?? (area ?? document).querySelector<HTMLElement>(area ? 'h2' : '.page h1');
        if (target) {
          if (target.tagName !== 'BUTTON') target.tabIndex = -1;
          target.focus({ preventScroll: true });
          const { top, bottom } = target.getBoundingClientRect();
          if (top < 0 || bottom > window.innerHeight) target.scrollIntoView({ behavior: 'instant', block: 'center' });
        }
      }
    }
    const onFocus = (e: FocusEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;
      if (el.closest('.swg-detail')) return;
      const evBtn = el.closest<HTMLElement>('.page [data-event-id]');
      if (evBtn?.dataset.eventId) {
        place.focusedEventId = evBtn.dataset.eventId;
        return;
      }
      const button = el.closest<HTMLButtonElement>('.page button');
      const area = button?.closest<HTMLElement>('section[data-area], header[data-area], div[data-area]');
      place.focusedEventId = null;
      place.focus = button && area ? { area: area.dataset.area!, index: areaButtons(area).indexOf(button) } : null;
    };
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('focusin', onFocus);
      const main = document.querySelector<HTMLElement>('.main');
      place.pageScrollTop = main ? main.scrollTop : 0;
    };
  }, []); // once, on arrival
}

export default function SessionLogs() {
  const { data, add, patch, remove, setData } = useStore();
  const logSession = useLogSession();
  const nav = useNav();
  const [back, setBack] = useState<Back | null>(() => {
    if (place.params !== nav.params || place.on !== todayISO()) return null;
    const logged = data.sessionLogs.filter((l) => !place.keys.has(sessionKey(l)));
    return { ...place, landed: logged.length ? schoolDay(logged[logged.length - 1].date) : '' };
  });
  const calendar = nav.page === 'calendar';
  const [view, setView] = useState<View>(back?.view ?? (nav.params.view === 'month' ? 'month' :
    !calendar && nav.params.view === 'table' ? 'table' : !calendar && nav.params.view === 'today' ? 'today' : 'week'));
  useEffect(() => { nav.reportView?.(view); }, [nav.reportView, view]);
  const tablePeek = useListPeek();
  const tableColumns = useMemo(() => view === 'table'
    ? columns(data, (logId) => logSession({ logId }), tablePeek.openLog) : [], [view, data, logSession, tablePeek.openLog]);
  const [who, setWho] = useState(back?.who ?? nav.params.studentId ?? '');
  const [picked, setPicked] = useState<string[]>(() =>
    back ? (back.landed ? [] : back.picked) : nav.params.studentId ? [nav.params.studentId] : [],
  );
  const [navDate, setNavDate] = useVisitState<string>('calendar.date', () => (!back && parseISO(nav.params.date) ? nav.params.date : ''));
  useFocusPlace(back);
  // Only the table has a search box; This week and Month leave Ctrl+F alone.
  useFindShortcut();
  const opts = sessionPersonOptions(data);

  const now = today();
  const monday = mondayOf(now);
  const t = useMemo(() => computeTracker(data, today()), [data]);
  const weekExpected = t.rows.reduce((n, r) => n + r.weekExpected, 0);
  const weekLogged = t.rows.reduce((n, r) => n + Math.min(r.weekLogged, r.weekExpected), 0);
  const owed = t.rows.reduce((n, r) => n + Math.max(r.owed, 0), 0);
  const unbilled = data.sessionLogs.filter((l) => !l.billed && counts(l)).length;
  const weekNote = t.weekType && t.weekType !== 'Direct' ? ` · ${t.weekType} week` : '';
  const streak = useMemo(() => weekStreak(data, today()), [data]);
  const toSeeIds = new Set(t.toSee.map((s) => s.studentId));
  const pickedNow = picked.filter((id) => toSeeIds.has(id));
  /** Students are ticked: the pick bar's button is the page's one primary. */
  const picking = !calendar && (view === 'week' || view === 'today') && pickedNow.length > 0;

  /** Table edits; date, startMinute, setting, minutes and plannedOccurrence on a group row stay consistent across the group. */
  const patchLog = (id: string, p: Partial<SessionLog>) => {
    const row = data.sessionLogs.find((l) => l.id === id);
    const shared = GROUP_FIELDS.filter((k) => k in p);
    if (!row?.groupId || !shared.length) return patch('sessionLogs', id, p);
    setData((d) => ({
      ...d,
      sessionLogs: patchGroupSessionLogs(d.sessionLogs, id, p),
    }));
  };

  // The week's milestone: the last student still to see gets logged while the page is open. Plays once.
  const toSeeCount = t.toSee.length;
  const prevToSee = useRef(back?.toSee ?? toSeeCount);
  const [milestone, setMilestone] = useState<'none' | 'playing' | 'done'>('none');
  useEffect(() => {
    const finished = prevToSee.current > 0 && toSeeCount === 0 && weekExpected > 0 && (t.weekType === 'Direct' || t.weekType === 'Indirect');
    prevToSee.current = toSeeCount;
    if (finished && milestone === 'none') setMilestone('playing');
  }, [toSeeCount]);
  const keys = useMemo(() => new Set(data.sessionLogs.map(sessionKey)), [data.sessionLogs]);
  useEffect(() => {
    Object.assign(place, { params: nav.params, on: todayISO(), view, who, picked, keys, toSee: toSeeCount } satisfies Partial<Place>);
  });
  const viewButton = (v: View, label: string) => (
    <button
      type="button"
      aria-pressed={view === v}
      className={view === v ? 'on' : ''}
      onClick={() => {
        setBack(null);
        if (!calendar) setNavDate('');
        setView(v);
        if (!calendar && v !== 'today') track('feature', 'view', 'sessions', v);
      }}
    >
      {label}
    </button>
  );
  const weekView = (
    <WeekView
      t={t}
      who={who}
      setWho={setWho}
      celebrating={milestone !== 'none'}
      streak={streak}
      weekExpected={weekExpected}
      pickedNow={pickedNow}
      setPicked={setPicked}
      back={back}
      initialDate={navDate}
      onDateChange={calendar ? setNavDate : undefined}
      todayOnly={view === 'today'}
      onMonth={() => { setBack(null); setView('month'); }}
      key={view}
    />
  );
  if (calendar && view === 'month') {
    return <CalendarMonth date={navDate || todayISO()} who={who} setWho={setWho} options={opts} select={setNavDate}
      openWeek={iso => { setNavDate(iso); setBack(null); setView('week'); }} />;
  }
  if (calendar && view === 'week') {
    return <div className="page tempo-week"><div className="page-body">{weekView}</div></div>;
  }
  return (
    <Page
      title={calendar ? "Calendar" : "Sessions"}
      subtitle={calendar ? undefined : `${weekLabel(monday)} · Today is ${DOW_LONG[now.getDay()]}, ${MONTH_SHORT[now.getMonth()]} ${now.getDate()}${weekNote}`}
      stats={!calendar && (
        <>
          {weekExpected > 0 && <Stat value={`${weekLogged} of ${weekExpected}`} label="logged this week" />}
          {streak >= 2 && (
            <span className="stat stat-streak" title="Weeks in a row with everyone seen">
              <span className="stat-value">
                <Flame size={15} strokeWidth={2.4} aria-hidden />
                {streak}
              </span>
              <span className="stat-label">weeks in a row</span>
            </span>
          )}
          <Stat value={owed} label={owed === 1 ? 'makeup owed' : 'makeups owed'} tone={owed ? 'warning' : undefined} />
          <Stat value={unbilled} label="not billed" onClick={() => nav.go('billing')} />
        </>
      )}
      actions={
        <>
          <div className="seg" role="group" aria-label="View">
            {viewButton('today', 'Today')}
            {viewButton('week', 'This week')}
            {viewButton('month', 'Month')}
            {viewButton('table', 'Table')}
          </div>
          <button
            type="button"
            data-tour-anchor="log-session"
            className={picking || calendar ? 'btn' : 'btn btn-primary'}
            title={`Log session (${IS_MAC ? 'Cmd' : 'Ctrl'}+L)`}
            aria-keyshortcuts={IS_MAC ? 'Meta+L' : 'Control+L'}
            onClick={() => logSession({ studentIds: [] })}
          >
            <Plus size={18} strokeWidth={2.6} aria-hidden /> Log session
          </button>
        </>
      }
    >
      {tablePeek.panel}
      {!calendar && <UnfinishedSessions remember={rememberDrafts} showAll={back?.allDrafts ?? false} />}
      {milestone === 'playing' && <Confetti onDone={() => setMilestone('done')} />}
      {view === 'week' || view === 'today' ? (
        weekView
      ) : view === 'month' ? (
        <MonthView t={t} who={who} setWho={setWho} back={back} />
      ) : (
        <DataTable
          rows={who ? data.sessionLogs.filter((l) => matchesPersonFilter(data, l.studentId, who)) : data.sessionLogs}
          columns={tableColumns}
          onPatch={patchLog}
          onAdd={() => add('sessionLogs', { ...newSessionLog(), studentId: who })}
          addLabel="Blank row"
          addPlain
          onDelete={(r) => remove('sessionLogs', r.id, deletedLabel('session', personName(data, r.studentId)))}
          defaultSort={{ key: 'date', dir: -1 }}
          pageSize={50}
          pageSizeOptions={[50, 100, 200]}
          resetPageKey={who}
          viewKey="sessions"
          toolbar={<Select value={who} options={opts} onCommit={setWho} className="filter" placeholder="All students" />}
          emptyText="No sessions logged yet. Use Log session to add the first one."
        />
      )}
    </Page>
  );
}

/** One session: a single log, or every log of a group session. */
interface SessionItem {
  key: string;
  date: string;
  logs: SessionLog[];
}

/** Logs merged into sessions (group logs share a groupId), newest first. */
function toItems(logs: SessionLog[]): SessionItem[] {
  const byKey = new Map<string, SessionItem>();
  for (const l of logs) {
    const key = sessionKey(l);
    const it = byKey.get(key) ?? { key, date: l.date, logs: [] };
    it.logs.push(l);
    byKey.set(key, it);
  }
  return [...byKey.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function rangeStart(range: Range): string {
  const t = today();
  if (range === 'week') return toISO(mondayOf(t));
  if (range === '2weeks') return toISO(addDays(t, -13));
  if (range === 'month') return toISO(new Date(t.getFullYear(), t.getMonth(), 1));
  return '';
}

/**
 * Session keys that appeared since the page opened, or since `before` when coming back from the logger, so a
 * just-logged session gets its check moment. Changing `scope` (the range the keys come from) starts over, so paging
 * to another week or month is not "fresh".
 */
function useFreshKeys(keys: string[], scope: string, before?: Set<string>): Set<string> {
  const seen = useRef({ scope, keys: new Set(keys) });
  const [fresh, setFresh] = useState<Set<string>>(() => new Set(before && keys.filter((k) => !before.has(k))));
  const sig = keys.join('|');
  useEffect(() => {
    if (seen.current.scope !== scope) {
      seen.current = { scope, keys: new Set(keys) };
      setFresh(new Set());
      return;
    }
    const added = keys.filter((k) => !seen.current.keys.has(k));
    if (!added.length) return;
    added.forEach((k) => seen.current.keys.add(k));
    setFresh(new Set(added));
  }, [sig, scope]);
  useEffect(() => {
    if (!fresh.size) return;
    const timer = window.setTimeout(() => setFresh(new Set()), 1600);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  return fresh;
}

function WeekView({
  t,
  who,
  setWho,
  celebrating,
  streak,
  weekExpected,
  pickedNow,
  setPicked,
  back,
  initialDate,
  onDateChange,
  onMonth,
  todayOnly,
}: {
  t: TrackerResult;
  who: string;
  setWho: (id: string) => void;
  celebrating: boolean;
  /** Direct weeks in a row with everyone seen (weekStreak). */
  streak: number;
  /** Sessions the week expects across the caseload; 0 when no weekly frequencies apply. */
  weekExpected: number;
  /** Ticked students still to see. */
  pickedNow: string[];
  setPicked: (fn: (p: string[]) => string[]) => void;
  back: Back | null;
  initialDate?: string;
  onDateChange?: (iso: string) => void;
  onMonth: () => void;
  todayOnly: boolean;
}) {
  const { data, add, patch, remove, setData } = useStore();
  const { confirm } = useDialogs();
  const logSession = useLogSession();
  const nav = useNav();
  const now = today();
  const td = toISO(now);
  const thisMonday = toISO(mondayOf(now));
  const calendar = nav.page === 'calendar';
  const [layer, setLayer] = useVisitState<CalendarLayer>('calendar.layer', 'all');
  const [lens, setLens] = useState<number | null>(() => {
    if (!calendar) return null;
    const saved = localStorage.getItem('tempo.lens');
    return saved && Number(saved) >= 0 && Number(saved) <= 1320 ? Number(saved) : null;
  });
  const changeLens = (start: number | null) => {
    setLens(start);
    if (start == null) localStorage.removeItem('tempo.lens');
    else localStorage.setItem('tempo.lens', String(start));
  };
  const initialTarget = back ? null : resolveSessionWeekDate(initialDate, now);
  /** Weeks before (negative) or after (positive) this one; the arrows and Left / Right keys step through them. */
  const [offset, setOffset] = useState(() => back?.week.offset ?? initialTarget?.offset ?? 0);
  const monday = addDaysISO(thisMonday, offset * 7);
  const [day, setDay] = useState(() => {
    if (back) {
      const { landed, week } = back;
      return landed >= monday && landed <= addDaysISO(monday, 4) ? landed : week.day || td;
    }
    return initialTarget?.day ?? td;
  });
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [followId, setFollowId] = useVisitState('calendar.follow', '');
  const [findEvent, setFindEvent] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ date: string; start: number } | null>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!preview) return;
    const grid = gridScrollRef.current;
    const marker = grid?.querySelector('.tempo-preview');
    if (grid && marker) {
      const top = marker.getBoundingClientRect().top - grid.getBoundingClientRect().top;
      grid.scrollTop += top - grid.clientHeight / 2;
    }
  }, [preview, lens]);
  const closeSearch = () => { setFindEvent(null); setPreview(null); };
  const [showExtras, setShowExtras] = useVisitState('calendar.extras', false);
  const [untimedExpanded, setUntimedExpanded] = useVisitState<boolean | undefined>('sessions.untimedExpanded', undefined);
  const [planDrawer, setPlanDrawer] = useState<{ plan: PlannedSession; isNew: boolean; occurrence?: ProjectedWeekEvent } | null>(null);
  const [moveModal, setMoveModal] = useState<{
    source: StudentMoveSource;
    initialDestination?: StudentMoveDestination | null;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);
  const [moveBlockedMsg, setMoveBlockedMsg] = useState<string | null>(null);
  const [occurrenceMove, setOccurrenceMove] = useState<Pick<PendingOccurrenceMoveConfirmation, 'source' | 'returnFocusTo'> & {
    initialDestination?: PendingOccurrenceMoveConfirmation['initialDestination'];
  } | null>(null);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    place.week = { offset, day };
    onDateChange?.(day);
  }, [offset, day, onDateChange]);

  // Restore internal timeline vertical scroll on return from the logger, and persist it when leaving.
  useLayoutEffect(() => {
    const el = gridScrollRef.current;
    if (el && back && back.weekScrollTop > 0) {
      el.scrollTop = back.weekScrollTop;
    }
    return () => {
      place.weekScrollTop = gridScrollRef.current?.scrollTop ?? 0;
    };
  }, []);

  const isThisWeek = offset === 0;
  const isPast = offset < 0;
  const navigated = useRef(false);
  const goWeek = (n: number) => {
    closeSearch();
    setOffset(n);
    setDay(n === 0 ? td : addDaysISO(thisMonday, n * 7));
    setSelectedEventId(null);
    setMoveBlockedMsg(null);
    setPicked(() => []);
    if (!navigated.current) {
      navigated.current = true;
      track('feature', 'week_nav');
    }
  };
  const jumpToDate = (iso: string) => {
    const target = resolveSessionWeekDate(iso, now);
    if (!target) return;
    goWeek(target.offset);
    setDay(target.day);
  };
  const handleWeekShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (todayOnly) return;
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Arrows keep their meaning in fields, and while a panel, popover or dialog is open.
    if ((e.target as Element | null)?.closest?.('input, select, textarea, [contenteditable="true"]')) return;
    if (document.querySelector('dialog[open], .tempo-popup, .swg-detail, .ssm-drag-preview')) return;
    e.preventDefault();
    goWeek(offset + (e.key === 'ArrowLeft' ? -1 : 1));
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleWeekShortcut(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** The tracker as of the viewed week's Friday, so its to-see list is that week's. */
  const wt = useMemo(() => (isThisWeek ? t : computeTracker(data, parseISO(addDaysISO(monday, 4))!)), [isThisWeek, t, data, monday]);
  const viewExpected = isThisWeek ? weekExpected : wt.rows.reduce((n, r) => n + r.weekExpected, 0);

  const weekCount = new Map(wt.rows.map((r) => [r.studentId, r.weekExpected]));
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  /** Earlier days can be caught up from the checklist: Log goes to the picked day, and says so. Otherwise it's today. */
  const logDay = day < td ? day : undefined;
  const logOn = logDay ? ` on ${DOW_SHORT[parseISO(logDay)!.getDay()]}` : day > td ? ' today' : '';
  // The ticks stay until a session is saved, so Back from the logger finds them.
  const logPicked = () => logSession({ studentIds: pickedNow, date: logDay });

  const week = useMemo(() => Array.from({ length: 5 }, (_, i) => addDaysISO(monday, i)), [monday]);
  const weekItems = useMemo(
    () => toItems(data.sessionLogs.filter((l) => l.date >= week[0] && l.date <= addDaysISO(week[0], 6))),
    [data.sessionLogs, week],
  );
  const bdayIds = useMemo(() => new Set(birthdaysOn(data, day).map((s) => s.id)), [data, day]);
  const fresh = useFreshKeys(weekItems.map((it) => it.key), monday, back?.keys);
  const freshStudents = new Set(weekItems.filter((it) => fresh.has(it.key)).flatMap((it) => it.logs.map((l) => l.studentId)));

  const projection = useMemo(
    () =>
      projectSessionWeek({
        data,
        monday,
        todayIso: td,
        selectedDay: day,
        who,
      }),
    [data, monday, td, day, who],
  );

  const records = useMemo(() => calendar ? plannerRecords(data, today(), who) : [], [calendar, data, td, who]);
  const busy = useMemo(() => {
    if (!calendar || !who) return undefined;
    const week = projectSessionWeek({ data, monday, todayIso: td });
    return composeWeek(plannerRecords(data, today()), week.events, monday, 'all').events;
  }, [calendar, who, data, monday, td]);
  const planWarnings = useMemo(() => {
    if (!calendar) return undefined;
    const named = { ...data, availabilityCategories: data.availabilityCategories.map(c => ({ ...c, name: catName(c) })) };
    return calendarPlanWarnings(named, projection.events, td);
  }, [calendar, data, projection.events, td]);
  const combined = useMemo(() => composeWeek(records, projection.events, monday, layer, busy, planWarnings),
    [records, projection.events, monday, layer, busy, planWarnings]);
  const listPeek = useListPeek();
  const gridEvents = calendar ? combined.events : projection.events;

  const projectedById = useMemo(() => {
    const map = new Map<string, ProjectedWeekEvent>();
    for (const ev of projection.events) map.set(ev.id, ev);
    for (const ev of projection.weekendEvents) map.set(ev.id, ev);
    for (const ev of projection.undatedEvents) map.set(ev.id, ev);
    return map;
  }, [projection]);

  const selectedSession = selectedEventId ? projectedById.get(selectedEventId) : undefined;
  const selectCard = (id: string | null) => {
    const event = id ? projectedById.get(id) : undefined;
    if (event && !calendar && opensPlan(event, td)) {
      // A single occurrence can have a different roster. Only edit the original series.
      const plan = data.plannedSessions.find(p => p.id === event.planId);
      if (plan) {
        setSelectedEventId(null);
        setPlanDrawer({ plan, isNew: false, occurrence: event });
        return;
      }
    }
    if (event) trackSessionPeek('open');
    setSelectedEventId(id);
  };

  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!isThisWeek) return;
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [isThisWeek]);
  const nowMin = isThisWeek ? clock.getHours() * 60 + clock.getMinutes() : null;
  const personOpts = useMemo(() => sessionPersonOptions(data), [data]);

  const plansById = useMemo(() => new Map(data.plannedSessions.map((p) => [p.id, p])), [data.plannedSessions]);

  const resolveOccurrenceSource = (event: SessionWeekEvent): OccurrenceMoveSource | null => {
    const projected = projectedById.get(event.id);
    if (!projected?.inWeekdayGrid || !projected.planId || !projected.planDate || event.startMin == null) return null;
    if (event.id !== `plan:${projected.planId}:${projected.planDate}` || !plansById.has(projected.planId)) return null;
    return { sourcePlanId: projected.planId, sourceDate: projected.planDate };
  };

  const finishOccurrenceMove = (target?: OccurrenceMoveTargetSummary) => {
    setSelectedEventId(null);
    setMoveBlockedMsg(null);
    if (!target?.planId) return;
    const eventId = `plan:${target.planId}:${target.date}`;
    requestAnimationFrame(() => {
      gridScrollRef.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(eventId)}"]`)?.focus({ preventScroll: true });
    });
  };

  const resolveMoveSource = (event: SessionWeekEvent, participant: SessionWeekParticipant): StudentMoveSource | null => {
    const projected = projectedById.get(event.id);
    if (!projected || !projected.inWeekdayGrid || !projected.planId || !projected.planDate) return null;
    const plan = plansById.get(projected.planId);
    if (!plan) return null;
    const scheduledIds = effectivePlanStudentIds(data, plan, projected.planDate, td);
    if (!scheduledIds.includes(participant.id)) return null;
    return {
      studentId: participant.id,
      sourcePlanId: projected.planId,
      sourceDate: projected.planDate,
    };
  };

  const resolveGridDestination = useMemo(
    () =>
      createWeekGridDropResolver({
        rangeStartMin: schoolDay.start,
        rangeEndMin: schoolDay.end,
        hourHeightPx: DEFAULT_HOUR_HEIGHT_PX,
        slotMinutes: SLOT_MIN,
        resolveEventTarget: (eventId) => {
          const projected = projectedById.get(eventId);
          if (!projected || !projected.inWeekdayGrid || !projected.planId || !projected.planDate) return null;
          const plan = plansById.get(projected.planId);
          if (!plan) return null;
          return {
            targetPlanId: projected.planId,
            targetDate: projected.planDate,
            startMin: projected.startMin ?? plan.start,
            durationMin: projected.durationMin ?? plan.minutes,
          };
        },
        getSourceDurationMin: (source) => plansById.get(source.sourcePlanId)?.minutes ?? 30,
      }),
    [schoolDay.start, schoolDay.end, projectedById, plansById],
  );

  const drag = useSessionStudentDrag({
    data,
    resolveDestination: resolveGridDestination,
    asOf: td,
    setData,
    onMoveCommitted: () => {
      setSelectedEventId(null);
      setMoveBlockedMsg(null);
      track('feature', 'move_student', 'drag');
    },
    onRequestConfirmation: (pending) => {
      setMoveBlockedMsg(null);
      setMoveModal({
        source: pending.source,
        initialDestination: pending.initialDestination,
        returnFocusTo: pending.returnFocusTo ?? null,
      });
    },
    onMoveBlocked: (evaluation) => {
      setMoveBlockedMsg(evaluation.blockers[0]?.message ?? 'Cannot move student to that slot.');
    },
    onOccurrenceMoveCommitted: (result) => finishOccurrenceMove(result.target),
    onRequestOccurrenceConfirmation: (pending) => {
      setMoveBlockedMsg(null);
      setOccurrenceMove(pending);
    },
    onOccurrenceMoveBlocked: (evaluation) => {
      setMoveBlockedMsg(evaluation.blockers[0]?.message ?? 'Cannot move this session to that slot.');
    },
  });

  const dragRange = useMemo(
    () => computeWeekTimeRange(
      gridEvents.flatMap((event) => event.startMin == null
        ? []
        : [{ startMin: event.startMin, durationMin: event.durationMin ?? DEFAULT_EVENT_DURATION_MIN }]),
      schoolDay.start,
      schoolDay.end,
    ),
    [gridEvents, schoolDay.start, schoolDay.end],
  );
  const availabilityMap = useDragAvailabilityMap({
    data,
    source: drag.activeDragSource,
    dayIsos: week,
    rangeStartMin: dragRange.startMin,
    rangeEndMin: dragRange.endMin,
    asOf: td,
  });

  const renderCardParticipantHandle = (event: SessionWeekEvent, participant: SessionWeekParticipant) => {
    const source = resolveMoveSource(event, participant);
    if (!source) return null;
    const readiness = checkSourceParticipantReadiness(data, source);
    if (!readiness.canMove) return null;
    const isDraggingThis =
      drag.dragState?.source.studentId === source.studentId &&
      drag.dragState?.source.sourcePlanId === source.sourcePlanId &&
      drag.dragState?.source.sourceDate === source.sourceDate;
    return (
      <SessionStudentDragHandle
        source={source}
        studentName={participant.shortName || participant.name}
        bindProps={drag.getDragHandleProps(source, { studentName: participant.shortName || participant.name })}
        isDragging={isDraggingThis}
        className="swg-card-handle"
      />
    );
  };

  const renderDetailParticipantActions = (event: SessionWeekEvent, participant: SessionWeekParticipant) => {
    const source = resolveMoveSource(event, participant);
    const follow = calendar && (
      <button type="button" className="link-btn" onClick={() => {
        setSelectedEventId(null);
        // Keep other groups on the grid so they remain available as drop targets.
        setWho('');
        setFollowId(followId === participant.id ? '' : participant.id);
      }}>{followId === participant.id ? 'Stop following' : 'Follow ' + (participant.shortName || participant.name)}</button>
    );
    if (!source) return follow;
    const readiness = checkSourceParticipantReadiness(data, source);
    const isDraggingThis =
      drag.dragState?.source.studentId === source.studentId &&
      drag.dragState?.source.sourcePlanId === source.sourcePlanId &&
      drag.dragState?.source.sourceDate === source.sourceDate;
    return (
      <span className="ssm-action-group">
        {follow}
        <SessionStudentDragHandle
          source={source}
          studentName={participant.shortName || participant.name}
          bindProps={drag.getDragHandleProps(source, { studentName: participant.shortName || participant.name })}
          isDragging={isDraggingThis}
          isBlocked={!readiness.canMove}
        />
        <MoveStudentActionButton
          data={data}
          source={source}
          label="Move…"
          onOpenMove={(src, triggerEl) => {
            setMoveBlockedMsg(null);
            setMoveModal({ source: src, returnFocusTo: triggerEl });
          }}
        />
      </span>
    );
  };

  const openNewPlan = (prefill: Partial<PlannedSession> = {}) => {
    const targetDate = prefill.date || (weekdayOf(day) ? day : week[0]);
    const wd = weekdayOf(targetDate);
    const defaultStudent =
      who && data.students.some((s) => s.id === who && !s.dismissed && s.enrolled !== false) ? [who] : [];
    const plan: PlannedSession = {
      ...newPlannedSession(),
      studentIds: defaultStudent,
      date: targetDate,
      weekdays: wd ? [wd] : [],
      start: Math.max(9 * 60, schoolDay.start),
      ...prefill,
    };
    setSelectedEventId(null);
    setPlanDrawer({ plan, isNew: true });
  };

  const openEditPlan = (planId: string) => {
    const original = data.plannedSessions.find((p) => p.id === planId);
    if (!original) return;
    setSelectedEventId(null);
    setPlanDrawer({ plan: original, isNew: false });
  };

  const savePlan = (plan: PlannedSession, isNew: boolean) => {
    if (isNew) add('plannedSessions', plan);
    else patch('plannedSessions', plan.id, plan);
    track('feature', 'plan_session', isNew ? 'add' : 'edit');
    setPlanDrawer(null);
  };

  const deletePlan = async (plan: PlannedSession) => {
    if (!(await confirm({ title: 'Delete this planned session?', message: 'This removes the plan from the schedule and Sessions.', confirmLabel: 'Delete', danger: true }))) return;
    remove('plannedSessions', plan.id, 'Deleted planned session');
    setPlanDrawer(null);
  };

  const handleOpenProjectedEvent = (event: SessionWeekEvent, actionId?: string) => {
    const record = combined.sources.get(event.id);
    if (record) {
      place.focusedEventId = event.id;
      setSelectedEventId(null);
      nav.go(record.page, record.params);
      return;
    }
    const projected = projectedById.get(event.id);
    if (!projected) return;
    const target = actionId ? projected.actionTargets[actionId] : Object.values(projected.actionTargets)[0];
    if (!target) return;

    place.weekScrollTop = gridScrollRef.current?.scrollTop ?? 0;
    if (target.kind === 'edit-plan') {
      openEditPlan(target.planId);
      return;
    }

    place.focusedEventId = event.id;
    setSelectedEventId(null);
    if (target.kind === 'log-plan') {
      logSession(plannedOpenRequest(target.plan, target.date, { studentIds: target.studentIds }));
    } else if (target.kind === 'resume-draft') {
      logSession({ draftId: target.draftId });
    } else if (target.kind === 'edit-log') {
      logSession({ logId: target.logId });
    }
  };

  const jumpToSection = (sectionId: string, headingId: string) => {
    const sec = document.getElementById(sectionId);
    const heading = document.getElementById(headingId);
    if (sec) {
      const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      sec.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'start' });
    }
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  const noSchool = wt.weekType === 'No School';
  const hasSchedule = wt.rows.some((r) => r.weekExpected > 0 || r.sessions);
  // Only a week that expected sessions can be finished, and a week still ahead can't be.
  const weekDone = !noSchool && viewExpected > 0 && wt.toSee.length === 0 && !(offset > 0);
  const sessionsLeft = wt.toSee.reduce((n, s) => n + s.left, 0);
  const owedCount = t.rows.reduce((n, r) => n + Math.max(r.owed, 0), 0);
  const relWeek = isThisWeek ? 'This week' : offset === -1 ? 'Last week' : offset === 1 ? 'Next week' : weekLabel(parseISO(monday)!);
  const span = weekLabel(parseISO(monday)!).replace('Week of ', '');
  const toSeeTitle = isThisWeek ? 'Still to see this week' : isPast ? 'Not logged that week' : 'Expected that week';
  const selectedDayLabel = day === td ? `Today (${fmtDowMD(day)})` : fmtDowMD(day);

  const whoLabel = personOpts.find((o) => o.value === who)?.label || 'one student';
  const todaysEvents = todayOnly ? [...projection.events, ...projection.weekendEvents]
    .filter(e => e.date === td)
    .sort((a, b) => (a.startMin ?? 1440) - (b.startMin ?? 1440)) : [];
  const totals = weekTotals(gridEvents, combined.dates);
  const days = calendar ? projection.days.map(d => {
    const entries = gridEvents.filter(e => e.date === d.iso);
    const count = entries.length + combined.dates.filter(e => e.date === d.iso && e.kind !== 'milestone').length;
    return { ...d, summaryLabel: count ? count + (count === 1 ? ' event' : ' events') : d.closure ? '' : 'No events' };
  }) : projection.days;
  const friday = parseISO(addDaysISO(monday, 4))!;
  const first = parseISO(monday)!;
  const weekTitle = first.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) + '–' +
    (first.getMonth() === friday.getMonth() ? friday.getDate() :
      friday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) +
    (friday.getFullYear() === now.getFullYear() ? '' : ', ' + friday.getFullYear());
  const emptyWeek = calendar && layer === 'all' && !who && !gridEvents.length &&
    !combined.dates.length && !projection.weekendEvents.length;
  const nextScheduled = useMemo(() => emptyWeek ? findNextScheduledDate(data, addDaysISO(monday, 6), today()) : '',
    [emptyWeek, data, monday, td]);
  const hasExtras = projection.weekendEvents.length > 0 || projection.undatedEvents.length > 0;

  return (
    <div className="tf sw-shell">
      {listPeek.panel}
      {todayOnly ? (
        <section className="tempo-today" aria-label="Today’s sessions">
          <div className="tempo-tools">
            <h2>{fmtDowMD(td)}</h2>
            <button className="link-btn" onClick={() => nav.go('calendar', { date: td })}>Open calendar</button>
          </div>
          {who && (
            // The week's student filter carries over to Today, so say so and let it be cleared here.
            <p className="tempo-today-filter" role="status">
              Showing {whoLabel} only.{' '}
              <button type="button" className="link-btn" onClick={() => { setWho(''); setSelectedEventId(null); }}>Show everyone</button>
            </p>
          )}
          {todaysEvents.map(e => (
              <div key={e.id} className="tempo-row">
                <strong>{e.timeLabel || (e.startMin == null ? 'Time unset' : fmtClock(e.startMin))}</strong>
                <span><button type="button" className="peek-link" title="View session" onClick={() => listPeek.show(todaysEvents, e)}>
                  {e.participants.map(p => p.name).join(', ') || e.title}
                </button></span>
                <span>{e.statusLabel}</span>
                {e.actions?.filter(a => a.primary).map(a => <button key={a.id} className="btn btn-small"
                  disabled={a.disabled} onClick={() => handleOpenProjectedEvent(e, a.id)}>{a.label}</button>)}
              </div>
            ))}
          {!todaysEvents.length &&
            <p>{who ? `No sessions for ${whoLabel} today.` : 'No sessions planned or logged today.'}</p>}
        </section>
      ) : <>
      {calendar ? <>
        <header className="sw-toolbar tempo-toolbar">
          <div className="tempo-controls tempo-range" data-area="week_nav">
            <CalendarDate heading date={day} select={jumpToDate}>{weekTitle}</CalendarDate>
            <button className="icon-btn" aria-label="Previous week" onClick={() => goWeek(offset - 1)}><ChevronLeft size={18} /></button>
            <button className="icon-btn" aria-label="Next week" onClick={() => goWeek(offset + 1)}><ChevronRight size={18} /></button>
          </div>
          <CalendarViews active="week" date={day} studentId={who} onView={onMonth} />
          <div className="tempo-controls tempo-actions" data-area="week_actions">
            <button className="btn" disabled={drag.isDragging} ref={findButton} aria-expanded={findEvent != null}
              onClick={() => {
                if (findEvent != null) closeSearch();
                else { setLayer('all'); setSelectedEventId(null); setFindEvent(''); }
              }}><Clock3 size={16} /> Find a time</button>
            <CalendarSchedule date={day} plan={() => openNewPlan()} />
            <CalendarActions date={day} select={jumpToDate} />
          </div>
        </header>
        <div className="tempo-summary">
          <div className="tempo-counts">
            {!isThisWeek && <button className="link-btn" aria-label="Back to this week" onClick={() => goWeek(0)}>Back to this week</button>}
            {combined.showTherapy && <span><AudioLines size={17} /> <b>{totals.logged}/{totals.therapy}</b> sessions logged</span>}
            {!!totals.meetings && <span>{totals.meetings} ARD{totals.meetings !== 1 && 's'}</span>}
            {!!totals.assessments && <span>{totals.assessments} assessment{totals.assessments !== 1 && 's'}</span>}
            <DeadlineSummary dates={combined.dates} today={td} />
          </div>
          <div className="tempo-controls">
            {layer !== 'due' && <div className="seg" role="group" aria-label="Time scale">
              <button disabled={drag.isDragging} className={lens == null ? 'on' : ''} aria-pressed={lens == null}
                onClick={() => changeLens(null)}>Full week</button>
              <button disabled={drag.isDragging} className={lens != null ? 'on' : ''} aria-pressed={lens != null}
                title="Expand the same two hours across all five days"
                onClick={() => changeLens(lens ?? schoolDay.start)}><ScanLine size={14} /> Lens</button>
            </div>}
            <Select className="filter" ariaLabel="Calendar layers" placeholder="All layers" value={layer === 'all' ? '' : layer}
              options={[{ value: 'therapy', label: 'Therapy only' },
                { value: 'appointments', label: 'Meetings & evals' }, { value: 'due', label: 'Deadlines' }]}
              onCommit={(value) => { closeSearch(); setFollowId(''); setLayer((value || 'all') as CalendarLayer); setSelectedEventId(null); }} />
          <Select
            className="filter sw-filter"
            ariaLabel="Filter week by student"
            value={who}
            options={personOpts}
            onCommit={id => { closeSearch(); setFollowId(''); setWho(id); setSelectedEventId(null); }}
            placeholder="All students"
          />
          </div>
        </div>
        {findEvent != null && <CalendarFindTime data={data} events={projection.events} monday={monday}
          initialEventId={findEvent || undefined}
          onClose={() => { closeSearch(); findButton.current?.focus(); }}
          onPreview={(date, start) => setPreview({ date, start })}
          onClearPreview={() => setPreview(null)}
          onChoose={(source, initialDestination, returnFocusTo) =>
            setOccurrenceMove({ source, initialDestination, returnFocusTo })} />}
        {followId && <div className="tempo-follow">
          <strong>Following {personOpts.find(o => o.value === followId)?.label || 'student'}</strong>
          {gridEvents.filter(e => e.startMin != null && e.participants.some(p => p.id === followId)).sort((a,b) => a.date.localeCompare(b.date) || a.startMin! - b.startMin!).map(e =>
            <button key={e.id} className="link-btn" title={e.title} onClick={() => {
              const card = gridScrollRef.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(e.id)}"]`);
              card?.scrollIntoView({ block: 'center' });
              card?.focus({ preventScroll: true });
            }}>{fmtDowMD(e.date).split(' ')[0]} {fmtClock(e.startMin!)}</button>)}
        </div>}
        {followId && <div className="follow-pill" role="status">
          <span className="follow-pill-name">Following <strong>{personOpts.find(o => o.value === followId)?.label || 'student'}</strong></span>
          <button type="button" className="follow-pill-stop" onClick={() => setFollowId('')}>
            <X size={15} strokeWidth={2.4} aria-hidden /> Stop following
          </button>
        </div>}
      </> : (
      <div className="sw-toolbar">
        <div className="sw-toolbar-left">
          <div className="tf-weeknav" data-area="week_nav">
            <button type="button" className="icon-btn" aria-label="Previous week" title="Previous week (Left arrow)" onClick={() => goWeek(offset - 1)}>
              <ChevronLeft size={18} strokeWidth={2.4} aria-hidden />
            </button>
            <span className="tf-weeknav-label" aria-live="polite">
              {relWeek}
              {relWeek !== weekLabel(parseISO(monday)!) && <span className="tf-weeknav-span">{span}</span>}
            </span>
            <button type="button" className="icon-btn" aria-label="Next week" title="Next week (Right arrow)" onClick={() => goWeek(offset + 1)}>
              <ChevronRight size={18} strokeWidth={2.4} aria-hidden />
            </button>
            {!isThisWeek && (
              <button type="button" className="link-btn tf-weeknav-back" onClick={() => goWeek(0)}>
                Back to this week
              </button>
            )}
          </div>
        </div>

        <div className="sw-toolbar-right" data-area="week_actions">
          <Select
            className="filter sw-filter"
            ariaLabel="Filter week by student"
            value={who}
            options={personOpts}
            onCommit={setWho}
            placeholder="All students"
          />
          <button
            type="button"
            className="btn btn-small"
            onClick={() => openNewPlan()}
          >
            <CalendarPlus size={15} strokeWidth={2.3} aria-hidden /> Plan session
          </button>
        </div>
      </div>

      )}
      {!calendar && <nav className="sw-jumps" aria-label="Session workbench shortcuts" data-area="workbench_jumps">
        <span className="sw-jumps-label">Jump to:</span>
        <button
          type="button"
          className="sw-jump-btn"
          onClick={() => jumpToSection('sw-tosee', 'tf-tosee-title')}
        >
          <span>Still to see</span>
          <span className="sw-jump-count">{wt.toSee.length}</span>
        </button>
        <button
          type="button"
          className={`sw-jump-btn${owedCount > 0 ? ' is-warning' : ''}`}
          onClick={() => jumpToSection('sw-makeups', 'tf-owed-title')}
        >
          <span>Makeups owed</span>
          <span className="sw-jump-count">{owedCount}</span>
        </button>
        <button
          type="button"
          className="sw-jump-btn"
          onClick={() => jumpToSection('sw-recent', 'tf-recent-title')}
        >
          <span>Recently logged</span>
        </button>
        <span className="sw-jumps-spacer" />
        <span className="sw-selected-note" data-selected-day={day}>
          Selected day: {selectedDayLabel}
        </span>
      </nav>}

      {moveBlockedMsg && (
        <div className="sw-move-alert" role="alert" data-move-banner="blocked">
          <AlertTriangle size={15} strokeWidth={2.3} aria-hidden="true" />
          <span>{moveBlockedMsg}</span>
          <button
            type="button"
            className="icon-btn sw-move-alert-close"
            aria-label="Dismiss move message"
            onClick={() => setMoveBlockedMsg(null)}
          >
            <X size={14} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
      )}

      {calendar && layer === 'due' ? (
        combined.dates.length ? <DateLane dates={combined.dates} monday={monday} /> : <p className="tf-empty">No deadlines this week.</p>
      ) : <SessionWeekGrid
        days={days}
        calendarHeader={calendar}
        followStudent={calendar ? followId : undefined}
        dateLane={calendar && <DateLane dates={combined.dates} monday={monday} integrated />}
        events={gridEvents}
        lensStartMin={lens}
        onLensStartChange={calendar ? changeLens : undefined}
        schoolStartMin={schoolDay.start}
        schoolEndMin={schoolDay.end}
        nowMin={nowMin}
        maxHeight={calendar ? undefined : 'min(74vh, 720px)'}
        untimedExpanded={untimedExpanded}
        onUntimedExpandedChange={setUntimedExpanded}
        untimedLabel="No time"
        ariaLabel={`${relWeek} timeline`}
        selectedEventId={selectedEventId}
        onSelectedEventChange={selectCard}
        peek={selectedSession && peekContent(data, projection.events, selectedSession, next => setSelectedEventId(next.id))}
        onOpenEvent={handleOpenProjectedEvent}
        onSelectDay={(iso) => setDay(iso)}
        onSelectSlot={({ date, startMin }) => openNewPlan({ date, start: startMin })}
        renderCardParticipantHandle={renderCardParticipantHandle}
        renderParticipantActions={renderDetailParticipantActions}
        getSessionDragTriggerProps={(event) => {
          const source = resolveOccurrenceSource(event);
          return source && checkSourceOccurrenceReadiness(data, source).canMove
            ? drag.getOccurrenceDragHandleProps(source, { eventId: event.id })
            : null;
        }}
        renderAdditionalEventActions={(event) => {
          const source = resolveOccurrenceSource(event);
          return source && <>
            {calendar && checkSourceOccurrenceReadiness(data, source).canMove &&
              <button className="swg-detail-btn" onClick={() => {
                setSelectedEventId(null); setPreview(null); setLayer('all'); setFindEvent(event.id);
              }}>Find a time</button>}
            <MoveSessionActionButton
              data={data}
              source={source}
              className="swg-detail-btn"
              onOpenMove={(src, returnFocusTo) => setOccurrenceMove({ source: src, returnFocusTo })}
            />
          </>;
        }}
        renderDayOverlay={(dayIso, rangeStartMin, hourHeightPx, scale) => (
          <>
            {preview?.date === dayIso && !drag.isDragging &&
              <span className="tempo-preview" style={{ top: minuteToOffsetPx(scale, preview.start) }}>{fmtClock(preview.start)}</span>}
            <SessionDragAvailabilityLayer
              map={availabilityMap}
              dayIso={dayIso}
              rangeStartMin={rangeStartMin}
              hourHeightPx={hourHeightPx}
              activeStartMin={drag.hoveredSlot?.date === dayIso ? drag.hoveredSlot.startMin : undefined}
            />
            <SessionStudentSlotHighlight
              dragState={drag.dragState}
              dayIso={dayIso}
              rangeStartMin={rangeStartMin}
              hourHeightPx={hourHeightPx}
            />
          </>
        )}
        isDragging={drag.isDragging}
        dropTargetEventId={drag.dropTargetEventId}
        dropTargetTone={drag.dropTargetTone}
        shouldIgnoreClick={drag.wasRecentlyDragged}
        scrollRef={gridScrollRef}
        emptyState={calendar && layer === 'appointments' ? {
          title: 'No timed appointments this week',
          body: 'Meetings and assessments appear here once they have a start time.',
        } : {
          title: who ? 'No sessions for this student this week' : 'No sessions scheduled this week',
          body: who
            ? 'Clear the student filter, pick another week, or plan a session on the grid.'
            : 'Click any time slot to plan a session, or use Log session to record one now.',
          action: who ? (
            <button type="button" className="btn btn-small" onClick={() => setWho('')}>
              Show all students
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-small" onClick={() => openNewPlan()}>
                <CalendarPlus size={15} strokeWidth={2.3} aria-hidden /> Plan session
              </button>
              {nextScheduled && <button type="button" className="link-btn" onClick={() => jumpToDate(nextScheduled)}>
                Next scheduled date · {fmtDowMD(nextScheduled)}
              </button>}
            </>
          ),
        }}
      />}

      <SessionDragAvailabilityLegend map={availabilityMap} hoveredSlot={drag.hoveredSlot} />
      <SessionStudentDragPreview dragState={drag.dragState} availabilityMap={availabilityMap} />

      {calendar && hasExtras && combined.showTherapy && (
        <button className="link-btn tempo-extras" aria-expanded={showExtras}
          onClick={() => setShowExtras(!showExtras)}>
          {showExtras ? 'Hide' : 'Show'} {[
            projection.weekendEvents.length ? 'weekend sessions (' + projection.weekendEvents.length + ')' : '',
            projection.undatedEvents.length ? 'undated records (' + projection.undatedEvents.length + ')' : '',
          ].filter(Boolean).join(' and ')}
        </button>
      )}
      {hasExtras && combined.showTherapy && (!calendar || showExtras) && (
        <section className="sw-extras" aria-label="Weekend and undated sessions" data-area="week_extras">
          {projection.weekendEvents.length > 0 && (
            <div className="sw-extras-group">
              <h3 className="sw-extras-head">Weekend sessions</h3>
              <ul className="sw-extras-list">
                {projection.weekendEvents.map((ev) => {
                  const primary = ev.actions?.[0];
                  return (
                    <li key={ev.id} className="sw-extra-row">
                      <button type="button" className="sw-extra-main peek-link" title="View session"
                        onClick={() => listPeek.show(projection.weekendEvents, ev)}>
                        <span className="sw-extra-date">{ev.extraDateLabel || fmtDowMD(ev.date)}</span>
                        <span className="sw-extra-who">{ev.participants.map((p) => p.name).join(', ') || ev.title}</span>
                        <span className="sw-extra-meta">
                          {[
                            typeof ev.startMin === 'number' ? fmtRange(ev.startMin, ev.durationMin ?? 30) : 'No time recorded',
                            ev.statusLabel,
                            ev.settingLabel,
                            ev.note,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </button>
                      {primary && (
                        <span className="sw-extra-actions">
                          <button
                            type="button"
                            className="btn btn-quiet btn-small"
                            data-event-id={ev.id}
                            onClick={() => handleOpenProjectedEvent(ev, primary.id)}
                          >
                            {primary.label}
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {projection.undatedEvents.length > 0 && (
            <div className="sw-extras-group">
              <h3 className="sw-extras-head">Undated records</h3>
              <ul className="sw-extras-list">
                {projection.undatedEvents.map((ev) => {
                  const primary = ev.actions?.[0];
                  return (
                    <li key={ev.id} className="sw-extra-row">
                      <button type="button" className="sw-extra-main peek-link" title="View session"
                        onClick={() => listPeek.show(projection.undatedEvents, ev)}>
                        <span className="sw-extra-date">{ev.extraDateLabel || 'No date'}</span>
                        <span className="sw-extra-who">{ev.participants.map((p) => p.name).join(', ') || ev.title}</span>
                        <span className="sw-extra-meta">
                          {[
                            typeof ev.startMin === 'number' ? fmtRange(ev.startMin, ev.durationMin ?? 30) : 'No time recorded',
                            ev.statusLabel,
                            ev.settingLabel,
                            ev.note,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </button>
                      {primary && (
                        <span className="sw-extra-actions">
                          <button
                            type="button"
                            className="btn btn-quiet btn-small"
                            data-event-id={ev.id}
                            onClick={() => handleOpenProjectedEvent(ev, primary.id)}
                          >
                            {primary.label}
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      </>}
      {!calendar && <div className="sw-workbench">
        <div className="sw-workbench-col">
          <section id="sw-tosee" className="tf-section" aria-labelledby="tf-tosee-title" data-area="to_see">
            <h2 id="tf-tosee-title" className="tf-h2">
              <IconChip icon={UsersRound} tone={weekDone ? 'success' : undefined} />
              {toSeeTitle}
              {wt.toSee.length > 0 && (
                <span className="tf-h2-note">
                  {wt.toSee.length} {wt.toSee.length === 1 ? 'student' : 'students'} · {sessionsLeft} {sessionsLeft === 1 ? 'session' : 'sessions'}{' '}
                  {isThisWeek ? 'left' : isPast ? 'not logged' : 'expected'}
                </span>
              )}
            </h2>
            {noSchool ? (
              <EmptyState pose="sleep" title={isThisWeek ? 'No school this week.' : 'No school that week.'}>
                {isThisWeek ? 'Enjoy the break. Sessions pick up again next week.' : 'Nobody was expected that week.'}
              </EmptyState>
            ) : viewExpected === 0 && !hasSchedule ? (
              <EmptyState title="No weekly schedule yet.">
                <p className="tf-setup-text">Set how often each student is seen in Caseload, and this list shows who is still to see each week.</p>
                <button type="button" className="btn" onClick={() => nav.go('caseload')}>
                  Open Caseload
                </button>
              </EmptyState>
            ) : viewExpected === 0 ? (
              <p className="tf-empty">{isThisWeek ? 'No sessions are expected this week.' : 'No sessions were expected that week.'}</p>
            ) : wt.toSee.length && !isThisWeek ? (
              <ul className="tf-tosee">
                {wt.toSee.map((s) => {
                  const total = weekCount.get(s.studentId) || s.left;
                  return (
                    <li key={s.studentId}>
                      <span className="tf-pick">
                        <span className="tf-name">{s.name}</span>
                        {bdayIds.has(s.studentId) && <BirthdayCake />}
                        <span className="tf-left">{isPast ? `${s.left} of ${total} not logged` : `${total} expected`}</span>
                      </span>
                      {isPast && (
                        <button
                          type="button"
                          className="btn btn-quiet btn-small tf-log"
                          title={`Log a session for ${s.name} on ${fmtDowMD(day)}`}
                          onClick={() => logSession({ studentIds: [s.studentId], date: day })}
                        >
                          Log{logOn}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : wt.toSee.length ? (
              <>
                <ul className="tf-tosee">
                  {wt.toSee.map((s) => {
                    const on = pickedNow.includes(s.studentId);
                    const total = weekCount.get(s.studentId) || s.left;
                    const isFresh = freshStudents.has(s.studentId);
                    return (
                      <li key={s.studentId} className={`${on ? 'on' : ''}${isFresh ? ' fresh' : ''}`}>
                        <label className="tf-pick">
                          <span className="tf-check-wrap">
                            <input
                              type="checkbox"
                              className="tf-check"
                              checked={on || isFresh}
                              onChange={() => togglePick(s.studentId)}
                              aria-label={`Pick ${s.name} for a group session`}
                            />
                            {isFresh && <Burst />}
                          </span>
                          <span className="tf-name">{s.name}</span>
                          {bdayIds.has(s.studentId) && <BirthdayCake />}
                          <span className="tf-left">
                            {s.left} of {total} left
                          </span>
                        </label>
                        <button
                          type="button"
                          className="btn btn-quiet btn-small tf-log"
                          onClick={() => logSession({ studentIds: [s.studentId], date: logDay })}
                        >
                          Log{logOn}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {pickedNow.length ? (
                  <div className="tf-pickbar" aria-live="polite">
                    <span className="tf-pickbar-text">{pickedNow.length === 1 ? '1 student picked' : `${pickedNow.length} students picked`}</span>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => setPicked(() => [])}>
                      <X size={15} strokeWidth={2.6} aria-hidden /> Clear
                    </button>
                    <button type="button" className="btn btn-primary" onClick={logPicked}>
                      {pickedNow.length > 1 && <Users size={17} strokeWidth={2.4} aria-hidden />}
                      {pickedNow.length > 1 ? `Log group of ${pickedNow.length}` : 'Log picked student'}
                      {logOn}
                    </button>
                  </div>
                ) : (
                  <p className="tf-hint">Press Log to see one student. For a group session, tick the boxes of two or more students.</p>
                )}
              </>
            ) : isThisWeek ? (
              <div className={`tf-allseen${celebrating ? ' is-fresh' : ''}`} role="status">
                <Mascot pose="celebrate" size={88} />
                <p>
                  <strong>Everyone's seen this week.</strong>
                  <span className="muted">{streak >= 2 ? streakLine(streak) : 'Great week. Nice work.'}</span>
                </p>
              </div>
            ) : (
              <p className="tf-empty">Every session was logged that week.</p>
            )}
          </section>
        </div>

        <SideColumn t={t} who={who} setWho={setWho} />
      </div>}

      {planDrawer && (
        <PlanSessionDrawer
          data={data}
          initial={planDrawer.plan}
          occurrence={planDrawer.occurrence && {
            label: [fmtDowMD(planDrawer.occurrence.date), fmtRange(planDrawer.plan.start, planDrawer.plan.minutes)].join(' · '),
            onLog: () => {
              setPlanDrawer(null);
              handleOpenProjectedEvent(planDrawer.occurrence!, 'log');
            },
            onDetails: () => {
              setPlanDrawer(null);
              trackSessionPeek('open');
              setSelectedEventId(planDrawer.occurrence!.id);
            },
          }}
          isNew={planDrawer.isNew}
          onSave={(p) => savePlan(p, planDrawer.isNew)}
          onDelete={planDrawer.isNew ? undefined : () => void deletePlan(planDrawer.plan)}
          onCancel={() => setPlanDrawer(null)}
        />
      )}

      {moveModal && (
        <SessionStudentMoveDialog
          data={data}
          source={moveModal.source}
          initialDestination={moveModal.initialDestination}
          returnFocusTo={moveModal.returnFocusTo}
          asOf={td}
          setData={setData}
          onMoved={(result) => {
            setSelectedEventId(null);
            setMoveBlockedMsg(null);
            track('feature', 'move_student', moveModal.initialDestination ? 'drag_confirm' : 'dialog');
            if (result.target?.planId && result.target?.date) {
              const targetEventId = `plan:${result.target.planId}:${result.target.date}`;
              requestAnimationFrame(() => {
                const escaped =
                  typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                    ? CSS.escape(targetEventId)
                    : targetEventId.replace(/"/g, '\\"');
                const targetBtn = document.querySelector<HTMLElement>(`.swg [data-event-id="${escaped}"]`);
                if (targetBtn && targetBtn.isConnected) targetBtn.focus({ preventScroll: true });
              });
            }
          }}
          onClose={() => setMoveModal(null)}
        />
      )}
      {occurrenceMove && (
        <SessionOccurrenceMoveDialog
          data={data}
          source={occurrenceMove.source}
          initialDestination={occurrenceMove.initialDestination}
          returnFocusTo={occurrenceMove.returnFocusTo}
          asOf={td}
          setData={setData}
          onMoved={(result) => { closeSearch(); finishOccurrenceMove(result.target); }}
          onClose={() => setOccurrenceMove(null)}
        />
      )}
    </div>
  );
}

/** Makeups listed before "Show all"; recent sessions listed per "Show more". */
const OWED_SHOWN = 5;
const RECENT_STEP = 8;

/** The right column beside the week and month views: makeups owed and recently logged sessions. */
function SideColumn({ t, who, setWho }: { t: TrackerResult; who: string; setWho: (id: string) => void }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const [range, setRange] = useState<Range>('2weeks');
  const owed = t.rows.filter((r) => r.owed > 0).sort((a, b) => b.owed - a.owed);
  const [allOwed, setAllOwed] = useState(false);

  const recent = useMemo(() => {
    const from = rangeStart(range);
    const inRange = from ? data.sessionLogs.filter((l) => l.date >= from) : data.sessionLogs;
    return toItems(inRange).filter((it) => !who || it.logs.some((l) => matchesPersonFilter(data, l.studentId, who)));
  }, [data, range, who]);
  const peek = useListPeek();
  const [recentLimit, setRecentLimit] = useState(RECENT_STEP);
  useEffect(() => setRecentLimit(RECENT_STEP), [range, who]);
  const recentDays = useMemo(() => {
    const out: { date: string; items: SessionItem[] }[] = [];
    for (const it of recent.slice(0, recentLimit)) {
      const last = out[out.length - 1];
      if (last && last.date === it.date) last.items.push(it);
      else out.push({ date: it.date, items: [it] });
    }
    return out;
  }, [recent, recentLimit]);

  return (
    <aside className="tf-side">
      {peek.panel}
      <section id="sw-makeups" className="tf-section" aria-labelledby="tf-owed-title" data-area="makeups">
        <h2 id="tf-owed-title" className="tf-h3">
          <IconChip icon={RotateCcw} small tone={owed.length ? 'warning' : undefined} />
          Makeups owed {owed.length > 0 && <span className="tf-count">{owed.reduce((n, r) => n + r.owed, 0)}</span>}
        </h2>
        {owed.length ? (
          <>
            <ul className="tf-plain">
              {(allOwed ? owed : owed.slice(0, OWED_SHOWN)).map((r) => (
                <li key={r.studentId}>
                  <span className="tf-name">{r.name}</span>
                  <span className="muted">{r.owed} owed</span>
                  <button type="button" className="btn btn-quiet btn-small tf-log" onClick={() => logSession({ studentIds: [r.studentId], attendance: 'Makeup' })}>
                    Log makeup
                  </button>
                </li>
              ))}
            </ul>
            {owed.length > OWED_SHOWN && (
              <button type="button" className="btn btn-quiet btn-small tf-more" aria-expanded={allOwed} onClick={() => setAllOwed((v) => !v)}>
                {allOwed ? 'Show fewer' : `Show all (${owed.length})`}
              </button>
            )}
          </>
        ) : (
          <p className="tf-empty small">Nobody is owed a makeup. All caught up.</p>
        )}
      </section>

      <section id="sw-recent" className="tf-section" aria-labelledby="tf-recent-title" data-area="recent">
        <h2 id="tf-recent-title" className="tf-h3">
          <IconChip icon={History} small />
          Recently logged
        </h2>
        <div className="tf-filters">
          <Select className="filter" value={who} options={sessionPersonOptions(data)} onCommit={setWho} placeholder="All students" />
          <Select className="filter" value={range} options={RANGE_OPTS} onCommit={(v) => setRange((v || 'all') as Range)} />
        </div>
        {recentDays.length === 0 && (
          <p className="tf-empty small">
            {data.sessionLogs.length ? 'No sessions in this range.' : 'No sessions yet. They show up here as you log them.'}
          </p>
        )}
        {recentDays.map((d) => (
          <div key={d.date} className="tf-recent-day">
            <div className="tf-recent-date">{d.date ? fmtDowMD(d.date) : 'No date'}</div>
            {d.items.map((it) => (
              <RecentRow key={it.key} item={it} onOpen={() => peek.openLog(it.logs[0])} />
            ))}
          </div>
        ))}
        {recent.length > recentLimit && (
          <button type="button" className="btn btn-quiet btn-small tf-more" onClick={() => setRecentLimit((n) => n + RECENT_STEP)}>
            Show more ({recent.length - recentLimit})
          </button>
        )}
      </section>
    </aside>
  );
}

/** A school day in the month grid: students seen (named) and absent, from that day's logs (weekend logs fold into Friday). */
interface MonthDay {
  iso: string;
  seen: number;
  absent: number;
  names: string[];
  /** "Sat" / "Sun" when weekend sessions are folded into this Friday. */
  weekend: string[];
}

const NAMES_SHOWN = 3;

/** Month calendar of school days (Mon–Fri); a picked day lists its sessions below. */
function MonthView({ t, who, setWho, back }: { t: TrackerResult; who: string; setWho: (id: string) => void; back: Back | null }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const now = today();
  const td = toISO(now);
  /** Today, when it is a weekday the grid shows; otherwise nothing is picked. */
  const todayPick = now.getDay() % 6 ? td : '';
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const [month, setMonth] = useState(back?.month.month ?? thisMonth);
  const [day, setDay] = useState(() => {
    if (!back) return todayPick;
    const { landed, month: m } = back;
    return landed.slice(0, 7) === toISO(m.month).slice(0, 7) ? landed : m.day;
  });
  useEffect(() => {
    place.month = { month, day };
  });
  const isThisMonth = month.getTime() === thisMonth.getTime();

  const go = (m: Date) => {
    setMonth(m);
    setDay(m.getTime() === thisMonth.getTime() ? todayPick : '');
  };
  const daySection = useRef<HTMLElement>(null);
  /** Pick a day and bring its sessions into view under the grid. */
  const pickDay = (iso: string) => {
    setDay(iso);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => daySection.current?.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'start' }));
  };

  /** Mondays of every week that has a weekday in the month. */
  const mondays = useMemo(() => {
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const out: string[] = [];
    for (let d = mondayOf(month); d <= last; d = addDays(d, 7)) {
      // Keep a week whose Saturday or Sunday falls in the month: its weekend sessions show on that Friday.
      if (addDays(d, 6) >= month) out.push(toISO(d));
    }
    return out;
  }, [month]);
  const from = mondays[0];
  const to = addDaysISO(mondays[mondays.length - 1], 6);

  const items = useMemo(
    () => toItems(data.sessionLogs.filter((l) => l.date >= from && l.date <= to)),
    [data.sessionLogs, from, to],
  );
  const fresh = useFreshKeys(items.map((it) => it.key), from, back?.keys);
  const days = useMemo(() => {
    const names = new Map<string, string>();
    const out = new Map<string, MonthDay>();
    for (const it of items) {
      for (const l of it.logs) {
        if (!l.studentId) continue;
        const key = schoolDay(l.date);
        const d = out.get(key) ?? { iso: key, seen: 0, absent: 0, names: [], weekend: [] };
        if (counts(l)) {
          d.seen++;
          let name = names.get(l.studentId);
          if (name === undefined) {
            name = sessionPersonLabel(data, l.studentId, true);
            names.set(l.studentId, name);
          }
          if (name && !d.names.includes(name)) d.names.push(name);
        } else d.absent++;
        const wk = weekendTag(l.date);
        if (wk && !d.weekend.includes(wk)) d.weekend = ['Sat', 'Sun'].filter((x) => x === wk || d.weekend.includes(x));
        out.set(key, d);
      }
    }
    return out;
  }, [items, data]);
  const weekType = useMemo(() => new Map(t.weeks.map((w) => [w.monday, w.type])), [t.weeks]);
  const hasFrequencies = t.rows.some((r) => r.weekExpected > 0 || r.sessions);

  const dayItems = day ? items.filter((it) => schoolDay(it.date) === day) : [];
  const picked = day ? days.get(day) : undefined;
  const title = `${MONTH_NAMES[month.getMonth()]} ${month.getFullYear()}`;

  return (
    <div className="tf">
      <div className="tf-body">
        <div className="tf-main">
          <section className="tf-section" aria-labelledby="mv-title" data-area="month">
            <div className="mv-head">
              <h2 id="mv-title" className="tf-h2" aria-live="polite">
                {title}
              </h2>
              <div className="mv-nav">
                <button type="button" className="btn btn-quiet btn-small" disabled={isThisMonth} onClick={() => go(thisMonth)}>
                  This month
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Previous month"
                  title="Previous month"
                  onClick={() => go(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                >
                  <ChevronLeft size={18} strokeWidth={2.4} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Next month"
                  title="Next month"
                  onClick={() => go(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
                >
                  <ChevronRight size={18} strokeWidth={2.4} aria-hidden />
                </button>
              </div>
            </div>

            <div className="mv-grid" role="grid" aria-labelledby="mv-title">
              <div className="mv-row mv-dows" role="row">
                {DOW_SHORT.slice(1, 6).map((d) => (
                  <span key={d} role="columnheader">
                    {d}
                  </span>
                ))}
              </div>
              {mondays.map((mon) => {
                const type = weekType.get(mon);
                const quiet = type === 'No School' || type === 'Indirect';
                return (
                  <div key={mon} role="row" className={`mv-row mv-week${quiet ? ' quiet' : ''}`}>
                    {Array.from({ length: 5 }, (_, i) => {
                      const iso = addDaysISO(mon, i);
                      const date = parseISO(iso)!;
                      const out = date.getMonth() !== month.getMonth();
                      const d = days.get(iso);
                      const extra = d ? d.names.length - NAMES_SHOWN : 0;
                      const label = [
                        fmtDowMD(iso),
                        d ? tallyText(d) : '',
                        d?.weekend.length ? `includes ${d.weekend.join(' and ')}` : '',
                        quiet && i === 0 ? `${type} week` : '',
                      ]
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <button
                          key={iso}
                          type="button"
                          role="gridcell"
                          aria-selected={iso === day}
                          aria-label={label}
                          className={`mv-day${out ? ' out' : ''}${iso === td ? ' today' : ''}${iso === day ? ' on' : ''}`}
                          onClick={() => pickDay(iso)}
                        >
                          <span className="mv-day-top">
                            <span className="mv-num">{date.getDate()}</span>
                            {quiet && i === 0 && <span className="mv-tag">{type === 'No School' ? 'No school' : 'Indirect'}</span>}
                            {d && d.weekend.length > 0 && <span className="mv-tag mv-wknd">+{d.weekend.join('/')}</span>}
                          </span>
                          {d && d.seen > 0 && <span className="mv-count">{d.seen} seen</span>}
                          {d && d.names.length > 0 && (
                            <span className="mv-names">
                              {d.names.slice(0, NAMES_SHOWN).map((n) => (
                                <span key={n}>{n}</span>
                              ))}
                              {extra > 0 && <span className="mv-more">+{extra}</span>}
                            </span>
                          )}
                          {d && d.absent > 0 && <span className="mv-missed">{d.absent} absent</span>}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>

          <section ref={daySection} className="tf-section mv-day-section" aria-labelledby="mv-day-title" data-area="day">
            {day ? (
              <>
                <h2 id="mv-day-title" className="tf-h2">
                  <IconChip icon={CalendarDays} />
                  {day === td ? 'Today' : DOW_LONG[parseISO(day)!.getDay()]}
                  <span className="tf-h2-note">
                    {[fmtDowMD(day), picked ? tallyText(picked) : ''].filter(Boolean).join(' · ')}
                  </span>
                </h2>
                <DayAgenda
                  iso={day}
                  items={dayItems}
                  fresh={fresh}
                  hasFrequencies={hasFrequencies}
                  empty={<p className="tf-empty">{day > td ? 'Nothing logged for this day yet.' : 'Nothing logged on this day.'}</p>}
                />
                <button
                  type="button"
                  className="btn btn-quiet btn-small mv-log"
                  onClick={() => logSession({ studentIds: [], date: day })}
                >
                  <Plus size={16} strokeWidth={2.6} aria-hidden /> Log a session on {fmtDowMD(day)}
                </button>
              </>
            ) : (
              <p id="mv-day-title" className="tf-empty">
                Pick a day to see its sessions.
              </p>
            )}
          </section>
        </div>

        <SideColumn t={t} who={who} setWho={setWho} />
      </div>
    </div>
  );
}

/** Short names for a session's students: "Maya L., Jayden B." for groups, the full name alone. */
function useWho(item: SessionItem) {
  const { data } = useStore();
  const group = item.logs.length > 1;
  const short = (id: string) => sessionPersonLabel(data, id, group) || '(no student)';
  return { group, short, names: item.logs.map((l) => short(l.studentId)).join(', ') };
}

/** "Maya L., Theo N." for a plan's students. */
function planNames(data: AppData, studentIds: readonly string[]): string {
  return (
    studentIds
      .map((id) => data.students.find((s) => s.id === id))
      .filter((s) => !!s)
      .map((s) => listShortName(data, s))
      .join(', ') || '(no students)'
  );
}

/** A day's sessions in Month view: planned occurrences with remaining unlogged students (by exact plannedOccurrence), then logged ones. */
function DayAgenda({
  iso,
  items,
  fresh,
  hasFrequencies,
  empty,
}: {
  iso: string;
  items: SessionItem[];
  fresh: Set<string>;
  hasFrequencies: boolean;
  /** Shown when nothing is logged that day. */
  empty: ReactNode;
}) {
  const { data } = useStore();
  const peek = useListPeek();
  const plans = weekdayOf(iso) ? plansOn(data, iso) : [];
  const open = plans
    .map((plan) => ({ plan, remaining: remainingPlanStudents(data, plan, iso) }))
    .filter((entry) => entry.remaining.length > 0);
  return (
    <>
      {peek.panel}
      <PlannedList iso={iso} plans={open} hasFrequencies={hasFrequencies} />
      {items.length > 0 && open.length > 0 && <h3 className="tf-planned-h">Logged</h3>}
      {items.length ? (
        <ul className="tf-done-list">
          {items.map((it) => (
            <li key={it.key}>
              <DoneRow item={it} fresh={fresh.has(it.key)} onOpen={() => peek.openLog(it.logs[0])} />
            </li>
          ))}
        </ul>
      ) : (
        // Planned sessions waiting today or later already say that nothing is logged yet.
        (open.length === 0 || iso < todayISO()) && empty
      )}
    </>
  );
}

/**
 * The day's planned sessions not yet fully logged: Log prefills only the remaining unlogged students,
 * date, setting, minutes, and exact plannedOccurrence. Schedule clashes show as amber notes and never block logging.
 */
function PlannedList({
  iso,
  plans,
  hasFrequencies,
}: {
  iso: string;
  plans: { plan: PlannedSession; remaining: string[] }[];
  hasFrequencies: boolean;
}) {
  const { data } = useStore();
  const logSession = useLogSession();
  const nav = useNav();
  const peek = useListPeek();
  const wd = weekdayOf(iso);
  if (!plans.length) {
    if (!wd || data.plannedSessions.length || !hasFrequencies) return null;
    return (
      <p className="tf-plan-empty" data-area="planned">
        <button type="button" className="link-btn" onClick={() => nav.go('availability')}>
          Plan sessions in Availability
        </button>
      </p>
    );
  }
  return (
    <div className="tf-planned" data-area="planned">
      {peek.panel}
      <h3 className="tf-planned-h">Planned</h3>
      <ul className="tf-plan-list">
        {plans.map(({ plan: p, remaining }) => {
          const partial = remaining.length < p.studentIds.length;
          const names = planNames(data, remaining);
          const warn = conflictLines(data, planConflicts(data, p, wd!, iso));
          return (
            <li key={p.id} className="tf-plan">
              <span className="tf-plan-time">{fmtRange(p.start, p.minutes)}</span>
              <button type="button" className="tf-plan-who peek-link"
                onClick={() => peek.open(iso, e => e.id === `plan:${p.id}:${iso}`)}>
                {names}
                {partial && ` (${remaining.length} of ${p.studentIds.length} left)`}
              </button>
              <span className="tf-plan-meta">{effectivePlanSetting(p)}</span>
              <button
                type="button"
                className="btn btn-quiet btn-small tf-log"
                title={`Log ${names} on ${fmtDowMD(iso)}`}
                onClick={() => logSession(plannedOpenRequest(p, iso, { studentIds: remaining }))}
              >
                {partial ? 'Log remaining' : 'Log'}
              </button>
              {warn.length > 0 && (
                <p className="tf-plan-warn">
                  <AlertTriangle size={14} strokeWidth={2.4} aria-hidden />
                  <span>{warn.join(' · ')}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A logged session in the day list: checked off and quiet; opens a read-only peek. */
function DoneRow({ item, fresh, onOpen }: { item: SessionItem; fresh: boolean; onOpen: () => void }) {
  const { data } = useStore();
  const { group, short } = useWho(item);
  const first = item.logs[0];
  const missed = item.logs.every((l) => !counts(l));
  const { absent } = tally(item.logs);
  const wknd = weekendTag(item.date);
  const meta = [
    wknd ? `${wknd} ${fmtMD(item.date)}` : '',
    group ? `Group of ${item.logs.length}` : first.attendance !== 'Present' ? first.attendance : '',
    group && absent > 0 && !missed ? `${absent} absent` : '',
    first.setting && !(group && first.setting === 'Group') ? first.setting : '',
    first.minutes !== null ? `${first.minutes} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <button type="button" className={`tf-done${fresh ? ' fresh' : ''}${missed ? ' missed' : ''}`} onClick={onOpen} title="View session">
      <span className="tf-done-mark" aria-hidden>
        {missed ? <X size={15} strokeWidth={3} /> : <Check size={16} strokeWidth={3.2} />}
        {fresh && <Burst />}
      </span>
      <span className="tf-done-who">
        {item.logs.map((l, i) => (
          <Fragment key={l.id}>
            {i > 0 && ', '}
            {group && !missed && !counts(l) ? (
              <span className="tf-done-absent">
                {short(l.studentId)}
                <span className="tf-sr"> ({l.attendance || 'absent'})</span>
              </span>
            ) : (
              short(l.studentId)
            )}
            {isBirthday(findPerson(data, l.studentId)?.rec.dob ?? '', item.date) && <BirthdayCake />}
          </Fragment>
        ))}
      </span>
      <span className="tf-done-meta">{meta}</span>
    </button>
  );
}

/** The confetti around a check that was just logged. */
function Burst() {
  return (
    <span className="tf-burst" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function RecentRow({ item, onOpen }: { item: SessionItem; onOpen: () => void }) {
  const { data } = useStore();
  const { group, short, names } = useWho(item);
  const first = item.logs[0];
  const goalText = (l: SessionLog) =>
    l.goals
      .filter((g) => g.score || g.level || g.position || g.rating || g.support)
      .map((g) => {
        const goal = data.goals.find((x) => x.id === g.goalId);
        return [`${goal ? goal.nickname || goal.goal : 'goal'} ${scoreLabel(g.score)}`.trim(), levelText(g)].filter(Boolean).join(', ');
      })
      .join(' · ');
  const meta = [group ? '' : first.attendance, first.setting, first.minutes !== null ? `${first.minutes} min` : '']
    .filter(Boolean)
    .join(' · ');
  const billed = item.logs.every((l) => l.billed);

  return (
    <button type="button" className="tf-recent" onClick={onOpen} title="View session">
      <span className="tf-recent-main">
        <span className="tf-recent-who">{names}</span>
        {billed && <span className="tf-billed">Billed</span>}
      </span>
      <span className="tf-recent-meta">{meta}</span>
      {first.groupNotes && <span className="tf-recent-detail">Group: “{first.groupNotes}”</span>}
      {item.logs.map((l) => {
        const gt = goalText(l);
        const absent = l.attendance && l.attendance !== 'Present' && l.attendance !== 'Makeup';
        const line = [group && absent ? l.attendance : '', gt, l.notes ? `“${l.notes}”` : ''].filter(Boolean).join(' · ');
        return line ? (
          <span key={l.id} className="tf-recent-detail">
            {group ? `${short(l.studentId)}: ${line}` : line}
          </span>
        ) : null;
      })}
    </button>
  );
}
