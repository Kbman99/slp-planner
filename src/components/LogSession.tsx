import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Plus, Users, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { bucket, shouldAskEase, taskEnd, track, useTask, type CancelStage } from '../lib/telemetry';
import { askEase } from './EaseToast';
import { SaveGate } from './SaveGate';
import { useNav, type NavParams, type PageId } from '../lib/nav';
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
  type ObjectiveScore,
  type SessionLog,
} from '../lib/types';
import { NumberInput, Select, toOpts } from './cells';
import { GoalForm } from './GoalForm';

/**
 * Dedicated full-page Session Logger: one workspace for a single student or a group session.
 * Shared fields (date, setting, minutes, and group notes for a group) are entered once at the top.
 * In group sessions, a student bank lets you switch between students one at a time without scrolling,
 * pulling up each student's attendance, goals, objectives, and notes.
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

interface LogSessionContextValue {
  req: OpenRequest;
  sessionKey: number;
  open: (req: OpenRequest) => void;
  close: () => void;
}

const LogCtx = createContext<LogSessionContextValue | null>(null);

export function useLogSession(): (req: OpenRequest) => void {
  const ctx = useContext(LogCtx);
  if (!ctx) throw new Error('useLogSession outside LogSessionProvider');
  return ctx.open;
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
  /** ids of logs that existed when the editor opened (for deleting removed students) */
  originalIds: string[];
}

const WORKED = (attendance: string) => attendance === 'Present' || attendance === 'Makeup' || attendance === '';

const hasObjectiveData = (o: ObjectiveScore) => Boolean(o.score.trim() || o.notes.trim());

const hasData = (g: GoalScore) =>
  Boolean(
    g.score.trim() ||
      g.level ||
      g.rating ||
      g.support ||
      g.notes?.trim() ||
      g.objectives?.some(hasObjectiveData),
  );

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

/** True while the user is typing in a text field (shortcuts must not fire there). */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  if (el.isContentEditable || el.closest('textarea, [contenteditable=""], [contenteditable="true"]')) return true;
  const input = el.closest('input');
  return Boolean(input && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(input.type));
}

export function LogSessionProvider({ children }: { children: ReactNode }) {
  const nav = useNav();
  const [req, setReq] = useState<OpenRequest>({});
  const [sessionKey, setSessionKey] = useState(0);
  const returnToRef = useRef<{ page: PageId; params: NavParams }>({ page: 'sessionLogs', params: {} });

  const open = useCallback(
    (r: OpenRequest) => {
      if (nav.page !== 'logSession') {
        returnToRef.current = { page: nav.page, params: nav.params };
      }
      setReq(r);
      setSessionKey((k) => k + 1);
      nav.go('logSession', {}, 'link');
    },
    [nav],
  );

  const close = useCallback(() => {
    const dest = returnToRef.current;
    nav.go(dest.page === 'logSession' ? 'sessionLogs' : dest.page, dest.params, 'link');
  }, [nav]);

  // Ctrl+L (Cmd+L on Mac) opens the dedicated session logger page, unless already there or inside a dialog/input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'l' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (nav.page === 'logSession' || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      open({});
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav.page, open]);

  const value = useMemo<LogSessionContextValue>(
    () => ({ req, sessionKey, open, close }),
    [req, sessionKey, open, close],
  );

  return <LogCtx.Provider value={value}>{children}</LogCtx.Provider>;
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

/** Dedicated full-page Session Logger route (`page: 'logSession'`). */
export function LogSessionPage() {
  const ctx = useContext(LogCtx);
  if (!ctx) throw new Error('LogSessionPage outside LogSessionProvider');
  return <LogSessionEditor key={ctx.sessionKey} req={ctx.req} onClose={ctx.close} onOpen={ctx.open} />;
}

