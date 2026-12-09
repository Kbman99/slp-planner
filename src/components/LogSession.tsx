import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Plus, Users, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { bucket, shouldAskEase, taskEnd, track, useTask, type CancelStage } from '../lib/telemetry';
import { askEase } from './EaseToast';
import { SaveGate } from './SaveGate';
import { useNav } from '../lib/nav';
import { useDialogs } from './Dialog';
import { emptyGoalScore, newGoal, newSessionLog, uid } from '../lib/defaults';
import { todayISO, today } from '../lib/dates';
import { fullName, sortStudents } from '../lib/people';
import { progressNote } from '../lib/billing';
import { computeTracker } from '../lib/tracker';
import {
  ATTENDANCE_OPTIONS,
  GOAL_NUMBERS,
  LEVEL_OPTIONS,
  RATING_OPTIONS,
  SETTING_OPTIONS,
  SUPPORT_OPTIONS,
  type AppData,
  type Goal,
  type GoalScore,
  type SessionLog,
} from '../lib/types';
import { NumberInput, Select, toOpts } from './cells';
import { GoalForm } from './GoalForm';

/**
 * "Log session" panel: one form for a single student or a group session.
 * Shared fields (date, setting, minutes, and group notes for a group) are entered once; each student gets attendance, goal scores and notes.
 * Saving writes one SessionLog per student, linked by groupId when there is more than one.
 */

export interface OpenRequest {
  /** Students to start a new session with. */
  studentIds?: string[];
  /** Attendance for those students (default Present), e.g. 'Makeup'. */
  attendance?: string;
  /** Edit an existing session (and the rest of its group). */
  logId?: string;
  /** Date for a new session (ISO); default today. */
  date?: string;
}

const LogCtx = createContext<((req: OpenRequest) => void) | null>(null);

export function useLogSession(): (req: OpenRequest) => void {
  const open = useContext(LogCtx);
  if (!open) throw new Error('useLogSession outside LogSessionProvider');
  return open;
}

interface Entry {
  /** existing log id when editing */
  logId: string | null;
  billed: boolean;
  studentId: string;
  attendance: string;
  goals: GoalScore[];
  notes: string;
}

interface Draft {
  groupId: string;
  date: string;
  setting: string;
  minutes: number | null;
  /** Notes shared by the whole group; saved on every log of the group. */
  groupNotes: string;
  entries: Entry[];
  /** ids of logs that existed when the panel opened (for deleting removed students) */
  originalIds: string[];
}

const WORKED = (attendance: string) => attendance === 'Present' || attendance === 'Makeup' || attendance === '';
const hasData = (g: GoalScore) => Boolean(g.score || g.level || g.rating || g.support);
const goalOrder = (a: Goal, b: Goal) => a.goal.localeCompare(b.goal) || a.start.localeCompare(b.start);

/** Goals offered for a student on a date: not mastered/discontinued and active that day. */
function activeGoals(data: AppData, studentId: string, date: string): Goal[] {
  return data.goals
    .filter(
      (g) =>
        g.studentId === studentId &&
        g.status !== 'Mastered' &&
        g.status !== 'Discontinued' &&
        g.start <= date &&
        (g.end === '' || g.end >= date),
    )
    .sort(goalOrder);
}

/** Keep entered goal rows, add a blank row for every active goal not listed, drop blank rows for goals no longer active. */
function syncGoals(data: AppData, goals: GoalScore[], studentId: string, date: string): GoalScore[] {
  const active = activeGoals(data, studentId, date);
  const activeIds = new Set(active.map((g) => g.id));
  const kept = goals.filter((g) => hasData(g) || activeIds.has(g.goalId));
  const have = new Set(kept.map((g) => g.goalId));
  return [...kept, ...active.filter((g) => !have.has(g.id)).map((g) => emptyGoalScore(g.id))];
}

function newEntry(data: AppData, studentId: string, date: string, attendance = 'Present'): Entry {
  return { logId: null, billed: false, studentId, attendance, goals: syncGoals(data, [], studentId, date), notes: '' };
}

function draftFor(data: AppData, req: OpenRequest): Draft {
  const existing = req.logId ? data.sessionLogs.find((l) => l.id === req.logId) : undefined;
  if (existing) {
    const logs = existing.groupId ? data.sessionLogs.filter((l) => l.groupId === existing.groupId) : [existing];
    return {
      groupId: existing.groupId,
      date: existing.date,
      setting: existing.setting,
      minutes: existing.minutes,
      groupNotes: logs[0].groupNotes,
      originalIds: logs.map((l) => l.id),
      entries: logs.map((l) => ({
        logId: l.id,
        billed: l.billed,
        studentId: l.studentId,
        attendance: l.attendance,
        goals: syncGoals(data, l.goals, l.studentId, l.date),
        notes: l.notes,
      })),
    };
  }
  const date = req.date ?? todayISO();
  const ids = req.studentIds ?? [];
  const first = data.students.find((s) => s.id === ids[0]);
  return {
    groupId: '',
    date,
    setting: ids.length > 1 ? 'Group' : '',
    minutes: first?.serviceMinutes ?? null,
    groupNotes: '',
    originalIds: [],
    entries: ids.map((id) => newEntry(data, id, date, req.attendance)),
  };
}

