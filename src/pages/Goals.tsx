import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, ChevronRight, Clock, Minus, Plus, Search, Target, TrendingDown, TrendingUp, X } from 'lucide-react';
import { Confetti } from '../components/Confetti';
import { DataTable, type Column } from '../components/DataTable';
import { useDialogs } from '../components/Dialog';
import { GoalDrawer } from '../components/GoalDrawer';
import { MasteredSticker } from '../components/MasteredSticker';
import { Mascot } from '../components/Mascot';
import { useLogSession } from '../components/LogSession';
import { IconChip, Page, Stat } from '../components/Page';
import { GoalSpark } from '../components/charts';
import { Select, toOpts } from '../components/cells';
import { fmtMD, todayISO } from '../lib/dates';
import { newGoal } from '../lib/defaults';
import { goalProgress, goalTitle, isClosedGoal, stampMastered, type GoalProgress } from '../lib/goalProgress';
import { useNav } from '../lib/nav';
import { activeStudents, canHaveSessions, firstNameOf, fullName, listName, nameMatches, personName, studentOptions } from '../lib/people';
import { useStore } from '../lib/store';
import { taskEnd, track } from '../lib/telemetry';
import { deletedLabel } from '../lib/undo';
import { GOAL_NUMBERS, GOAL_STATUSES, type AppData, type Goal } from '../lib/types';

function columns(data: AppData): Column<Goal>[] {
  const name = (r: Goal) => personName(data, r.studentId);
  return [
    {
      key: 'studentId',
      header: 'Student',
      kind: 'select',
      width: 170,
      sticky: true,
      options: studentOptions(data),
      // Sort by student, then goal number.
      sortValue: (r) => `${name(r)}\u0000${r.goal}`,
      searchText: name,
    },
    { key: 'goal', header: 'Goal', kind: 'select', options: toOpts(GOAL_NUMBERS) },
    { key: 'nickname', header: 'Nickname', kind: 'text', width: 150 },
    { key: 'start', header: 'Start', kind: 'date' },
    { key: 'end', header: 'End', kind: 'date' },
    { key: 'fullGoal', header: 'Full goal', kind: 'longtext', width: 320 },
    { key: 'status', header: 'Status', kind: 'select', options: toOpts(GOAL_STATUSES) },
    { key: 'sessionWording', header: 'Wording for session notes', kind: 'longtext', width: 260 },
  ];
}

/** A newly mastered goal, celebrated once. */
interface Moment {
  key: number;
  line: string;
}

/** How long the mastery note stays before it tidies itself away. */
const MOMENT_MS = 7000;