function LogSessionEditor({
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
  const [initialJson] = useState(() => JSON.stringify(d));
  const [activeIdx, setActiveIdx] = useState(0);
  const uidBase = useId();
  const pageRef = useRef<HTMLDivElement>(null);
  const studentRef = useRef<HTMLSelectElement>(null);
  const confirming = useRef(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState('');
  const editing = d.originalIds.length > 0;

  // Keep activeIdx in bounds whenever students are added or removed.
  const safeIdx = d.entries.length ? Math.min(activeIdx, d.entries.length - 1) : 0;
  useEffect(() => {
    if (safeIdx !== activeIdx) setActiveIdx(safeIdx);
  }, [safeIdx, activeIdx]);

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
  // Only enrolled, non-dismissed students can be added to a session.
  const addable = sortStudents(
    data.students.filter(
      (s) => !s.dismissed && s.enrolled !== false && (s.firstName || s.lastName) && !inDraft.has(s.id),
    ),
  );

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
      entries: x.entries.map((e, j) =>
        j === i ? { ...e, goals: e.goals.map((g, k) => (k === gi ? { ...g, ...p } : g)) } : e,
      ),
    }));

  const setObjectiveScore = (i: number, gi: number, objectiveId: string, patch: Partial<ObjectiveScore>) =>
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) => {
        if (j !== i) return e;
        return {
          ...e,
          goals: e.goals.map((g, k) => {
            if (k !== gi) return g;
            const cur = g.objectives ?? [];
            const exists = cur.some((o) => o.objectiveId === objectiveId);
            const next = exists
              ? cur.map((o) => (o.objectiveId === objectiveId ? { ...o, ...patch } : o))
              : [...cur, { objectiveId, score: '', notes: '', ...patch }];
            return { ...g, objectives: next };
          }),
        };
      }),
    }));

  // Inline "Add goal" form: the student whose entry shows it, or '' when closed.
  const [goalFor, setGoalFor] = useState('');
  const blankGoal = (studentId: string): Goal => {
    const used = new Set(
      data.goals
        .filter((g) => g.studentId === studentId && g.status !== 'Mastered' && g.status !== 'Discontinued')
        .map((g) => g.goal),
    );
    return { ...newGoal(), studentId, start: d.date, goal: GOAL_NUMBERS.find((n) => !used.has(n)) ?? '' };
  };
  const saveGoal = (g: Goal) => {
    add('goals', g);
    taskEnd('add_goal', 'done');
    const withGoal = { ...data, goals: [...data.goals, g] };
    setD((x) => ({
      ...x,
      entries: x.entries.map((e) =>
        e.studentId === g.studentId ? { ...e, goals: syncGoals(withGoal, e.goals, e.studentId, x.date) } : e,
      ),
    }));
    setGoalFor('');
  };
  const setDate = (date: string) =>
    setD((x) => ({
      ...x,
      date,
      entries: x.entries.map((e) => ({ ...e, goals: syncGoals(data, e.goals, e.studentId, date) })),
    }));
  const addStudent = (id: string) => {
    if (!id) return;
    setD((x) => {
      const entries = [...x.entries, newEntry(data, id, x.date)];
      const s = data.students.find((y) => y.id === id);
      return {
        ...x,
        entries,
        setting: entries.length > 1 && (!x.setting || x.setting === 'Individual') ? 'Group' : x.setting,
        minutes: x.minutes ?? s?.serviceMinutes ?? null,
      };
    });
    // Jump straight to the newly added student so the user can enter their data immediately.
    setActiveIdx(d.entries.length);
  };
  const removeEntry = (i: number) => {
    setD((x) => ({ ...x, entries: x.entries.filter((_, j) => j !== i) }));
    if (i < activeIdx) setActiveIdx((cur) => Math.max(0, cur - 1));
    else if (i === activeIdx) setActiveIdx((cur) => Math.max(0, Math.min(cur, d.entries.length - 2)));
  };

  /** Clean goal score before saving (drop blank objectives and empty optional fields). */
  const cleanGoalScore = (g: GoalScore): GoalScore => {
    const filledObjs = (g.objectives ?? []).filter(hasObjectiveData);
    const out: GoalScore = {
      goalId: g.goalId,
      score: g.score,
      level: g.level,
      rating: g.rating,
      support: g.support,
    };
    if (g.notes?.trim()) out.notes = g.notes.trim();
    if (filledObjs.length) out.objectives = filledObjs;
    return out;
  };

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
      goals: WORKED(e.attendance) ? e.goals.filter(hasData).map(cleanGoalScore) : [],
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

  const dirty = editing ? JSON.stringify(d) !== initialJson : stage.current === 'filled';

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
      if (confirming.current || document.querySelector('dialog[open]')) return;
      if ((e.target as Element | null)?.closest?.('.ls-goal-form')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (goalFor) setGoalFor('');
        else void requestClose();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !goalFor) save(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const score = pageRef.current?.querySelector<HTMLInputElement>('.ls-score');
    (d.entries.length && score ? score : studentRef.current)?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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

  const shortName = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    if (!s) return '';
    return [s.firstName, s.lastName ? `${s.lastName[0]}.` : ''].filter(Boolean).join(' ');
  };

  const weekday = d.date ? new Date(`${d.date}T00:00`).getDay() : -1;
  const weekend = weekday === 0 || weekday === 6;
  const reasonId = `${uidBase}-reason`;
  const removable = d.entries.length > 1 || !editing;

  const previews = buildLogs();
  const activeEntry = d.entries[safeIdx];
  const activeSeen = activeEntry ? WORKED(activeEntry.attendance) : true;
  const activeName = activeEntry ? studentName(activeEntry.studentId) || '(unknown student)' : '';

  const entryHasInput = (e: Entry) => Boolean(e.notes.trim() || e.goals.some(hasData) || (e.attendance && e.attendance !== 'Present'));

  return (
    <div ref={pageRef} className="page ls-page" data-area="log_panel">
      <div className="page-head ls-page-head">
        <div className="ls-head-left">
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void requestClose()}>
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden /> Back
          </button>
          <h1>
            {editing ? 'Edit session' : 'Log session'}
            {d.entries.length > 1 && (
              <span className="ls-badge">
                <Users size={15} strokeWidth={2.2} aria-hidden /> Group of {d.entries.length}
              </span>
            )}
          </h1>
        </div>
        <div className="ls-head-actions">
          {editing && (
            <button type="button" className="btn btn-danger" onClick={deleteAll}>
              Delete
            </button>
          )}
          <button type="button" className="btn" onClick={() => void requestClose()}>
            Cancel
          </button>
          {!editing && nextId && d.entries.length > 0 && (
            <SaveGate form="log_session" missing={missing}>
              <button
                type="button"
                className="btn"
                disabled={!canSave}
                aria-describedby={missing ? reasonId : undefined}
                onClick={() => save(true)}
              >
                Save &amp; next: {shortName(nextId)}
              </button>
            </SaveGate>
          )}
          <SaveGate form="log_session" missing={missing}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSave}
              aria-describedby={missing ? reasonId : undefined}
              onClick={() => save(false)}
            >
              Save session
            </button>
          </SaveGate>
        </div>
      </div>

      {/* Shared session metadata bar */}
      <section className="card ls-meta-card" aria-label="Session details">
        <div className="ls-meta-grid">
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
          <div className="field ls-meta-add">
            <label htmlFor={`${uidBase}-student`}>
              {d.entries.length ? 'Add student to session' : 'Pick a student'}
            </label>
            <LabeledSelect
              id={`${uidBase}-student`}
              selectRef={studentRef}
              className="ls-student-pick"
              value=""
              options={addable.map((s) => ({ value: s.id, label: fullName(s) }))}
              placeholder={d.entries.length ? '+ Add student for group…' : 'Pick a student…'}
              onCommit={addStudent}
            />
          </div>
        </div>
        {weekend && (
          <p className="ls-warn" role="status">
            This date is a {WEEKDAYS[weekday]}. Check it&apos;s the day you saw them.
          </p>
        )}
      </section>

      {/* Shared Group Notes (for group sessions) */}
      {(d.entries.length > 1 || d.groupNotes) && (
        <section className="card ls-group-card" aria-label="Group notes">
          <label className="field ls-group-notes">
            <span>
              <strong>{d.entries.length > 1 ? 'Group notes' : 'Group notes (from when this was a group)'}</strong>{' '}
              {d.entries.length > 1 && (
                <span className="muted">Applies to all {d.entries.length} students in this session</span>
              )}
            </span>
            <textarea
              className="ls-group-text"
              placeholder="Activity, theme, or notes shared across the whole group…"
              value={d.groupNotes}
              rows={2}
              onChange={(ev) => setD((x) => ({ ...x, groupNotes: ev.target.value }))}
            />
          </label>
        </section>
      )}

      {/* Student Bank: switch between students one at a time without scrolling */}
      {d.entries.length > 0 ? (
        <>
          <nav className="ls-bank" aria-label="Students in this session">
            <div className="ls-bank-list" role="tablist" aria-label="Select student to log">
              {d.entries.map((e, i) => {
                const name = studentName(e.studentId) || '(unknown student)';
                const isActive = i === safeIdx;
                const filled = entryHasInput(e);
                const attShort = e.attendance && e.attendance !== 'Present' ? e.attendance : '';
                return (
                  <div key={e.studentId} className={`ls-bank-pill${isActive ? ' active' : ''}`}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className="ls-bank-btn"
                      onClick={() => {
                        setActiveIdx(i);
                        setGoalFor('');
                      }}
                    >
                      <span className={`ls-bank-dot${filled ? ' filled' : ''}`} aria-hidden />
                      <span className="ls-bank-name">{name}</span>
                      {attShort && <span className="ls-bank-att">{attShort}</span>}
                    </button>
                    {removable && (
                      <button
                        type="button"
                        className="ls-bank-x"
                        aria-label={`Remove ${name}`}
                        title={`Remove ${name}`}
                        onClick={() => removeEntry(i)}
                      >
                        <X size={13} strokeWidth={2.4} aria-hidden />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {d.entries.length > 1 && (
              <div className="ls-bank-nav">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  disabled={safeIdx === 0}
                  onClick={() => {
                    setActiveIdx((i) => Math.max(0, i - 1));
                    setGoalFor('');
                  }}
                >
                  <ChevronLeft size={15} aria-hidden /> Prev
                </button>
                <span className="muted ls-bank-pos">
                  {safeIdx + 1} / {d.entries.length}
                </span>
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  disabled={safeIdx >= d.entries.length - 1}
                  onClick={() => {
                    setActiveIdx((i) => Math.min(d.entries.length - 1, i + 1));
                    setGoalFor('');
                  }}
                >
                  Next <ChevronRight size={15} aria-hidden />
                </button>
              </div>
            )}
          </nav>

          {/* Single-student workspace */}
          {activeEntry && (
            <section className="card ls-workspace" aria-label={activeName}>
              <div className="ls-ws-head">
                <div className="ls-ws-title">
                  <h2>{activeName}</h2>
                  {d.entries.length > 1 && (
                    <span className="muted">
                      Student {safeIdx + 1} of {d.entries.length}
                    </span>
                  )}
                </div>
                <label className="ls-ws-att">
                  <span className="muted">Attendance</span>
                  <LabeledSelect
                    className="ls-att"
                    label={`Attendance for ${activeName}`}
                    value={activeEntry.attendance}
                    options={toOpts(ATTENDANCE_OPTIONS)}
                    onCommit={(attendance) => setEntry(safeIdx, { attendance })}
                  />
                </label>
              </div>

              {activeSeen ? (
                <div className="ls-goals-section">
                  {activeEntry.goals.length > 0 ? (
                    <div className="ls-goals-stack">
                      {activeEntry.goals.map((g, gi) => {
                        const goal = goalById.get(g.goalId);
                        const k = `${activeEntry.studentId}-${gi}`;
                        const open = expanded.has(k);
                        const textId = `${uidBase}-goal-${safeIdx}-${gi}`;
                        const nick = goal ? goal.nickname || goal.goal : 'unassigned goal';
                        const describedBy = goal?.fullGoal ? textId : undefined;
                        const activeObjectives = (goal?.objectives ?? []).filter(
                          (o) =>
                            o.status !== 'Mastered' &&
                            o.status !== 'Discontinued',
                        );
                        // Also include any objective that already has saved session data even if now mastered.
                        const objScoreMap = new Map((g.objectives ?? []).map((o) => [o.objectiveId, o]));
                        const shownObjectives = [
                          ...activeObjectives,
                          ...(goal?.objectives ?? []).filter(
                            (o) =>
                              !activeObjectives.some((a) => a.id === o.id) &&
                              objScoreMap.has(o.id) &&
                              hasObjectiveData(objScoreMap.get(o.id)!),
                          ),
                        ];

                        return (
                          <div key={`${g.goalId}-${gi}`} className={`ls-goal-card${hasData(g) ? ' ls-filled' : ''}`}>
                            <div className="ls-goal-card-head">
                              {goal ? (
                                <div className="ls-goal-title-wrap">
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
                                  {goal.notes?.trim() && (
                                    <span className="ls-goal-standing-note">Goal note: {goal.notes}</span>
                                  )}
                                </div>
                              ) : (
                                <LabeledSelect
                                  label={`Goal for ${activeName}`}
                                  value=""
                                  placeholder="(no goal) — assign…"
                                  options={activeGoals(data, activeEntry.studentId, d.date).map((x) => ({
                                    value: x.id,
                                    label: `${x.goal.replace('Goal ', '')} · ${x.nickname || x.goal}`,
                                  }))}
                                  onCommit={(goalId) => setGoal(safeIdx, gi, { goalId })}
                                />
                              )}
                            </div>

                            <div className="ls-goal-inputs">
                              <label className="ls-mini-field">
                                <span>Score</span>
                                <input
                                  className="ls-score"
                                  value={g.score}
                                  placeholder="8/10, 80%"
                                  aria-label={`Score for ${nick}`}
                                  aria-describedby={describedBy}
                                  onChange={(ev) => setGoal(safeIdx, gi, { score: ev.target.value })}
                                />
                              </label>
                              <label className="ls-mini-field">
                                <span>Level</span>
                                <LabeledSelect
                                  label={`Level for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Level…"
                                  value={g.level}
                                  options={toOpts(LEVEL_OPTIONS)}
                                  onCommit={(level) => setGoal(safeIdx, gi, { level })}
                                />
                              </label>
                              <label className="ls-mini-field">
                                <span>Support</span>
                                <LabeledSelect
                                  label={`Support for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Support…"
                                  value={g.support}
                                  options={toOpts(SUPPORT_OPTIONS)}
                                  onCommit={(support) => setGoal(safeIdx, gi, { support })}
                                />
                              </label>
                              <label className="ls-mini-field">
                                <span>Rating</span>
                                <LabeledSelect
                                  label={`Rating for ${nick}`}
                                  describedBy={describedBy}
                                  placeholder="Rating…"
                                  value={g.rating}
                                  options={toOpts(RATING_OPTIONS)}
                                  onCommit={(rating) => setGoal(safeIdx, gi, { rating })}
                                />
                              </label>
                            </div>

                            <label className="ls-goal-note-field">
                              <span>Goal notes (this session)</span>
                              <input
                                value={g.notes ?? ''}
                                placeholder={`Session notes for ${nick}…`}
                                onChange={(ev) => setGoal(safeIdx, gi, { notes: ev.target.value })}
                              />
                            </label>

                            {shownObjectives.length > 0 && (
                              <div className="ls-obj-list" aria-label={`Objectives for ${nick}`}>
                                <div className="ls-obj-head">Objectives</div>
                                {shownObjectives.map((obj, oi) => {
                                  const os = objScoreMap.get(obj.id) ?? { objectiveId: obj.id, score: '', notes: '' };
                                  const objFilled = hasObjectiveData(os);
                                  return (
                                    <div key={obj.id} className={`ls-obj-row${objFilled ? ' is-filled' : ''}`}>
                                      <div className="ls-obj-label">
                                        <span className="ls-obj-text">
                                          <b>{oi + 1}.</b> {obj.text || 'Untitled objective'}
                                        </span>
                                        {obj.notes.trim() && (
                                          <span className="ls-obj-standing">{obj.notes}</span>
                                        )}
                                      </div>
                                      <input
                                        className="ls-obj-score"
                                        value={os.score}
                                        placeholder="Score (e.g. 7/10)"
                                        aria-label={`Score for objective ${oi + 1}`}
                                        onChange={(ev) =>
                                          setObjectiveScore(safeIdx, gi, obj.id, { score: ev.target.value })
                                        }
                                      />
                                      <input
                                        className="ls-obj-notes"
                                        value={os.notes}
                                        placeholder="Objective notes…"
                                        aria-label={`Notes for objective ${oi + 1}`}
                                        onChange={(ev) =>
                                          setObjectiveScore(safeIdx, gi, obj.id, { notes: ev.target.value })
                                        }
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    goalFor !== activeEntry.studentId && (
                      <p className="muted">No active goals yet for {activeName}.</p>
                    )
                  )}

                  {goalFor === activeEntry.studentId ? (
                    <div className="ls-goal-form">
                      <GoalForm
                        goal={blankGoal(activeEntry.studentId)}
                        isNew
                        source="log_panel"
                        onSave={saveGoal}
                        onCancel={() => setGoalFor('')}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small ls-add-goal"
                      onClick={() => setGoalFor(activeEntry.studentId)}
                    >
                      <Plus size={16} strokeWidth={2.2} aria-hidden /> Add goal
                    </button>
                  )}
                </div>
              ) : (
                <p className="muted">Not seen ({activeEntry.attendance}) — no goals to score.</p>
              )}

              <label className="ls-notes-label">
                <span className="ls-sub">
                  {d.entries.length > 1 ? `Individual notes for ${activeName}` : 'Session notes'}
                </span>
                <textarea
                  className="ls-notes"
                  placeholder={d.entries.length > 1 ? `Notes specific to ${activeName}…` : 'What you worked on…'}
                  value={activeEntry.notes}
                  rows={3}
                  onChange={(ev) => setEntry(safeIdx, { notes: ev.target.value })}
                />
              </label>

              {activeSeen &&
                previews[safeIdx] &&
                (() => {
                  const note = progressNote(data, previews[safeIdx], activeName);
                  const done = copied === activeEntry.studentId;
                  return (
                    <div className="ls-preview">
                      <div className="ls-preview-head">
                        <span className="ls-sub">Generated note preview</span>
                        <button
                          type="button"
                          className="btn btn-quiet btn-small ls-copy"
                          onClick={() => copyNote(activeEntry.studentId, note)}
                        >
                          {done ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2.2} aria-hidden />}
                          {done ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <p>{note}</p>
                    </div>
                  );
                })()}
            </section>
          )}
        </>
      ) : (
        <div className="card ls-empty">
          <p className="muted">Pick a student above to start logging. Add more students anytime for a group session.</p>
        </div>
      )}

      {/* Bottom footer bar */}
      <footer className="ls-page-foot">
        {missing ? (
          <span id={reasonId} className="ls-reason" role="status">
            {missing === 'student' ? 'Pick a student first' : 'Add a date'}
          </span>
        ) : (
          <span className="muted ls-hint">{IS_MAC ? 'Cmd' : 'Ctrl'}+Enter to save · Esc to go back</span>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => void requestClose()}>
          Cancel
        </button>
        {!editing && nextId && d.entries.length > 0 && (
          <SaveGate form="log_session" missing={missing}>
            <button
              type="button"
              className="btn"
              disabled={!canSave}
              aria-describedby={missing ? reasonId : undefined}
              onClick={() => save(true)}
            >
              Save &amp; next: {shortName(nextId)}
            </button>
          </SaveGate>
        )}
        <SaveGate form="log_session" missing={missing}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSave}
            aria-describedby={missing ? reasonId : undefined}
            onClick={() => save(false)}
          >
            Save session
          </button>
        </SaveGate>
      </footer>
    </div>
  );
}