export function LogSessionProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<OpenRequest | null>(null);
  // A new key per open resets the panel's state.
  const [key, setKey] = useState(0);
  const open = useCallback((r: OpenRequest) => {
    setReq(r);
    setKey((k) => k + 1);
  }, []);
  return (
    <LogCtx.Provider value={open}>
      {children}
      {req && <LogSessionPanel key={key} req={req} onClose={() => setReq(null)} onOpen={open} />}
    </LogCtx.Provider>
  );
}

function LogSessionPanel({
  req,
  onClose,
  onOpen,
}: {
  req: OpenRequest;
  onClose: () => void;
  onOpen: (r: OpenRequest) => void;
}) {
  const { confirm } = useDialogs();
  const { data, setData, add } = useStore();
  const [d, setD] = useState<Draft>(() => draftFor(data, req));
  const editing = d.originalIds.length > 0;
  // How far a cancelled session got: nothing picked, students picked, or scores/notes entered.
  const stage = useRef<CancelStage>('empty');
  stage.current = !d.entries.length
    ? 'empty'
    : d.groupNotes.trim() || d.entries.some((e) => e.notes.trim() || e.goals.some(hasData))
      ? 'filled'
      : 'partial';
  useTask('log_session', useNav().page, stage);
  const missing = !d.entries.length ? 'student' : !d.date ? 'date' : null;

  const studentName = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? fullName(s) : '';
  };
  const goalById = useMemo(() => new Map(data.goals.map((g) => [g.id, g])), [data.goals]);
  const inDraft = new Set(d.entries.map((e) => e.studentId));
  const addable = sortStudents(data.students.filter((s) => !s.dismissed && (s.firstName || s.lastName) && !inDraft.has(s.id)));

  // Next student for "Save & next": the first one on this week's still-to-see list after the current ones.
  const toSee = useMemo(() => computeTracker(data, today()).toSee, [data]);
  const nextId = useMemo(() => {
    if (editing) return '';
    const lastIdx = Math.max(-1, ...d.entries.map((e) => toSee.findIndex((t) => t.studentId === e.studentId)));
    const candidates = [...toSee.slice(lastIdx + 1), ...toSee.slice(0, lastIdx + 1)];
    return candidates.find((t) => !inDraft.has(t.studentId))?.studentId ?? '';
  }, [toSee, d.entries, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const setEntry = (i: number, p: Partial<Entry>) =>
    setD((x) => ({ ...x, entries: x.entries.map((e, j) => (j === i ? { ...e, ...p } : e)) }));
  const setGoal = (i: number, gi: number, p: Partial<GoalScore>) =>
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) => (j === i ? { ...e, goals: e.goals.map((g, k) => (k === gi ? { ...g, ...p } : g)) } : e)),
    }));

  // Inline "Add goal" form: the student whose entry shows it, or '' when closed.
  const [goalFor, setGoalFor] = useState('');
  const blankGoal = (studentId: string): Goal => {
    const used = new Set(
      data.goals.filter((g) => g.studentId === studentId && g.status !== 'Mastered' && g.status !== 'Discontinued').map((g) => g.goal),
    );
    return { ...newGoal(), studentId, start: d.date, goal: GOAL_NUMBERS.find((n) => !used.has(n)) ?? '' };
  };
  const saveGoal = (g: Goal) => {
    add('goals', g);
    taskEnd('add_goal', 'done');
    // The store update lands on the next render; sync against the goal list including the new goal now.
    const withGoal = { ...data, goals: [...data.goals, g] };
    setD((x) => ({
      ...x,
      entries: x.entries.map((e) => (e.studentId === g.studentId ? { ...e, goals: syncGoals(withGoal, e.goals, e.studentId, x.date) } : e)),
    }));
    setGoalFor('');
  };
  const setDate = (date: string) =>
    setD((x) => ({ ...x, date, entries: x.entries.map((e) => ({ ...e, goals: syncGoals(data, e.goals, e.studentId, date) })) }));
  const addStudent = (id: string) => {
    if (!id) return;
    setD((x) => {
      const entries = [...x.entries, newEntry(data, id, x.date)];
      const s = data.students.find((y) => y.id === id);
      return {
        ...x,
        entries,
        setting: entries.length > 1 && !x.setting ? 'Group' : x.setting,
        minutes: x.minutes ?? s?.serviceMinutes ?? null,
      };
    });
  };
  const removeEntry = (i: number) => setD((x) => ({ ...x, entries: x.entries.filter((_, j) => j !== i) }));

  /** Logs this draft saves, one per student. */
  const buildLogs = (): SessionLog[] => {
    const groupId = d.entries.length > 1 ? d.groupId || uid() : '';
    return d.entries.map((e) => ({
      ...newSessionLog(),
      id: e.logId ?? uid(),
      billed: e.billed,
      date: d.date,
      studentId: e.studentId,
      attendance: e.attendance,
      setting: d.setting,
      minutes: d.minutes,
      // Goals only count when the student was seen; untouched goal rows are not saved.
      goals: WORKED(e.attendance) ? e.goals.filter(hasData) : [],
      notes: e.notes,
      groupNotes: d.groupNotes,
      groupId,
    }));
  };

  const canSave = d.entries.length > 0 && Boolean(d.date);

  const save = (andNext: boolean) => {
    if (!canSave) return;
    const logs = buildLogs();
    const keep = new Set(logs.map((l) => l.id));
    const removed = new Set(d.originalIds.filter((id) => !keep.has(id)));
    setData((x) => {
      const byId = new Map(logs.map((l) => [l.id, l]));
      const updated = x.sessionLogs.filter((l) => !removed.has(l.id)).map((l) => byId.get(l.id) ?? l);
      const added = logs.filter((l) => !x.sessionLogs.some((o) => o.id === l.id));
      return { ...x, sessionLogs: [...updated, ...added] };
    });
    track('session_logged', d.originalIds.length ? 'edit' : 'new', d.entries.length > 1 ? 'group' : 'single', bucket(d.entries.length));
    taskEnd('log_session', andNext && nextId ? 'save_next' : 'done');
    void shouldAskEase().then((ask) => ask && askEase('log_session'));
    if (andNext && nextId) onOpen({ studentIds: [nextId] });
    else onClose();
  };

  const deleteAll = async () => {
    const ok = await confirm({
      title: d.entries.length > 1 ? 'Delete this group session?' : 'Delete this session?',
      message: d.entries.length > 1 ? 'It is removed for every student in the group.' : undefined,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const ids = new Set(d.originalIds);
    const first = data.sessionLogs.find((l) => ids.has(l.id));
    const who = first && data.students.find((s) => s.id === first.studentId);
    const label = ids.size > 1 ? `Deleted group session (${ids.size} students)` : deletedLabel('session', who ? fullName(who) : '');
    setData((x) => ({ ...x, sessionLogs: x.sessionLogs.filter((l) => !ids.has(l.id)) }), label);
    taskEnd('log_session', 'delete');
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys inside the inline goal form belong to it (it may re-render before this runs, so check the target).
      if ((e.target as Element | null)?.closest?.('.ls-goal-form')) return;
      // Esc closes an open goal form first, then the panel; Ctrl+Enter waits until the goal form is closed.
      if (e.key === 'Escape') {
        if (goalFor) setGoalFor('');
        else onClose();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !goalFor) save(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const previews = buildLogs();

  return (
    <div className="ls-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="ls-panel" role="dialog" aria-label="Log session" data-area="log_panel">
        <header className="ls-head">
          <h2>
            {editing ? 'Edit session' : 'Log session'}
            {d.entries.length > 1 && (
              <span className="ls-badge">
                <Users size={15} strokeWidth={2.2} aria-hidden /> Group of {d.entries.length}
              </span>
            )}
          </h2>
          <button type="button" className="icon-btn" title="Close (Esc)" onClick={onClose}>
            <X size={18} strokeWidth={2.2} aria-hidden />
          </button>
        </header>

        <div className="ls-body">
          <div className="ls-shared">
            <label className="field">
              Date
              <input type="date" value={d.date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              Setting
              <Select
                className=""
                value={d.setting}
                options={toOpts(SETTING_OPTIONS)}
                onCommit={(setting) => setD((x) => ({ ...x, setting }))}
              />
            </label>
            <label className="field">
              Minutes
              <NumberInput className="" value={d.minutes} onCommit={(minutes) => setD((x) => ({ ...x, minutes }))} />
            </label>
            <label className="field">
              {d.entries.length ? 'Add student (group)' : 'Student'}
              <Select
                className=""
                value=""
                options={addable.map((s) => ({ value: s.id, label: fullName(s) }))}
                placeholder={d.entries.length ? '+ Add student…' : 'Pick a student…'}
                onCommit={addStudent}
              />
            </label>
          </div>

          {d.entries.length === 0 && <p className="muted">Pick a student to start.</p>}

          {(d.entries.length > 1 || d.groupNotes) && (
            <label className="field ls-group-notes">
              {d.entries.length > 1 ? 'Group notes' : 'Group notes (from when this was a group)'}
              <textarea
                className="ls-group-text"
                placeholder="What the group did together"
                value={d.groupNotes}
                rows={2}
                onChange={(ev) => setD((x) => ({ ...x, groupNotes: ev.target.value }))}
              />
            </label>
          )}

          {d.entries.map((e, i) => {
            const seen = WORKED(e.attendance);
            return (
              <section key={e.studentId} className="ls-entry">
                <div className="ls-entry-head">
                  <h3>{studentName(e.studentId) || '(unknown student)'}</h3>
                  <Select
                    className="ls-att"
                    value={e.attendance}
                    options={toOpts(ATTENDANCE_OPTIONS)}
                    onCommit={(attendance) => setEntry(i, { attendance })}
                  />
                  {(d.entries.length > 1 || !editing) && (
                    <button type="button" className="icon-btn del" title="Remove student" onClick={() => removeEntry(i)}>
                      <X size={16} strokeWidth={2.2} aria-hidden />
                    </button>
                  )}
                </div>

                {seen ? (
                  e.goals.length ? (
                    <table className="ls-goals">
                      <thead>
                        <tr>
                          <th>Goal</th>
                          <th>Score</th>
                          <th>Level</th>
                          <th>Support</th>
                          <th>Rating</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.goals.map((g, gi) => {
                          const goal = goalById.get(g.goalId);
                          return (
                            <tr key={`${g.goalId}-${gi}`} className={hasData(g) ? 'ls-filled' : undefined}>
                              <td className="ls-goal-name" title={goal?.fullGoal || undefined}>
                                {goal ? (
                                  <>
                                    <b>{goal.goal.replace('Goal ', '')}</b> · {goal.nickname || goal.goal}
                                  </>
                                ) : (
                                  <Select
                                    className=""
                                    value=""
                                    placeholder="(no goal) — assign…"
                                    options={activeGoals(data, e.studentId, d.date).map((x) => ({
                                      value: x.id,
                                      label: `${x.goal.replace('Goal ', '')} · ${x.nickname || x.goal}`,
                                    }))}
                                    onCommit={(goalId) => setGoal(i, gi, { goalId })}
                                  />
                                )}
                              </td>
                              <td>
                                <input
                                  className="ls-score"
                                  value={g.score}
                                  placeholder="8/10, 80%"
                                  onChange={(ev) => setGoal(i, gi, { score: ev.target.value })}
                                />
                              </td>
                              <td>
                                <Select className="" value={g.level} options={toOpts(LEVEL_OPTIONS)} onCommit={(level) => setGoal(i, gi, { level })} />
                              </td>
                              <td>
                                <Select className="" value={g.support} options={toOpts(SUPPORT_OPTIONS)} onCommit={(support) => setGoal(i, gi, { support })} />
                              </td>
                              <td>
                                <Select className="" value={g.rating} options={toOpts(RATING_OPTIONS)} onCommit={(rating) => setGoal(i, gi, { rating })} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    goalFor !== e.studentId && <p className="muted">No active goals yet.</p>
                  )
                ) : (
                  <p className="muted">Not seen — no goals to score.</p>
                )}

                {seen &&
                  (goalFor === e.studentId ? (
                    <div className="ls-goal-form">
                      <GoalForm goal={blankGoal(e.studentId)} isNew source="log_panel" onSave={saveGoal} onCancel={() => setGoalFor('')} />
                    </div>
                  ) : (
                    <button type="button" className="btn btn-quiet btn-small ls-add-goal" onClick={() => setGoalFor(e.studentId)}>
                      <Plus size={16} strokeWidth={2.2} aria-hidden /> Add goal
                    </button>
                  ))}

                <textarea
                  className="ls-notes"
                  placeholder={d.entries.length > 1 ? 'Session notes for this student' : 'Session notes'}
                  value={e.notes}
                  rows={2}
                  onChange={(ev) => setEntry(i, { notes: ev.target.value })}
                />
                {seen && previews[i] && (
                  <p className="ls-preview">{progressNote(data, previews[i], studentName(e.studentId))}</p>
                )}
              </section>
            );
          })}
        </div>

        <footer className="ls-foot">
          {editing && (
            <button type="button" className="btn btn-danger" onClick={deleteAll}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <span className="muted ls-hint">Ctrl+Enter to save · Esc to close</span>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {!editing && nextId && (
            <SaveGate form="log_session" missing={missing}>
              <button type="button" className="btn" disabled={!canSave} onClick={() => save(true)}>
                Save &amp; next: {studentName(nextId).split(' ')[0]}
              </button>
            </SaveGate>
          )}
          <SaveGate form="log_session" missing={missing}>
            <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => save(false)}>
              Save
            </button>
          </SaveGate>
        </footer>
      </aside>
    </div>
  );
}
