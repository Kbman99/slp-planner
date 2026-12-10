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
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Plus, UserMinus, Users } from 'lucide-react';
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
 * Dedicated full-page Session Logger: one calm workspace for a single student or a group session.
 * Shared fields (date, setting, minutes, and group notes for a group) sit at the top.
 * A dedicated Student Bank lets you switch between students with zero risk of accidental removal;
 * removing a student is an explicit action inside that student's header (with confirmation if data was entered).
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

  const safeIdx = d.entries.length ? Math.min(activeIdx, d.entries.length - 1) : 0;
  useEffect(() => {
    if (safeIdx !== activeIdx) setActiveIdx(safeIdx);
  }, [safeIdx, activeIdx]);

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

  // Students still to see this week (for quick-start picks and Save & next).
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
    setActiveIdx(d.entries.length);
  };

  /** Deliberate removal from the active student header, confirming first if they already have scores or notes. */
  const requestRemoveEntry = async (i: number) => {
    const entry = d.entries[i];
    if (!entry) return;
    const name = studentName(entry.studentId) || 'this student';
    const hasWork = Boolean(entry.notes.trim() || entry.goals.some(hasData));
    if (hasWork) {
      if (confirming.current) return;
      confirming.current = true;
      const ok = await confirm({
        title: `Remove ${name} from this session?`,
        message: 'Their goal scores and notes for this session will be discarded.',
        confirmLabel: 'Remove student',
        danger: true,
      });
      confirming.current = false;
      if (!ok) return;
    }
    setD((x) => ({ ...x, entries: x.entries.filter((_, j) => j !== i) }));
    setGoalFor('');
    if (i < activeIdx) setActiveIdx((cur) => Math.max(0, cur - 1));
    else if (i === activeIdx) setActiveIdx((cur) => Math.max(0, Math.min(cur, d.entries.length - 2)));
  };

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

  const entrySummary = (e: Entry) => {
    if (e.attendance && !WORKED(e.attendance)) return e.attendance;
    const scored = e.goals.filter(hasData).length;
    if (scored > 0) return `${scored} of ${e.goals.length} ${e.goals.length === 1 ? 'goal' : 'goals'}`;
    if (e.notes.trim()) return 'Notes added';
    return e.attendance === 'Makeup' ? 'Makeup' : 'Not logged yet';
  };
  const entryDone = (e: Entry) => Boolean(e.notes.trim() || e.goals.some(hasData) || (e.attendance && !WORKED(e.attendance)));

  const quickStart = toSee.filter((t) => !inDraft.has(t.studentId)).slice(0, 6);

  return (
    <div ref={pageRef} className="page ls-page" data-area="log_panel">
      {/* Clean top bar */}
      <header className="ls-page-head">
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
      </header>

      {/* Flat session details strip (hairline separated, no stacked card) */}
      <section className="ls-details-bar" aria-label="Session details">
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
      </section>
      {weekend && (
        <p className="ls-warn" role="status">
          This date is a {WEEKDAYS[weekday]}. Check it&apos;s the day you saw them.
        </p>
      )}

      {/* Shared Group Notes (sunken tint band, shown when 2+ students) */}
      {(d.entries.length > 1 || d.groupNotes) && (
        <section className="ls-group-band" aria-label="Group notes">
          <label className="field ls-group-notes">
            <span>
              <strong>{d.entries.length > 1 ? 'Group notes' : 'Group notes (from when this was a group)'}</strong>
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

      {/* Main split workspace: Student Bank (pure selection, zero X) + Active Student pane */}
      {d.entries.length > 0 ? (
        <div className="ls-split">
          <aside className="ls-roster" aria-label="Students in this session">
            <div className="ls-roster-head">
              <h2>Students</h2>
              <span className="muted ls-roster-count">{d.entries.length}</span>
            </div>
            <div className="ls-roster-list" role="tablist" aria-label="Choose a student">
              {d.entries.map((e, i) => {
                const name = studentName(e.studentId) || '(unknown student)';
                const isActive = i === safeIdx;
                const done = entryDone(e);
                const missed = Boolean(e.attendance && !WORKED(e.attendance));
                return (
                  <button
                    key={e.studentId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`ls-roster-item${isActive ? ' active' : ''}`}
                    onClick={() => {
                      setActiveIdx(i);
                      setGoalFor('');
                    }}
                  >
                    <span className={`ls-roster-state${missed ? ' is-missed' : done ? ' is-done' : ''}`} aria-hidden>
                      {done && !missed ? <Check size={12} strokeWidth={3} /> : null}
                    </span>
                    <span className="ls-roster-text">
                      <span className="ls-roster-name">{name}</span>
                      <span className="ls-roster-sub">{entrySummary(e)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="ls-roster-add">
              <LabeledSelect
                id={`${uidBase}-student`}
                selectRef={studentRef}
                className="ls-student-pick"
                label="Add student to session"
                value=""
                options={addable.map((s) => ({ value: s.id, label: fullName(s) }))}
                placeholder="+ Add student…"
                onCommit={addStudent}
              />
            </div>
          </aside>

          {/* Active student workspace */}
          {activeEntry && (
            <section className="ls-active-pane" aria-label={activeName}>
              <header className="ls-ws-head">
                <div className="ls-ws-title">
                  <h2>{activeName}</h2>
                  {d.entries.length > 1 && (
                    <span className="muted ls-ws-pos">
                      {safeIdx + 1} of {d.entries.length}
                    </span>
                  )}
                </div>

                <div className="ls-ws-controls">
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

                  {d.entries.length > 1 && (
                    <div className="ls-ws-step" role="group" aria-label="Switch student">
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={safeIdx === 0}
                        title="Previous student"
                        aria-label="Previous student"
                        onClick={() => {
                          setActiveIdx((i) => Math.max(0, i - 1));
                          setGoalFor('');
                        }}
                      >
                        <ChevronLeft size={17} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={safeIdx >= d.entries.length - 1}
                        title="Next student"
                        aria-label="Next student"
                        onClick={() => {
                          setActiveIdx((i) => Math.min(d.entries.length - 1, i + 1));
                          setGoalFor('');
                        }}
                      >
                        <ChevronRight size={17} aria-hidden />
                      </button>
                    </div>
                  )}

                  {removable && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small ls-remove-student"
                      title={`Remove ${activeName} from this session`}
                      onClick={() => void requestRemoveEntry(safeIdx)}
                    >
                      <UserMinus size={15} strokeWidth={2.2} aria-hidden /> Remove
                    </button>
                  )}
                </div>
              </header>

              {activeSeen ? (
                <div className="ls-goals-section">
                  {activeEntry.goals.length > 0 ? (
                    <div className="ls-goals-list">
                      {activeEntry.goals.map((g, gi) => {
                        const goal = goalById.get(g.goalId);
                        const k = `${activeEntry.studentId}-${gi}`;
                        const open = expanded.has(k);
                        const textId = `${uidBase}-goal-${safeIdx}-${gi}`;
                        const nick = goal ? goal.nickname || goal.goal : 'unassigned goal';
                        const describedBy = goal?.fullGoal ? textId : undefined;
                        const activeObjectives = (goal?.objectives ?? []).filter(
                          (o) => o.status !== 'Mastered' && o.status !== 'Discontinued',
                        );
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
                          <div key={`${g.goalId}-${gi}`} className={`ls-goal-item${hasData(g) ? ' ls-filled' : ''}`}>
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
                              <span>Goal notes</span>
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
                  {d.entries.length > 1 ? `Notes for ${activeName}` : 'Session notes'}
                </span>
                <textarea
                  className="ls-notes"
                  placeholder={d.entries.length > 1 ? `What ${activeName} worked on…` : 'What you worked on…'}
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
                    <details className="ls-preview-details">
                      <summary>
                        <ChevronDown size={15} strokeWidth={2.2} aria-hidden />
                        <span>Generated note preview</span>
                        <span className="spacer" />
                        <button
                          type="button"
                          className="btn btn-quiet btn-small ls-copy"
                          onClick={(ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            copyNote(activeEntry.studentId, note);
                          }}
                        >
                          {done ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2.2} aria-hidden />}
                          {done ? 'Copied' : 'Copy'}
                        </button>
                      </summary>
                      <p className="ls-preview-body">{note}</p>
                    </details>
                  );
                })()}
            </section>
          )}
        </div>
      ) : (
        <section className="ls-start-empty" aria-label="Choose a student">
          <h2>Who did you see?</h2>
          <p className="muted">Pick a student to start logging, or add several for a group session.</p>
          <div className="ls-start-picker">
            <LabeledSelect
              id={`${uidBase}-student`}
              selectRef={studentRef}
              className="ls-student-pick"
              label="Pick a student"
              value=""
              options={addable.map((s) => ({ value: s.id, label: fullName(s) }))}
              placeholder="Pick a student…"
              onCommit={addStudent}
            />
          </div>
          {quickStart.length > 0 && (
            <div className="ls-quick-picks">
              <span className="muted">Still to see this week:</span>
              <div className="ls-quick-chips">
                {quickStart.map((t) => (
                  <button
                    key={t.studentId}
                    type="button"
                    className="btn btn-small"
                    onClick={() => addStudent(t.studentId)}
                  >
                    <Plus size={14} strokeWidth={2.2} aria-hidden /> {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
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
