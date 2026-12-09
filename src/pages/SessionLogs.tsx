import { useMemo, useState } from 'react';
import { DataTable, type Column } from '../components/DataTable';
import { Card, Page, Stat } from '../components/Page';
import { useLogSession } from '../components/LogSession';
import { Select, toOpts, type Opt } from '../components/cells';
import { emptyGoalScore, newSessionLog } from '../lib/defaults';
import { addDays, fmtDowMD, mondayOf, toISO, today, todayISO } from '../lib/dates';
import { fullName, personName, studentOptions } from '../lib/people';
import { computeTracker } from '../lib/tracker';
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
          ✎ Edit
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
        return <span title={`Group session (${n} students)`}>👥 {n}</span>;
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
  ];
}

type View = 'week' | 'table';
type Range = 'week' | '2weeks' | 'month' | 'all';
const RANGE_OPTS = [
  { value: 'week', label: 'This week' },
  { value: '2weeks', label: 'Last 2 weeks' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All sessions' },
];

export default function SessionLogs() {
  const { data, add, patch, remove } = useStore();
  const logSession = useLogSession();
  const [view, setView] = useState<View>('week');
  const [who, setWho] = useState('');
  const opts = studentOpts(data);

  const td = todayISO();
  const wk = toISO(mondayOf(today()));
  const thisWeek = data.sessionLogs.filter((l) => l.date >= wk && l.date <= td).length;
  const unbilled = data.sessionLogs.filter(
    (l) => !l.billed && l.studentId && (l.attendance === 'Present' || l.attendance === 'Makeup' || l.setting === 'Evaluation'),
  ).length;

  return (
    <Page
      title="Sessions"
      icon="📝"
      stats={
        <>
          <Stat label="Sessions logged" value={data.sessionLogs.length} icon="📝" />
          <Stat label="Logged this week" value={thisWeek} icon="📅" color="var(--blue)" />
          <Stat label="Not billed yet" value={unbilled} icon="💵" color="var(--orange)" />
        </>
      }
      actions={
        <>
          <div className="seg" role="tablist">
            <button type="button" className={view === 'week' ? 'on' : ''} onClick={() => (setView('week'), track('feature', 'view', 'sessions', 'week'))}>
              This week
            </button>
            <button type="button" className={view === 'table' ? 'on' : ''} onClick={() => (setView('table'), track('feature', 'view', 'sessions', 'table'))}>
              Table
            </button>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => logSession({ studentIds: who ? [who] : [] })}>
            + Log session
          </button>
        </>
      }
    >
      {view === 'week' ? (
        <WeekView who={who} setWho={setWho} />
      ) : (
        <DataTable
          rows={who ? data.sessionLogs.filter((l) => l.studentId === who) : data.sessionLogs}
          columns={columns(data, (logId) => logSession({ logId }))}
          onPatch={(id, p) => patch('sessionLogs', id, p)}
          onAdd={() => add('sessionLogs', { ...newSessionLog(), studentId: who })}
          addLabel="+ Blank row"
          onDelete={(r) => remove('sessionLogs', r.id, deletedLabel('session', personName(data, r.studentId)))}
          defaultSort={{ key: 'date', dir: -1 }}
          toolbar={<Select value={who} options={opts} onCommit={setWho} className="filter" placeholder="All students" />}
          emptyText="No sessions logged yet."
        />
      )}
    </Page>
  );
}

/** One row of the recent list: a single session, or every log of a group session. */
interface RecentItem {
  key: string;
  date: string;
  logs: SessionLog[];
}

function rangeStart(range: Range): string {
  const t = today();
  if (range === 'week') return toISO(mondayOf(t));
  if (range === '2weeks') return toISO(addDays(t, -13));
  if (range === 'month') return toISO(new Date(t.getFullYear(), t.getMonth(), 1));
  return '';
}