export default function Goals() {
  const { data, add, patch, remove } = useStore();
  const { confirm } = useDialogs();
  const [who, setWho] = useState('');
  const [query, setQuery] = useState('');
  const searched = useRef(false);
  const [view, setView] = useState<'progress' | 'table'>('progress');
  const [editor, setEditor] = useState<{ goal: Goal; isNew: boolean } | null>(null);
  const [moment, setMoment] = useState<Moment | null>(null);
  const [confetti, setConfetti] = useState(false);
  // Goals mastered during this visit: their sticker pops in once.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const iso = todayISO();

  const progress = useMemo(() => {
    const map = new Map<string, GoalProgress>();
    for (const g of data.goals) if (!isClosedGoal(g)) map.set(g.id, goalProgress(g, data.sessionLogs, iso));
    return map;
  }, [data.goals, data.sessionLogs, iso]);
  const atTarget = [...progress.values()].filter((p) => p.trend === 'atTarget').length;
  const mastered = data.goals.filter((g) => g.status === 'Mastered').length;

  useEffect(() => {
    if (!moment) return;
    const timer = window.setTimeout(() => setMoment(null), MOMENT_MS);
    return () => window.clearTimeout(timer);
  }, [moment]);

  const celebrate = (g: Goal) => {
    const first = firstNameOf(personName(data, g.studentId));
    setMoment({ key: Date.now(), line: `${g.goal || 'Goal'} mastered${first ? ` for ${first}` : ''}.` });
    setConfetti(true);
    setFresh((s) => new Set(s).add(g.id));
    track('feature', 'goal_mastered');
  };

  const nextNumber = (studentId: string) => {
    const used = new Set(data.goals.filter((g) => g.studentId === studentId && !isClosedGoal(g)).map((g) => g.goal));
    return GOAL_NUMBERS.find((n) => !used.has(n)) ?? '';
  };
  const matched = query ? activeStudents(data).filter((s) => nameMatches(fullName(s), query)) : [];
  const keep = (studentId: string) => nameMatches(personName(data, studentId), query);
  const create = (studentId = view === 'table' ? who : matched.length === 1 ? matched[0].id : '') =>
    setEditor({ goal: { ...newGoal(), studentId, goal: studentId ? nextNumber(studentId) : '', status: 'Active' }, isNew: true });

  // Ctrl+F (Cmd+F on a Mac) jumps to the page's search box instead of the browser's find, unless a panel is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (document.querySelector('dialog[open], .ls-panel[role="dialog"]')) return;
      const box = document.querySelector<HTMLInputElement>('.page input.search');
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const find = (v: string) => {
    setQuery(v);
    if (v && !searched.current) {
      searched.current = true;
      track('feature', 'goal_search');
    }
  };

  const save = (g: Goal) => {
    const next = { ...g, ...stampMastered(editor?.isNew ? undefined : editor?.goal, g, iso) };
    if (editor?.isNew) {
      add('goals', next);
      taskEnd('add_goal', 'done');
    } else {
      patch('goals', g.id, next);
    }
    if (g.status === 'Mastered' && editor?.goal.status !== 'Mastered') celebrate(g);
    setEditor(null);
  };

  const markMastered = (g: Goal) => {
    patch('goals', g.id, stampMastered(g, { status: 'Mastered' }, iso));
    celebrate(g);
  };

  const deleteGoal = async (g: Goal) => {
    const used = data.sessionLogs.filter((l) => l.goals.some((x) => x.goalId === g.id)).length;
    const ok = await confirm({
      title: `Delete "${g.nickname || g.goal || 'this goal'}"?`,
      message: used
        ? `${used} logged session(s) have scores for this goal. They stay, but their notes will say "IEP goal targets" instead of the goal name.`
        : undefined,
      confirmLabel: 'Delete goal',
      danger: true,
    });
    if (!ok) return;
    remove('goals', g.id, deletedLabel('goal', personName(data, g.studentId)));
    setEditor(null);
  };

  const pick = (v: 'progress' | 'table') => {
    setView(v);
    track('feature', 'view', 'goals', v);
  };

  return (
    <Page
      title="Goals"
      actions={
        <>
          {view === 'progress' ? (
            <label className="goal-search">
              <Search size={16} strokeWidth={2.4} aria-hidden />
              <input
                type="search"
                className="search"
                placeholder="Find a student  (Ctrl+F)"
                aria-label="Find a student"
                aria-keyshortcuts="Control+F"
                value={query}
                onChange={(e) => find(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery('');
                  }
                }}
              />
            </label>
          ) : (
            <Select value={who} options={studentOptions(data)} onCommit={setWho} className="filter" placeholder="All students" />
          )}
          <div className="seg" role="group" aria-label="Goal view">
            <button type="button" className={view === 'progress' ? 'on' : ''} aria-pressed={view === 'progress'} onClick={() => pick('progress')}>Progress</button>
            <button type="button" className={view === 'table' ? 'on' : ''} aria-pressed={view === 'table'} onClick={() => pick('table')}>Table</button>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => create()}>
            <Plus size={16} strokeWidth={2.2} aria-hidden /> Add goal
          </button>
        </>
      }
      stats={
        <>
          <Stat label={progress.size === 1 ? 'active goal' : 'active goals'} value={progress.size} />
          <Stat label="at target" value={atTarget} tone={atTarget ? 'success' : undefined} />
          <Stat label="mastered" value={mastered} />
        </>
      }
    >
      {moment && (
        <div key={moment.key} className="goal-moment" role="status" data-area="goal_mastered">
          <Mascot pose="celebrate" size={72} />
          <p>
            <strong>{moment.line}</strong>
            <span>Nice work, both of you.</span>
          </p>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setMoment(null)}>
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}
      {confetti && <Confetti from='[data-area="goal_mastered"]' onDone={() => setConfetti(false)} />}
      {view === 'progress' ? (
        <div className="goal-layout">
          <GoalBoard data={data} keep={keep} query={query} progress={progress} fresh={fresh} onEdit={(goal) => setEditor({ goal, isNew: false })} onAdd={create} onMastered={markMastered} onClear={() => setQuery('')} />
          <GoalSide data={data} keep={keep} progress={progress} fresh={fresh} onEdit={(goal) => setEditor({ goal, isNew: false })} onMastered={markMastered} />
        </div>
      ) : (
        <DataTable
          rows={who ? data.goals.filter((g) => g.studentId === who) : data.goals}
          columns={columns(data)}
          onPatch={(id, p) => {
            const g = data.goals.find((x) => x.id === id);
            patch('goals', id, stampMastered(g, p, iso));
            if (g && p.status === 'Mastered' && g.status !== 'Mastered') celebrate(g);
          }}
          onDelete={(r) => remove('goals', r.id, deletedLabel('goal', personName(data, r.studentId)))}
          rowClass={(r) => (isClosedGoal(r) ? 'row-grey' : undefined)}
          defaultSort={{ key: 'studentId', dir: 1 }}
          emptyText="No goals yet. Use Add goal to write the first one."
        />
      )}
      {editor && (
        <GoalDrawer
          data={data}
          initial={editor.goal}
          isNew={editor.isNew}
          todayISO={iso}
          onSave={save}
          onDelete={editor.isNew ? undefined : () => deleteGoal(editor.goal)}
          onCancel={() => setEditor(null)}
        />
      )}
    </Page>
  );
}

