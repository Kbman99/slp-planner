import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Check, ChevronDown, Copy, Plus, Users, X } from 'lucide-react';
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

/** Focusable controls inside the panel, in tab order (for the focus trap). */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** True while the user is typing in a text field (shortcuts must not fire there). */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  if (el.isContentEditable || el.closest('textarea, [contenteditable=""], [contenteditable="true"]')) return true;
  const input = el.closest('input');
  return Boolean(input && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(input.type));
}

export function LogSessionProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<OpenRequest | null>(null);
  // A new key per open resets the panel's state.
  const [key, setKey] = useState(0);
  // Where focus was before the panel opened; it goes back there when the panel closes.
  const returnTo = useRef<HTMLElement | null>(null);
  const isOpen = useRef(false);
  const open = useCallback((r: OpenRequest) => {
    if (!isOpen.current) returnTo.current = document.activeElement as HTMLElement | null;
    isOpen.current = true;
    setReq(r);
    setKey((k) => k + 1);
  }, []);
  const close = useCallback(() => {
    isOpen.current = false;
    setReq(null);
  }, []);
  useEffect(() => {
    if (req || !returnTo.current) return;
    if (returnTo.current.isConnected) returnTo.current.focus();
    returnTo.current = null;
  }, [req]);

  // Ctrl+L (Cmd+L on Mac) opens a new session, unless a dialog or panel is open or the user is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'l' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (isOpen.current || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      open({});
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <LogCtx.Provider value={open}>
      {children}
      {req && <LogSessionPanel key={key} req={req} onClose={close} onOpen={open} />}
    </LogCtx.Provider>
  );
}