function WeekView({ who, setWho }: { who: string; setWho: (id: string) => void }) {
  const { data } = useStore();
  const logSession = useLogSession();
  const [range, setRange] = useState<Range>('2weeks');
  const [picked, setPicked] = useState<string[]>([]);

  const t = useMemo(() => computeTracker(data, today()), [data]);
  const owed = t.rows.filter((r) => r.owed > 0).sort((a, b) => b.owed - a.owed);
  const toSeeIds = new Set(t.toSee.map((s) => s.studentId));
  const pickedNow = picked.filter((id) => toSeeIds.has(id));
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const items = useMemo(() => {
    const from = rangeStart(range);
    const inRange = from ? data.sessionLogs.filter((l) => l.date >= from) : data.sessionLogs;
    const byKey = new Map<string, RecentItem>();
    for (const l of inRange) {
      const key = l.groupId || l.id;
      const it = byKey.get(key) ?? { key, date: l.date, logs: [] };
      it.logs.push(l);
      byKey.set(key, it);
    }
    return [...byKey.values()]
      .filter((it) => !who || it.logs.some((l) => l.studentId === who))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [data.sessionLogs, range, who]);

  const days = useMemo(() => {
    const out: { date: string; items: RecentItem[] }[] = [];
    for (const it of items) {
      const last = out[out.length - 1];
      if (last && last.date === it.date) last.items.push(it);
      else out.push({ date: it.date, items: [it] });
    }
    return out;
  }, [items]);

  return (
    <div className="sw">
      <div className="cards sw-cards">
        <Card
          title={`👀 Still to see this week${t.weekType ? ` · ${t.weekType}` : ''}`}
          color="var(--yellow)"
          className="sw-tosee"
        >
          {t.weekType === 'No School' ? (
            <p>No school this week 🎉</p>
          ) : t.toSee.length ? (
            <>
              <ul className="sw-list">
                {t.toSee.map((s) => (
                  <li key={s.studentId}>
                    <label className="sw-pick" title="Select for a group session">
                      <input type="checkbox" checked={pickedNow.includes(s.studentId)} onChange={() => togglePick(s.studentId)} />
                      <span className="sw-name">{s.name}</span>
                    </label>
                    <span className="muted">{s.left} left</span>
                    <button type="button" className="btn btn-small" onClick={() => logSession({ studentIds: [s.studentId] })}>
                      Log ›
                    </button>
                  </li>
                ))}
              </ul>
              <div className="sw-group-bar">
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={pickedNow.length < 2}
                  onClick={() => {
                    logSession({ studentIds: pickedNow });
                    setPicked([]);
                  }}
                >
                  👥 Log group session{pickedNow.length ? ` (${pickedNow.length})` : ''}
                </button>
                <span className="muted">Tick 2 or more students</span>
              </div>
            </>
          ) : (
            <p>✅ Everyone's logged this week!</p>
          )}
        </Card>
        <Card title="🔁 Makeups owed" color="var(--pink)">
          {owed.length ? (
            <ul className="sw-list">
              {owed.map((r) => (
                <li key={r.studentId}>
                  <span className="sw-name">{r.name}</span>
                  <span className="muted">{r.owed} owed</span>
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => logSession({ studentIds: [r.studentId], attendance: 'Makeup' })}
                  >
                    Log makeup ›
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>🎉 Nobody owed!</p>
          )}
        </Card>
      </div>

      <Card title="🕘 Recent sessions" color="var(--purple)" className="sw-recent">
        <div className="sw-filters">
          <Select className="filter" value={who} options={studentOpts(data)} onCommit={setWho} placeholder="All students" />
          <Select className="filter" value={range} options={RANGE_OPTS} onCommit={(v) => setRange((v || 'all') as Range)} />
          <span className="muted">
            {items.length} session{items.length === 1 ? '' : 's'}
          </span>
        </div>
        {days.length === 0 && <p className="muted">No sessions in this range.</p>}
        {days.map((day) => (
          <div key={day.date} className="sw-day">
            <div className="sw-date">{day.date ? fmtDowMD(day.date) : 'No date'}</div>
            {day.items.map((it) => (
              <RecentRow key={it.key} item={it} onOpen={() => logSession({ logId: it.logs[0].id })} />
            ))}
          </div>
        ))}
      </Card>
    </div>
  );
}

function RecentRow({ item, onOpen }: { item: RecentItem; onOpen: () => void }) {
  const { data } = useStore();
  const first = item.logs[0];
  const group = item.logs.length > 1;
  const short = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? (group ? `${s.firstName} ${s.lastName.charAt(0)}.` : fullName(s)) : '(no student)';
  };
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
    <button type="button" className="sw-row" onClick={onOpen} title="Open in the session form">
      <div className="sw-row-main">
        <span className="sw-who">
          {group && '👥 '}
          {item.logs.map((l) => short(l.studentId)).join(', ')}
        </span>
        <span className="muted">{meta}</span>
        {billed && <span className="sw-billed">Billed ✓</span>}
      </div>
      {item.logs.map((l) => {
        const gt = goalText(l);
        const absent = l.attendance && l.attendance !== 'Present' && l.attendance !== 'Makeup';
        const line = [group ? `${short(l.studentId)}:` : '', group && absent ? l.attendance : '', gt, l.notes ? `“${l.notes}”` : '']
          .filter(Boolean)
          .join(' ');
        return line && (!group || line !== `${short(l.studentId)}:`) ? (
          <div key={l.id} className="sw-row-detail">
            {line}
          </div>
        ) : null;
      })}
    </button>
  );
}