const TREND: Record<GoalProgress['trend'], { icon: typeof Target; tone?: string }> = {
  atTarget: { icon: Target, tone: 'tone-success' },
  climbing: { icon: TrendingUp },
  steady: { icon: Minus },
  dipping: { icon: TrendingDown },
  early: { icon: Minus },
  stale: { icon: Clock, tone: 'tone-warning' },
  unscored: { icon: Minus },
};

function trendLabel(p: GoalProgress): string {
  switch (p.trend) {
    case 'atTarget':
      return 'At target';
    case 'climbing':
      return 'Climbing';
    case 'steady':
      return 'Steady';
    case 'dipping':
      return 'Dipping';
    case 'stale':
      return `Not worked on since ${fmtMD(p.lastWorked)}`;
    case 'early':
      return p.points.length ? `${p.points.length} ${p.points.length === 1 ? 'score' : 'scores'} so far` : 'No scores yet';
    case 'unscored':
      return 'Not worked on yet';
  }
}

interface Group {
  id: string;
  name: string;
  active: Goal[];
  closed: Goal[];
}

const byNumber = (a: Goal, b: Goal) => a.goal.localeCompare(b.goal) || a.nickname.localeCompare(b.nickname);

/** Students on the caseload with their goals; goals whose student is gone or dismissed still show under their name. */
function groupGoals(data: AppData, keep: (studentId: string) => boolean): { groups: Group[]; noGoals: { id: string; name: string }[] } {
  const groups = new Map<string, Group>();
  for (const s of activeStudents(data)) groups.set(s.id, { id: s.id, name: listName(data, s), active: [], closed: [] });
  for (const g of data.goals) {
    let group = groups.get(g.studentId);
    if (!group) {
      if (isClosedGoal(g)) continue;
      group = { id: g.studentId, name: personName(data, g.studentId) || 'No student picked', active: [], closed: [] };
      groups.set(g.studentId, group);
    }
    (isClosedGoal(g) ? group.closed : group.active).push(g);
  }
  const all = [...groups.values()].filter((g) => keep(g.id));
  for (const g of all) g.active.sort(byNumber), g.closed.sort(byNumber);
  return {
    groups: all.filter((g) => g.active.length),
    noGoals: all.filter((g) => !g.active.length && g.id).map(({ id, name }) => ({ id, name })),
  };
}

