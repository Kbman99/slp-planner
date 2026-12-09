import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, CalendarDays, History, Pencil, Plus, RotateCcw, Users, UsersRound, X } from 'lucide-react';
import { DataTable, type Column } from '../components/DataTable';
import { IconChip, Page, Stat } from '../components/Page';
import { useLogSession } from '../components/LogSession';
import { Select, toOpts, type Opt } from '../components/cells';
import { Confetti } from '../components/Confetti';
import { EmptyState, Mascot } from '../components/Mascot';
import { emptyGoalScore, newSessionLog } from '../lib/defaults';
import { MONTH_NAMES, addDays, addDaysISO, fmtDowMD, fmtMD, mondayOf, parseISO, toISO, today, todayISO } from '../lib/dates';
import { fullName, personName, studentOptions } from '../lib/people';
import { computeTracker, weekStreak, type TrackerResult } from '../lib/tracker';
import { streakLine } from '../lib/pip';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { track } from '../lib/telemetry';
import {
  ATTENDANCE_OPTIONS,
  LEVEL_OPTIONS,
  RATING_OPTIONS,
  SETTING_OPTIONS,
  SUPPORT_OPTIONS,
  type AppData,
  type GoalScore,
  type SessionLog,
} from '../lib/types';

const SLOTS = ['A', 'B', 'C'] as const;

/** Active students first, then dismissed ones. */
function studentOpts(data: AppData): Opt[] {
  const all = studentOptions(data, true);
  const active = new Set(studentOptions(data, false).map((o) => o.value));
  return [...all.filter((o) => active.has(o.value)), ...all.filter((o) => !active.has(o.value))];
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
  return data.goals
    .filter((g) => g.studentId === log.studentId)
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
      header: 'Goal',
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
      header: '%',
      kind: 'text',
      group,
      width: 70,
      get: (r) => r.goals[slot]?.score ?? '',
      set: (v: string, r) => setSlot(r, slot, { score: v }),
    },
    field('level', 'Level', LEVEL_OPTIONS, 110),
    field('rating', 'Rating', RATING_OPTIONS, 120),
    field('support', 'Support', SUPPORT_OPTIONS, 100),
  ];
}