/** A native select with an accessible name (cells' Select has no label prop). Keeps values no longer offered visible. */
function LabeledSelect({
  value,
  options,
  onCommit,
  id,
  label,
  placeholder = '',
  className,
  describedBy,
  selectRef,
}: {
  value: string;
  options: { value: string; label: string }[];
  onCommit: (v: string) => void;
  id?: string;
  label?: string;
  placeholder?: string;
  className?: string;
  describedBy?: string;
  selectRef?: Ref<HTMLSelectElement>;
}) {
  const missing = value && !options.some((o) => o.value === value);
  return (
    <select
      ref={selectRef}
      id={id}
      className={className}
      value={value}
      aria-label={label}
      aria-describedby={describedBy}
      onChange={(e) => onCommit(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {missing && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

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
  // The draft as opened; an edited session counts as changed when it differs from this.
  const [initialJson] = useState(() => JSON.stringify(d));
  const uidBase = useId();
  const panelRef = useRef<HTMLElement>(null);
  const studentRef = useRef<HTMLSelectElement>(null);
  const confirming = useRef(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState('');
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
    window.dispatchEvent(new CustomEvent('slp:session-saved'));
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

  // Unsaved input: any score, level, support, rating or note for a new session; any change for an edit.
  const dirty = editing ? JSON.stringify(d) !== initialJson : stage.current === 'filled';

  /** Close, asking first when there is unsaved input. */
  const requestClose = async () => {
    if (!dirty) return onClose();
    if (confirming.current) return;
    confirming.current = true;
    const ok = await confirm({ title: 'Discard this session?', confirmLabel: 'Discard', danger: true });
    confirming.current = false;
    if (ok) onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A confirm on top owns its keys.
      if (confirming.current || document.querySelector('dialog[open]')) return;
      // Keys inside the inline goal form belong to it (it may re-render before this runs, so check the target).
      if ((e.target as Element | null)?.closest?.('.ls-goal-form')) return;
      // Esc closes an open goal form first, then the panel; Ctrl+Enter waits until the goal form is closed.
      if (e.key === 'Escape') {
        // Without this, the same Escape's close request lands on the confirm that requestClose just opened and cancels it.
        e.preventDefault();
        if (goalFor) setGoalFor('');
        else void requestClose();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !goalFor) save(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Move focus into the panel: the Student picker for a new empty session, else the first Score box.
  useEffect(() => {
    const score = panelRef.current?.querySelector<HTMLInputElement>('.ls-score');
    (d.entries.length && score ? score : studentRef.current ?? panelRef.current)?.focus();
    // Once per open.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Keep Tab / Shift+Tab inside the panel. */
  const trapTab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  const toggleGoal = (k: string) =>
    setExpanded((x) => {
      const n = new Set(x);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const copyNote = (k: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(k);
      setTimeout(() => setCopied((c) => (c === k ? '' : c)), 1600);
    });
  };

  /** "Jayden B." */
  const shortName = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    if (!s) return '';
    return [s.firstName, s.lastName ? `${s.lastName[0]}.` : ''].filter(Boolean).join(' ');
  };

  const weekday = d.date ? new Date(`${d.date}T00:00`).getDay() : -1;
  const weekend = weekday === 0 || weekday === 6;
  const reasonId = `${uidBase}-reason`;
  const titleId = `${uidBase}-title`;
  const removable = d.entries.length > 1 || !editing;

  const previews = buildLogs();

  return (
    <div className="ls-overlay" onMouseDown={(e) => e.target === e.currentTarget && void requestClose()}>
      <aside
        ref={panelRef}
        className="ls-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-area="log_panel"
        onKeyDown={trapTab}
      >
        <header className="ls-head">
          <h2 id={titleId}>
            {editing ? 'Edit session' : 'Log session'}
            {d.entries.length > 1 && (
              <span className="ls-badge">
                <Users size={15} strokeWidth={2.2} aria-hidden /> Group of {d.entries.length}
              </span>
            )}
          </h2>
          <button type="button" className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={() => void requestClose()}>
            <X size={18} strokeWidth={2.2} aria-hidden />
          </button>
        </header>

        <div className="ls-body">
          <div className="field ls-students">
            <label htmlFor={`${uidBase}-student`}>{d.entries.length > 1 ? 'Students' : 'Student'}</label>
            <LabeledSelect
              id={`${uidBase}-student`}
              selectRef={studentRef}
              className="ls-student-pick"
              value=""
              options={addable.map((s) => ({ value: s.id, label: fullName(s) }))}
              placeholder={d.entries.length ? 'Add another student for a group…' : 'Pick a student…'}
              onCommit={addStudent}
            />
            {d.entries.length > 0 && (
              <ul className="ls-chips" aria-label="Students in this session">
                {d.entries.map((e, i) => (
                  <li key={e.studentId} className="ls-chip">
                    {studentName(e.studentId) || '(unknown student)'}
                    {removable && (
                      <button
                        type="button"
                        className="ls-chip-x"
                        aria-label={`Remove ${studentName(e.studentId) || 'student'}`}
                        title="Remove student"
                        onClick={() => removeEntry(i)}
                      >
                        <X size={14} strokeWidth={2.4} aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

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
          </div>
          {weekend && (
            <p className="ls-warn" role="status">
              This date is a {WEEKDAYS[weekday]}. Check it's the day you saw them.
            </p>
          )}

          {d.entries.length === 0 && <p className="muted">Pick a student to start. Pick more to log a group.</p>}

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
            const name = studentName(e.studentId) || '(unknown student)';
            return (
              <section key={e.studentId} className="ls-entry" aria-label={name}>
                <div className="ls-entry-head">
                  <h3>{name}</h3>
                  <LabeledSelect
                    className="ls-att"
                    label={`Attendance for ${name}`}
                    value={e.attendance}
                    options={toOpts(ATTENDANCE_OPTIONS)}
                    onCommit={(attendance) => setEntry(i, { attendance })}
                  />
                  {removable && (
                    <button type="button" className="icon-btn del" title="Remove student" aria-label={`Remove ${name}`} onClick={() => removeEntry(i)}>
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
                          const k = `${e.studentId}-${gi}`;
                          const open = expanded.has(k);
                          const textId = `${uidBase}-goal-${i}-${gi}`;
                          const nick = goal ? goal.nickname || goal.goal : 'unassigned goal';
                          const describedBy = goal?.fullGoal ? textId : undefined;
                          return (
                            <tr key={`${g.goalId}-${gi}`} className={hasData(g) ? 'ls-filled' : undefined}>
                              <td className="ls-goal-name">
                                {goal ? (
                                  <>
                                    <span className="ls-goal-line">
                                      <span>
                                        <b>{goal.goal.replace('Goal ', '')}</b> · {nick}
                                      </span>
                                      {goal.fullGoal && (
                                        <button
                                          type="button"
                                          className={`icon-btn ls-goal-toggle${open ? ' open' : ''}`}
                                          aria-expanded={open}
                                          aria-controls={textId}
                                          aria-label={`${open ? 'Hide' : 'Show'} full goal: ${nick}`}
                                          title={open ? 'Hide full goal' : 'Show full goal'}
                                          onClick={() => toggleGoal(k)}
                                        >
                                          <ChevronDown size={16} strokeWidth={2.2} aria-hidden />
                                        </button>
                                      )}
                                    </span>
                                    {goal.fullGoal && (
                                      <span id={textId} className="ls-goal-text" hidden={!open}>
                                        {goal.fullGoal}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <LabeledSelect
                                    label={`Goal for ${name}`}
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
                                  aria-label={`Score for ${nick}`}
                                  aria-describedby={describedBy}
                                  onChange={(ev) => setGoal(i, gi, { score: ev.target.value })}
                                />
                              </td>
                              <td>
                                <LabeledSelect
                                  label={`Level for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Level…"
                                  value={g.level}
                                  options={toOpts(LEVEL_OPTIONS)}
                                  onCommit={(level) => setGoal(i, gi, { level })}
                                />
                              </td>
                              <td>
                                <LabeledSelect
                                  label={`Support for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Support…"
                                  value={g.support}
                                  options={toOpts(SUPPORT_OPTIONS)}
                                  onCommit={(support) => setGoal(i, gi, { support })}
                                />
                              </td>
                              <td>
                                <LabeledSelect
                                  label={`Rating for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Rating…"
                                  value={g.rating}
                                  options={toOpts(RATING_OPTIONS)}
                                  onCommit={(rating) => setGoal(i, gi, { rating })}
                                />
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

                <label className="ls-notes-label">
                  <span className="ls-sub">Session notes</span>
                  <textarea
                    className="ls-notes"
                    placeholder={d.entries.length > 1 ? `What ${name} worked on` : 'What you worked on'}
                    value={e.notes}
                    rows={2}
                    onChange={(ev) => setEntry(i, { notes: ev.target.value })}
                  />
                </label>
                {seen &&
                  previews[i] &&
                  (() => {
                    const note = progressNote(data, previews[i], studentName(e.studentId));
                    const done = copied === e.studentId;
                    return (
                      <div className="ls-preview">
                        <div className="ls-preview-head">
                          <span className="ls-sub">Note preview</span>
                          <button type="button" className="btn btn-quiet btn-small ls-copy" onClick={() => copyNote(e.studentId, note)}>
                            {done ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2.2} aria-hidden />}
                            {done ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <p>{note}</p>
                      </div>
                    );
                  })()}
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
          {missing ? (
            <span id={reasonId} className="ls-reason" role="status">
              {missing === 'student' ? 'Pick a student first' : 'Add a date'}
            </span>
          ) : (
            <span className="muted ls-hint">{IS_MAC ? 'Cmd' : 'Ctrl'}+Enter to save · Esc to close</span>
          )}
          <button type="button" className="btn" onClick={() => void requestClose()}>
            Cancel
          </button>
          {!editing && nextId && d.entries.length > 0 && (
            <SaveGate form="log_session" missing={missing}>
              <button type="button" className="btn" disabled={!canSave} aria-describedby={missing ? reasonId : undefined} onClick={() => save(true)}>
                Save &amp; next: {shortName(nextId)}
              </button>
            </SaveGate>
          )}
          <SaveGate form="log_session" missing={missing}>
            <button type="button" className="btn btn-primary" disabled={!canSave} aria-describedby={missing ? reasonId : undefined} onClick={() => save(false)}>
              Save
            </button>
          </SaveGate>
        </footer>
      </aside>
    </div>
  );
}