function GoalBoard({ data, keep, query, progress, fresh, onEdit, onAdd, onMastered, onClear }: {
  data: AppData;
  keep: (studentId: string) => boolean;
  query: string;
  progress: Map<string, GoalProgress>;
  fresh: ReadonlySet<string>;
  onEdit: (g: Goal) => void;
  onAdd: (studentId: string) => void;
  onMastered: (g: Goal) => void;
  onClear: () => void;
}) {
  const nav = useNav();
  const { groups, noGoals } = groupGoals(data, keep);
  const closedRow = (g: Goal) => (
    <li key={g.id}>
      <button type="button" className="goal-closed-row" onClick={() => onEdit(g)}>
        <span className="goal-row-title">{goalTitle(g)}</span>
        {g.status === 'Mastered' ? (
          <span className="tone-success">
            <MasteredSticker fresh={fresh.has(g.id)} decorative />
            Mastered
          </span>
        ) : (
          <span className="muted">{g.status}</span>
        )}
        <ChevronRight className="goal-row-arrow" size={16} aria-hidden />
      </button>
    </li>
  );

  if (!groups.length && !noGoals.length)
    return query ? (
      <p className="muted goal-search-empty">
        No students match “{query}”. <button type="button" className="link-btn" onClick={onClear}>Clear search</button>
      </p>
    ) : (
      <p className="muted">No students on the caseload yet. Add students, then write their goals here.</p>
    );

  return (
    <div className="goal-board" data-area="goal_progress">
      {groups.map((group) => {
        const mastered = group.closed.filter((g) => g.status === 'Mastered').length;
        const stopped = group.closed.length - mastered;
        return (
          <section key={group.id || 'none'} className="goal-student" aria-label={group.name}>
            <header className="goal-student-head">
              {group.id && data.students.some((s) => s.id === group.id) ? (
                <h2><button type="button" className="link-btn" onClick={() => nav.go('caseload', { studentId: group.id }, 'link')}>{group.name}</button></h2>
              ) : (
                <h2>{group.name}</h2>
              )}
              {group.id && (
                <button type="button" className="btn btn-quiet btn-small" onClick={() => onAdd(group.id)}>
                  <Plus size={15} strokeWidth={2.4} aria-hidden /> Add goal
                </button>
              )}
            </header>
            <ul className="goal-list">
              {group.active.map((g) => {
                const p = progress.get(g.id)!;
                const t = TREND[p.trend];
                const Icon = t.icon;
                return (
                  <li key={g.id} className="goal-row">
                    {/* The title button covers the whole row (::after), so the row opens the goal while Mark mastered stays its own button. */}
                    <button type="button" className="goal-row-open" onClick={() => onEdit(g)}>
                      <span className="goal-row-title">
                        {goalTitle(g)}
                        {g.objectives && g.objectives.length > 0 && (
                          <span className="snap-obj-pill">
                            {g.objectives.length} {g.objectives.length === 1 ? 'objective' : 'objectives'}
                          </span>
                        )}
                      </span>
                      {g.sessionWording && g.sessionWording.trim().toLowerCase() !== g.nickname.trim().toLowerCase() && <span className="goal-row-detail">{g.sessionWording}</span>}
                    </button>
                    <GoalSpark values={p.points.map((x) => x.value)} target={p.target} height={30} />
                    <div className="goal-row-stat">
                      <span className="goal-row-score">
                        {p.recent !== null ? <strong>{p.recent}%</strong> : <strong className="muted">—</strong>}
                        <span className="muted">{p.target !== null ? `target ${p.target}%` : 'no target in goal'}</span>
                      </span>
                      <span className={`goal-row-trend ${t.tone ?? 'muted'}`}>
                        <Icon size={15} strokeWidth={2.4} aria-hidden /> {trendLabel(p)}
                        {p.trend === 'atTarget' && (
                          <button type="button" className="link-btn goal-master" onClick={() => onMastered(g)}>
                            Mark mastered
                          </button>
                        )}
                      </span>
                    </div>
                    <ChevronRight className="goal-row-arrow" size={16} aria-hidden />
                  </li>
                );
              })}
            </ul>
            {group.closed.length > 0 && (
              <details className="goal-closed">
                <summary>
                  {[mastered && `${mastered} mastered`, stopped && `${stopped} discontinued`].filter(Boolean).join(' · ')}
                </summary>
                <ul className="goal-list">{group.closed.map(closedRow)}</ul>
              </details>
            )}
          </section>
        );
      })}
      {noGoals.length > 0 && (
        <section className="goal-student goal-none" aria-labelledby="goal-none-title" data-area="no_goals">
          <header className="goal-student-head"><h2 id="goal-none-title">No active goals</h2></header>
          <ul className="goal-list">
            {noGoals.map((s) => {
              const closed = groupClosedCount(data, s.id);
              return (
                <li key={s.id} className="goal-none-row">
                  <span>
                    <strong>{s.name}</strong>
                    {closed > 0 && <span className="goal-row-detail">{closed} {closed === 1 ? 'goal' : 'goals'} mastered or discontinued</span>}
                  </span>
                  <button type="button" className="btn btn-quiet btn-small" onClick={() => onAdd(s.id)}>
                    <Plus size={15} strokeWidth={2.4} aria-hidden /> Add goal
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Up to this many recently mastered goals in the side column. */
const RECENT_MASTERED = 5;

/** The right column on wide windows: what to do about goals this week. */
function GoalSide({ data, keep, progress, fresh, onEdit, onMastered }: {
  data: AppData;
  keep: (studentId: string) => boolean;
  progress: Map<string, GoalProgress>;
  fresh: ReadonlySet<string>;
  onEdit: (g: Goal) => void;
  onMastered: (g: Goal) => void;
}) {
  const logSession = useLogSession();
  const mine = [...progress.values()].filter((p) => keep(p.goal.studentId));
  const ready = mine.filter((p) => p.trend === 'atTarget');
  // Goals can't be worked on before the student enrolls, so those waiting aren't overdue for a look.
  const waiting = new Set(data.students.filter((s) => !canHaveSessions(s, todayISO())).map((s) => s.id));
  const look = mine
    .filter((p) => (p.trend === 'stale' || p.trend === 'dipping') && !waiting.has(p.goal.studentId))
    .sort((a, b) => (a.trend === b.trend ? a.lastWorked.localeCompare(b.lastWorked) : a.trend === 'stale' ? -1 : 1));
  const recent = data.goals
    .filter((g) => g.status === 'Mastered' && g.masteredOn && keep(g.studentId))
    .sort((a, b) => b.masteredOn!.localeCompare(a.masteredOn!))
    .slice(0, RECENT_MASTERED);
  const goalLink = (g: Goal) => (
    <button type="button" className="goal-side-open" onClick={() => onEdit(g)}>
      <strong>{personName(data, g.studentId) || 'No student picked'}</strong>
      <span>{goalTitle(g)}</span>
    </button>
  );

  return (
    <aside className="tf-side goal-side" aria-label="Goals to act on">
      <section className="tf-section" aria-labelledby="goal-ready-title" data-area="ready_to_master">
        <h2 id="goal-ready-title" className="tf-h3">
          <IconChip icon={Target} small tone={ready.length ? 'success' : undefined} />
          Ready to master {ready.length > 0 && <span className="tf-count">{ready.length}</span>}
        </h2>
        {ready.length ? (
          <ul className="tf-plain">
            {ready.map((p) => (
              <li key={p.goal.id}>
                {goalLink(p.goal)}
                <button type="button" className="btn btn-quiet btn-small goal-master" onClick={() => onMastered(p.goal)}>Mark mastered</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tf-empty small">No goals at target yet. A goal shows up here once its last 3 scores average at or above its target.</p>
        )}
      </section>
      <section className="tf-section" aria-labelledby="goal-look-title" data-area="needs_a_look">
        <h2 id="goal-look-title" className="tf-h3">
          <IconChip icon={Clock} small tone={look.length ? 'warning' : undefined} />
          Needs a look {look.length > 0 && <span className="tf-count">{look.length}</span>}
        </h2>
        {look.length ? (
          <ul className="tf-plain">
            {look.map((p) => (
              <li key={p.goal.id}>
                {goalLink(p.goal)}
                <span className="muted">{p.trend === 'stale' ? `Since ${fmtMD(p.lastWorked)}` : 'Dipping'}</span>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => logSession({ studentIds: [p.goal.studentId] })}>Log session</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tf-empty small">Nothing needs a look. Every worked-on goal had a session in the last 3 weeks and none are dipping.</p>
        )}
      </section>
      <section className="tf-section" aria-labelledby="goal-mastered-title" data-area="recently_mastered">
        <h2 id="goal-mastered-title" className="tf-h3">
          <IconChip icon={Award} small />
          Recently mastered
        </h2>
        {recent.length ? (
          <ul className="tf-plain">
            {recent.map((g) => (
              <li key={g.id}>
                <MasteredSticker fresh={fresh.has(g.id)} />
                {goalLink(g)}
                <span className="muted">{fmtMD(g.masteredOn!)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tf-empty small">Goals you mark mastered show up here.</p>
        )}
      </section>
    </aside>
  );
}

const groupClosedCount = (data: AppData, studentId: string) =>
  data.goals.filter((g) => g.studentId === studentId && isClosedGoal(g)).length;