function columns(data: AppData, edit: (id: string) => void): Column<SessionLog>[] {
  const name = (r: SessionLog) => personName(data, r.studentId);
  return [
    {
      key: 'edit',
      header: '',
      kind: 'computed',
      width: 70,
      render: (r) => (
        <button type="button" className="btn btn-small" title="Open in the session form" onClick={() => edit(r.id)}>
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
      width: 170,
      sticky: true,
      options: studentOpts(data),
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
    { key: 'attendance', header: 'Attendance', kind: 'select', width: 140, options: toOpts(ATTENDANCE_OPTIONS) },
    { key: 'setting', header: 'Setting', kind: 'select', width: 110, options: toOpts(SETTING_OPTIONS) },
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
          <button type="button" className="btn btn-small" onClick={() => edit(r.id)}>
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

type View = 'week' | 'month' | 'table';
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
const counts = (l: SessionLog) => !!l.studentId && (l.attendance === 'Present' || l.attendance === 'Makeup' || l.setting === 'Evaluation');

export default function SessionLogs() {
  const { data, add, patch, remove } = useStore();
  const logSession = useLogSession();
  const [view, setView] = useState<View>('week');
  const [who, setWho] = useState('');
  const opts = studentOpts(data);

  const now = today();
  const monday = mondayOf(now);
  const t = useMemo(() => computeTracker(data, today()), [data]);
  const weekExpected = t.rows.reduce((n, r) => n + r.weekExpected, 0);
  const weekLogged = t.rows.reduce((n, r) => n + Math.min(r.weekLogged, r.weekExpected), 0);
  const owed = t.rows.reduce((n, r) => n + Math.max(r.owed, 0), 0);
  const unbilled = data.sessionLogs.filter((l) => !l.billed && counts(l)).length;
  const weekNote = t.weekType && t.weekType !== 'Direct' ? ` · ${t.weekType} week` : '';

  // The week's milestone: the last student still to see gets logged while the page is open. Plays once.
  const toSeeCount = t.toSee.length;
  const prevToSee = useRef(toSeeCount);
  const [milestone, setMilestone] = useState<'none' | 'playing' | 'done'>('none');
  useEffect(() => {
    const finished = prevToSee.current > 0 && toSeeCount === 0 && (t.weekType === 'Direct' || t.weekType === 'Indirect');
    prevToSee.current = toSeeCount;
    if (finished && milestone === 'none') setMilestone('playing');
  }, [toSeeCount]);
  return (
    <Page
      title="Sessions"
      subtitle={`${weekLabel(monday)} · Today is ${DOW_LONG[now.getDay()]}, ${MONTH_SHORT[now.getMonth()]} ${now.getDate()}${weekNote}`}
      stats={
        <>
          {weekExpected > 0 && <Stat value={`${weekLogged} of ${weekExpected}`} label="sessions logged this week" />}
          <Stat value={owed} label={owed === 1 ? 'makeup owed' : 'makeups owed'} tone={owed ? 'warning' : undefined} />
          <Stat value={unbilled} label="not billed" />
        </>
      }
      actions={
        <>
          <div className="seg" role="tablist" aria-label="View">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'week'}
              className={view === 'week' ? 'on' : ''}
              onClick={() => (setView('week'), track('feature', 'view', 'sessions', 'week'))}
            >
              This week
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'month'}
              className={view === 'month' ? 'on' : ''}
              onClick={() => (setView('month'), track('feature', 'view', 'sessions', 'month'))}
            >
              Month
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'table'}
              className={view === 'table' ? 'on' : ''}
              onClick={() => (setView('table'), track('feature', 'view', 'sessions', 'table'))}
            >
              Table
            </button>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => logSession({ studentIds: who ? [who] : [] })}>
            <Plus size={18} strokeWidth={2.6} aria-hidden /> Log session
          </button>
        </>
      }
    >
      {milestone === 'playing' && <Confetti onDone={() => setMilestone('done')} />}
      {view === 'week' ? (
        <WeekView t={t} who={who} setWho={setWho} celebrating={milestone !== 'none'} />
      ) : view === 'month' ? (
        <MonthView t={t} who={who} setWho={setWho} />
      ) : (
        <DataTable
          rows={who ? data.sessionLogs.filter((l) => l.studentId === who) : data.sessionLogs}
          columns={columns(data, (logId) => logSession({ logId }))}
          onPatch={(id, p) => patch('sessionLogs', id, p)}
          onAdd={() => add('sessionLogs', { ...newSessionLog(), studentId: who })}
          addLabel="Blank row"
          addPlain
          onDelete={(r) => remove('sessionLogs', r.id, deletedLabel('session', personName(data, r.studentId)))}
          defaultSort={{ key: 'date', dir: -1 }}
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
    const key = l.groupId || l.id;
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
 * Session keys that appeared since the page opened, so a just-logged session gets its check moment.
 * Changing `scope` (the range the keys come from) starts over, so paging to another month is not "fresh".
 */
function useFreshKeys(keys: string[], scope = ''): Set<string> {
  const seen = useRef<{ scope: string; keys: Set<string> } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const sig = keys.join('|');
  useEffect(() => {
    if (!seen.current || seen.current.scope !== scope) {
      if (seen.current) setFresh(new Set());
      seen.current = { scope, keys: new Set(keys) };
      return;
    }
    const added = keys.filter((k) => !seen.current!.keys.has(k));
    if (!added.length) return;
    added.forEach((k) => seen.current!.keys.add(k));
    setFresh(new Set(added));
    const timer = window.setTimeout(() => setFresh(new Set()), 1600);
    return () => window.clearTimeout(timer);
  }, [sig, scope]);
  return fresh;
}

function WeekView({ t, who, setWho, celebrating }: { t: TrackerResult; who: string; setWho: (id: string) => void; celebrating: boolean }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const [picked, setPicked] = useState<string[]>([]);
  const td = todayISO();
  const [day, setDay] = useState(td);

  const weekCount = new Map(t.rows.map((r) => [r.studentId, r.weekExpected]));
  const toSeeIds = new Set(t.toSee.map((s) => s.studentId));
  const pickedNow = picked.filter((id) => toSeeIds.has(id));
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const logPicked = () => {
    logSession({ studentIds: pickedNow });
    setPicked([]);
  };

  const monday = toISO(mondayOf(today()));
  const week = useMemo(() => Array.from({ length: 5 }, (_, i) => addDaysISO(monday, i)), [monday]);
  const weekItems = useMemo(
    () => toItems(data.sessionLogs.filter((l) => l.date >= week[0] && l.date <= week[4])),
    [data.sessionLogs, week],
  );
  const dayItems = weekItems.filter((it) => it.date === day);
  const fresh = useFreshKeys(weekItems.map((it) => it.key));
  const freshStudents = new Set(weekItems.filter((it) => fresh.has(it.key)).flatMap((it) => it.logs.map((l) => l.studentId)));

  const dayTitle = day === td ? 'Today' : DOW_LONG[parseISO(day)!.getDay()];
  const weekDone = t.weekType !== 'No School' && t.toSee.length === 0;
  const streak = useMemo(() => (weekDone ? weekStreak(data, today()) : 0), [weekDone, data]);
  const sessionsLeft = t.toSee.reduce((n, s) => n + s.left, 0);

  return (
    <div className="tf">
      <ol className="tf-days" aria-label="This week">
        {week.map((iso) => {
          const d = parseISO(iso)!;
          const n = weekItems.filter((it) => it.date === iso).reduce((sum, it) => sum + it.logs.filter((l) => l.studentId).length, 0);
          return (
            <li key={iso}>
              <button
                type="button"
                className={`tf-day${iso === day ? ' on' : ''}${iso === td ? ' today' : ''}${n ? ' has' : ''}${weekDone && n ? ' complete' : ''}`}
                aria-pressed={iso === day}
                onClick={() => setDay(iso)}
              >
                <span className="tf-day-name">
                  {DOW_SHORT[d.getDay()]} <span className="tf-day-date">{fmtMD(iso)}</span>
                </span>
                <span className="tf-day-meta">
                  {iso === td ? 'Today · ' : ''}
                  {n ? `${n} session${n === 1 ? '' : 's'}` : iso > td ? 'Coming up' : 'None logged'}
                </span>
                <span className="tf-day-mark" aria-hidden>
                  {weekDone && n > 0 && <Check size={14} strokeWidth={3.2} />}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="tf-body">
        <div className="tf-main">
          <section className="tf-section" aria-labelledby="tf-day-title" data-area="day">
            <h2 id="tf-day-title" className="tf-h2">
              <IconChip icon={CalendarDays} />
              {dayTitle}
              <span className="tf-h2-note">{fmtDowMD(day)}</span>
            </h2>
            {dayItems.length ? (
              <ul className="tf-done-list">
                {dayItems.map((it) => (
                  <li key={it.key}>
                    <DoneRow item={it} fresh={fresh.has(it.key)} onOpen={() => logSession({ logId: it.logs[0].id })} />
                  </li>
                ))}
              </ul>
            ) : day === td && weekItems.length === 0 && t.toSee.length > 0 ? (
              <EmptyState title="Nothing logged yet this week.">
                Tick a student under Still to see, or press Log session, and it shows up here.
              </EmptyState>
            ) : (
              <p className="tf-empty">
                {day > td ? 'Nothing logged for this day yet.' : day === td ? 'Nothing logged yet today. Sessions you log show up here.' : 'Nothing logged on this day.'}
              </p>
            )}
          </section>

          <section className="tf-section" aria-labelledby="tf-tosee-title" data-area="to_see">
            <h2 id="tf-tosee-title" className="tf-h2">
              <IconChip icon={UsersRound} tone={weekDone ? 'success' : undefined} />
              Still to see this week
              {t.toSee.length > 0 && (
                <span className="tf-h2-note">
                  {sessionsLeft} {sessionsLeft === 1 ? 'session' : 'sessions'} · {t.toSee.length} {t.toSee.length === 1 ? 'student' : 'students'}
                </span>
              )}
            </h2>
            {t.weekType === 'No School' ? (
              <EmptyState pose="sleep" title="No school this week.">
                Enjoy the break. Sessions pick up again next week.
              </EmptyState>
            ) : t.toSee.length ? (
              <>
                <ul className="tf-tosee">
                  {t.toSee.map((s) => {
                    const on = pickedNow.includes(s.studentId);
                    const total = weekCount.get(s.studentId) || s.left;
                    return (
                      <li key={s.studentId} className={`${on ? 'on' : ''}${freshStudents.has(s.studentId) ? ' fresh' : ''}`}>
                        <label className="tf-pick">
                          <span className="tf-check-wrap">
                            <input
                              type="checkbox"
                              className="tf-check"
                              checked={on || freshStudents.has(s.studentId)}
                              onChange={() => togglePick(s.studentId)}
                            />
                            {freshStudents.has(s.studentId) && <Burst />}
                          </span>
                          <span className="tf-name">{s.name}</span>
                          <span className="tf-left">
                            {s.left} of {total} left
                          </span>
                        </label>
                        <button type="button" className="btn btn-quiet btn-small tf-log" onClick={() => logSession({ studentIds: [s.studentId] })}>
                          Log
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {pickedNow.length ? (
                  <div className="tf-pickbar" aria-live="polite">
                    <span className="tf-pickbar-text">{pickedNow.length === 1 ? '1 student picked' : `${pickedNow.length} students picked`}</span>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => setPicked([])}>
                      <X size={15} strokeWidth={2.6} aria-hidden /> Clear
                    </button>
                    <button type="button" className="btn btn-primary" onClick={logPicked}>
                      {pickedNow.length > 1 && <Users size={17} strokeWidth={2.4} aria-hidden />}
                      {pickedNow.length > 1 ? 'Log group session' : 'Log session'}
                    </button>
                  </div>
                ) : (
                  <p className="tf-hint">Tick two or more students to log a group session.</p>
                )}
              </>
            ) : (
              <div className={`tf-allseen${celebrating ? ' is-fresh' : ''}`} role="status">
                <Mascot pose="celebrate" size={88} />
                <p>
                  <strong>Everyone's seen this week.</strong>
                  <span className="muted">{streak >= 2 ? streakLine(streak) : 'Great week. Nice work.'}</span>
                </p>
              </div>
            )}
          </section>
        </div>

        <SideColumn t={t} who={who} setWho={setWho} />
      </div>
    </div>
  );
}

/** The right column beside the week and month views: makeups owed and recently logged sessions. */
function SideColumn({ t, who, setWho }: { t: TrackerResult; who: string; setWho: (id: string) => void }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const [range, setRange] = useState<Range>('2weeks');
  const owed = t.rows.filter((r) => r.owed > 0).sort((a, b) => b.owed - a.owed);

  const recent = useMemo(() => {
    const from = rangeStart(range);
    const inRange = from ? data.sessionLogs.filter((l) => l.date >= from) : data.sessionLogs;
    return toItems(inRange).filter((it) => !who || it.logs.some((l) => l.studentId === who));
  }, [data.sessionLogs, range, who]);
  const recentDays = useMemo(() => {
    const out: { date: string; items: SessionItem[] }[] = [];
    for (const it of recent) {
      const last = out[out.length - 1];
      if (last && last.date === it.date) last.items.push(it);
      else out.push({ date: it.date, items: [it] });
    }
    return out;
  }, [recent]);

  return (
    <aside className="tf-side">
      <section className="tf-section" aria-labelledby="tf-owed-title" data-area="makeups">
        <h2 id="tf-owed-title" className="tf-h3">
          <IconChip icon={RotateCcw} small tone={owed.length ? 'warning' : undefined} />
          Makeups owed {owed.length > 0 && <span className="tf-count">{owed.reduce((n, r) => n + r.owed, 0)}</span>}
        </h2>
        {owed.length ? (
          <ul className="tf-plain">
            {owed.map((r) => (
              <li key={r.studentId}>
                <span className="tf-name">{r.name}</span>
                <span className="muted">{r.owed} owed</span>
                <button type="button" className="btn btn-quiet btn-small tf-log" onClick={() => logSession({ studentIds: [r.studentId], attendance: 'Makeup' })}>
                  Log makeup
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tf-empty small">Nobody is owed a makeup. All caught up.</p>
        )}
      </section>

      <section className="tf-section" aria-labelledby="tf-recent-title" data-area="recent">
        <h2 id="tf-recent-title" className="tf-h3">
          <IconChip icon={History} small />
          Recently logged
        </h2>
        <div className="tf-filters">
          <Select className="filter" value={who} options={studentOpts(data)} onCommit={setWho} placeholder="All students" />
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
              <RecentRow key={it.key} item={it} onOpen={() => logSession({ logId: it.logs[0].id })} />
            ))}
          </div>
        ))}
      </section>
    </aside>
  );
}

/** A day in the month grid: sessions received (named) and missed, from that day's logs. */
interface MonthDay {
  iso: string;
  logged: number;
  missed: number;
  names: string[];
}

const NAMES_SHOWN = 3;

/** Month calendar of school days (Mon–Fri); a picked day lists its sessions below. */
function MonthView({ t, who, setWho }: { t: TrackerResult; who: string; setWho: (id: string) => void }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const now = today();
  const td = toISO(now);
  /** Today, when it is a weekday the grid shows; otherwise nothing is picked. */
  const todayPick = now.getDay() % 6 ? td : '';
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const [month, setMonth] = useState(thisMonth);
  const [day, setDay] = useState(todayPick);
  const isThisMonth = month.getTime() === thisMonth.getTime();

  const go = (m: Date) => {
    setMonth(m);
    setDay(m.getTime() === thisMonth.getTime() ? todayPick : '');
  };

  /** Mondays of every week that has a weekday in the month. */
  const mondays = useMemo(() => {
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const out: string[] = [];
    for (let d = mondayOf(month); d <= last; d = addDays(d, 7)) {
      // A month starting on a weekend: skip the week before it.
      if (addDays(d, 4) >= month) out.push(toISO(d));
    }
    return out;
  }, [month]);
  const from = mondays[0];
  const to = addDaysISO(mondays[mondays.length - 1], 4);

  const items = useMemo(
    () => toItems(data.sessionLogs.filter((l) => l.date >= from && l.date <= to)),
    [data.sessionLogs, from, to],
  );
  const fresh = useFreshKeys(items.map((it) => it.key), from);
  const days = useMemo(() => {
    const short = new Map(data.students.map((s) => [s.id, `${s.firstName} ${s.lastName.charAt(0)}.`]));
    const out = new Map<string, MonthDay>();
    for (const it of items) {
      for (const l of it.logs) {
        if (!l.studentId) continue;
        const d = out.get(l.date) ?? { iso: l.date, logged: 0, missed: 0, names: [] };
        if (counts(l)) {
          d.logged++;
          const name = short.get(l.studentId);
          if (name && !d.names.includes(name)) d.names.push(name);
        } else d.missed++;
        out.set(l.date, d);
      }
    }
    return out;
  }, [items, data.students]);
  const weekType = useMemo(() => new Map(t.weeks.map((w) => [w.monday, w.type])), [t.weeks]);

  const dayItems = day ? items.filter((it) => it.date === day) : [];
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
                        d?.logged ? `${d.logged} session${d.logged === 1 ? '' : 's'}` : '',
                        d?.missed ? `${d.missed} missed` : '',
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
                          onClick={() => setDay(iso)}
                        >
                          <span className="mv-day-top">
                            <span className="mv-num">{date.getDate()}</span>
                            {quiet && i === 0 && <span className="mv-tag">{type === 'No School' ? 'No school' : 'Indirect'}</span>}
                          </span>
                          {d && d.logged > 0 && (
                            <span className="mv-count">
                              {d.logged} session{d.logged === 1 ? '' : 's'}
                            </span>
                          )}
                          {d && d.names.length > 0 && (
                            <span className="mv-names">
                              {d.names.slice(0, NAMES_SHOWN).map((n) => (
                                <span key={n}>{n}</span>
                              ))}
                              {extra > 0 && <span className="mv-more">+{extra}</span>}
                            </span>
                          )}
                          {d && d.missed > 0 && <span className="mv-missed">{d.missed} missed</span>}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="tf-section" aria-labelledby="mv-day-title" data-area="day">
            {day ? (
              <>
                <h2 id="mv-day-title" className="tf-h2">
                  {day === td ? 'Today' : DOW_LONG[parseISO(day)!.getDay()]}
                  <span className="tf-h2-note">
                    {[
                      fmtDowMD(day),
                      picked?.logged ? `${picked.logged} session${picked.logged === 1 ? '' : 's'}` : '',
                      picked?.missed ? `${picked.missed} missed` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </h2>
                {dayItems.length ? (
                  <ul className="tf-done-list">
                    {dayItems.map((it) => (
                      <li key={it.key}>
                        <DoneRow item={it} fresh={fresh.has(it.key)} onOpen={() => logSession({ logId: it.logs[0].id })} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="tf-empty">{day > td ? 'Nothing logged for this day yet.' : 'Nothing logged on this day.'}</p>
                )}
                <button
                  type="button"
                  className="btn btn-quiet btn-small mv-log"
                  onClick={() => logSession({ studentIds: who ? [who] : [], date: day })}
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
  const short = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? (group ? `${s.firstName} ${s.lastName.charAt(0)}.` : fullName(s)) : '(no student)';
  };
  return { group, short, names: item.logs.map((l) => short(l.studentId)).join(', ') };
}

/** A logged session in the day list: checked off and quiet; opens the session form. */
function DoneRow({ item, fresh, onOpen }: { item: SessionItem; fresh: boolean; onOpen: () => void }) {
  const { group, names } = useWho(item);
  const first = item.logs[0];
  const missed = item.logs.every((l) => !counts(l));
  const meta = [
    group ? `Group of ${item.logs.length}` : first.attendance !== 'Present' ? first.attendance : '',
    first.setting && !(group && first.setting === 'Group') ? first.setting : '',
    first.minutes !== null ? `${first.minutes} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <button type="button" className={`tf-done${fresh ? ' fresh' : ''}${missed ? ' missed' : ''}`} onClick={onOpen} title="Open in the session form">
      <span className="tf-done-mark" aria-hidden>
        {missed ? <X size={15} strokeWidth={3} /> : <Check size={16} strokeWidth={3.2} />}
        {fresh && <Burst />}
      </span>
      <span className="tf-done-who">{names}</span>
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
      .filter((g) => g.score || g.level || g.rating || g.support)
      .map((g) => {
        const goal = data.goals.find((x) => x.id === g.goalId);
        return [goal ? goal.nickname || goal.goal : 'goal', g.score, g.level].filter(Boolean).join(' ');
      })
      .join(' · ');
  const meta = [group ? '' : first.attendance, first.setting, first.minutes !== null ? `${first.minutes} min` : '']
    .filter(Boolean)
    .join(' · ');
  const billed = item.logs.every((l) => l.billed);

  return (
    <button type="button" className="tf-recent" onClick={onOpen} title="Open in the session form">
      <span className="tf-recent-main">
        <span className="tf-recent-who">{names}</span>
        {billed && <span className="tf-billed">Billed</span>}
      </span>
      <span className="tf-recent-meta">{meta}</span>
      {first.groupNotes && <span className="tf-recent-detail">Group: “{first.groupNotes}”</span>}
      {item.logs.map((l) => {
        const gt = goalText(l);
        const absent = l.attendance && l.attendance !== 'Present' && l.attendance !== 'Makeup';
        const line = [group ? `${short(l.studentId)}:` : '', group && absent ? l.attendance : '', gt, l.notes ? `“${l.notes}”` : '']
          .filter(Boolean)
          .join(' ');
        return line && (!group || line !== `${short(l.studentId)}:`) ? (
          <span key={l.id} className="tf-recent-detail">
            {line}
          </span>
        ) : null;
      })}
    </button>
  );
}
