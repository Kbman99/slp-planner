import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  History,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { commitFocusedField, useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { bucket, shouldAskEase, taskEnd, track, useTask, type CancelStage } from '../lib/telemetry';
import { askEase } from './EaseToast';
import { SaveGate } from './SaveGate';
import { useNav, type NavParams, type PageId } from '../lib/nav';
import { useDialogs } from './Dialog';
import { newGoal, newSessionLog, uid } from '../lib/defaults';
import { fmtDate, fmtMD, mondayOf, parseISO, toISO, todayISO, today } from '../lib/dates';
import { canHaveSessions, findPerson, listName, listShortName, parseScore, scoreLabel, sortStudents } from '../lib/people';
import { goalCriterion, goalDataNudge, goalProgress, isArticulationGoal, stampMastered } from '../lib/goalProgress';
import { progressNote } from '../lib/billing';
import { nextUp, stillToSee } from '../lib/sessionNext';
import { fromTimeInput, plansOn, toTimeInput } from '../lib/schedule';
import {
  activeGoals,
  draftFor,
  hasData,
  hasObjectiveData,
  lastSetting,
  liveDrafts,
  matchingDraft,
  newEntry,
  normalizePlannedOccurrence,
  normalizeStartMinute,
  planFor,
  plannedOpenRequest,
  startingDefaults,
  syncGoals,
  type OpenRequest,
} from '../lib/sessionDraft';
import { gapWords, inFinalize, sessionGaps, type SessionGap } from '../lib/sessionGaps';
import {
  ATTENDANCE_OPTIONS,
  GOAL_NUMBERS,
  LEVEL_OPTIONS,
  POSITION_LEVELS,
  POSITION_OPTIONS,
  levelText,
  RATING_OPTIONS,
  SETTING_OPTIONS,
  SUPPORT_OPTIONS,
  type AppData,
  type Goal,
  type GoalScore,
  type ObjectiveScore,
  type PlannedSession,
  type SessionDraft,
  type SessionDraftBody as Draft,
  type SessionDraftEntry as Entry,
  type SessionLog,
} from '../lib/types';
import { NumberInput, Select, toOpts } from './cells';
import { IS_MAC, MOD } from './Page';
import { StudentPicker } from './StudentPicker';
import { GoalDrawer } from './GoalDrawer';

/**
 * Dedicated full-page Session Logger:
 * - Auto-saves unfinished sessions as drafts in the planner's data (so the app lock covers them);
 *   leave and resume anytime from the sidebar. Several can be open at once.
 * - Live therapy stays focused on attendance, +/- trial tallies, objectives, and notes;
 *   Level / Support / Rating are tucked away during the session and finalized together in a
 *   clean end-of-session Finalize modal.
 */

type RemovedStudent = SessionDraft['removed'][number];

/** Active goals that an unassigned goal row can be assigned to without colliding with an already-scored row. */
export function assignableGoalsForRow(data: AppData, entry: Entry, gi: number, date: string): Goal[] {
  const scoredGoalIds = new Set(
    entry.goals
      .filter((row, idx) => idx !== gi && row.goalId && hasData(row))
      .map((row) => row.goalId),
  );
  return activeGoals(data, entry.studentId, date).filter((g) => !scoredGoalIds.has(g.id));
}

/** Assign `goalId` to row `gi`, dropping any blank duplicate row for that goal and refusing to collide with a scored one. */
export function assignGoalToRow(goals: readonly GoalScore[], gi: number, goalId: string): GoalScore[] {
  if (!goalId || gi < 0 || gi >= goals.length) return [...goals];
  if (goals.some((row, idx) => idx !== gi && row.goalId === goalId && hasData(row))) return [...goals];
  return goals.flatMap((row, idx) => {
    if (idx === gi) return [{ ...row, goalId }];
    if (row.goalId === goalId && !hasData(row)) return [];
    return [row];
  });
}

/** Restore a removed student into the draft (replacing an existing row for that student if one was re-added). */
export function undoRemovedStudentInDraft(
  data: AppData,
  draft: Draft,
  last: RemovedStudent,
): { draft: Draft; activeIdx: number } {
  const restored: Entry = {
    ...last.entry,
    goals: syncGoals(data, last.entry.goals, last.entry.studentId, draft.date),
  };
  const existingIdx = draft.entries.findIndex((e) => e.studentId === last.entry.studentId);
  if (existingIdx >= 0) {
    return {
      draft: {
        ...draft,
        entries: draft.entries.map((e, idx) => (idx === existingIdx ? restored : e)),
      },
      activeIdx: existingIdx,
    };
  }
  const pos = Math.min(last.index, draft.entries.length);
  return {
    draft: {
      ...draft,
      entries: [...draft.entries.slice(0, pos), restored, ...draft.entries.slice(pos)],
    },
    activeIdx: pos,
  };
}

/** Pop the most recently removed entry for `studentId`, if any, so re-adding restores their scores, notes, and logId/billed state. */
export function takeRemovedStudent(
  removedStack: readonly RemovedStudent[],
  studentId: string,
): { restored: Entry | null; nextRemoved: RemovedStudent[] } {
  for (let i = removedStack.length - 1; i >= 0; i--) {
    if (removedStack[i].entry.studentId === studentId) {
      return {
        restored: removedStack[i].entry,
        nextRemoved: [...removedStack.slice(0, i), ...removedStack.slice(i + 1)],
      };
    }
  }
  return { restored: null, nextRemoved: [...removedStack] };
}

/** "Ana R., Leo M. · 12/10" (includes local start time when set). */
function draftLabel(data: AppData, x: SessionDraft): string {
  const names = x.draft.entries
    .map((e) => findPerson(data, e.studentId)?.rec)
    .filter((s) => s !== undefined)
    .map((s) => listShortName(data, s));
  const start = normalizeStartMinute(x.draft.startMinute);
  return [names.join(', '), x.draft.date && fmtMD(x.draft.date), start !== null && fmtTime(start)].filter(Boolean).join(' · ');
}

/** The page the logger was opened from: where closing returns to, and what its usage count is credited to. */
export interface LoggerEntry {
  page: PageId;
  params: NavParams;
}

/** Opening another session from inside the logger (Save & next, resuming a draft) keeps the original entry page. */
export const loggerEntry = (nav: LoggerEntry, current: LoggerEntry): LoggerEntry =>
  nav.page === 'logSession' ? current : { page: nav.page, params: nav.params };

interface LogSessionContextValue {
  req: OpenRequest;
  entryPage: PageId;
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

/** Unfinished sessions for the sidebar; resume opens the only one, or the logger's list of them. */
export function useSessionDrafts(): { labels: string[]; resume: () => void } {
  const open = useLogSession();
  const { data } = useStore();
  const drafts = liveDrafts(data);
  return {
    labels: drafts.map((x) => draftLabel(data, x)),
    resume: () => open(drafts.length === 1 ? { draftId: drafts[0].id } : {}),
  };
}

const WORKED = (attendance: string) => attendance === 'Present' || attendance === 'Makeup' || attendance === '';
const QUICK_MINUTES = [15, 20, 30] as const;
const QUICK_ATTENDANCE = [
  { value: 'Present', label: 'Present' },
  { value: 'Makeup', label: 'Makeup' },
  { value: 'Student Absent', label: 'Absent' },
] as const;
const OTHER_ATTENDANCE = ATTENDANCE_OPTIONS.filter(
  (a) => !QUICK_ATTENDANCE.some((q) => q.value === a),
);

function cleanGoalScoreFor(
  studentId: string,
  g: GoalScore,
  gi: number,
  skippedGoals: ReadonlySet<string>,
  skippedObjectives: ReadonlySet<string>,
): GoalScore | null {
  const goalKey = `${studentId}-${g.goalId || gi}`;
  if (skippedGoals.has(goalKey)) return null;
  const filledObjs = (g.objectives ?? []).filter(
    (o) => !skippedObjectives.has(`${goalKey}-${o.objectiveId}`) && hasObjectiveData(o),
  );
  const out: GoalScore = {
    goalId: g.goalId,
    score: g.score,
    level: g.level,
    rating: g.rating,
    support: g.support,
  };
  if (g.position) out.position = g.position;
  if (g.notes?.trim()) out.notes = g.notes.trim();
  if (filledObjs.length) out.objectives = filledObjs;
  return hasData(out) ? out : null;
}

/** Build saved SessionLog records from the current logger draft, preserving billed state, optional startMinute, and explicit plannedOccurrence. */
export function buildSessionLogsFromDraft(
  data: Pick<AppData, 'sessionLogs'>,
  d: Draft,
  skippedGoals: ReadonlySet<string>,
  skippedObjectives: ReadonlySet<string>,
): SessionLog[] {
  const groupId = d.entries.length > 1 ? d.groupId || uid() : '';
  const startMinute = normalizeStartMinute(d.startMinute);
  const plannedOccurrence = normalizePlannedOccurrence(d.plannedOccurrence);
  return d.entries.map((e) => {
    const log: SessionLog = {
      ...newSessionLog(),
      id: e.logId ?? uid(),
      // It may have been marked billed while this draft sat unfinished.
      billed: (e.logId ? data.sessionLogs.find((l) => l.id === e.logId)?.billed : undefined) ?? e.billed,
      date: d.date,
      studentId: e.studentId,
      attendance: e.attendance,
      setting: d.setting,
      minutes: d.minutes,
      goals: WORKED(e.attendance)
        ? e.goals
            .map((g, gi) => cleanGoalScoreFor(e.studentId, g, gi, skippedGoals, skippedObjectives))
            .filter((g): g is GoalScore => g !== null)
        : [],
      notes: e.notes,
      groupNotes: d.groupNotes,
      groupId,
    };
    if (startMinute !== null) log.startMinute = startMinute;
    if (plannedOccurrence) log.plannedOccurrence = plannedOccurrence;
    // A billing note written for a missed session stays while it's still missed.
    const billingNote = e.logId ? data.sessionLogs.find((l) => l.id === e.logId)?.billingNote : undefined;
    if (billingNote && !WORKED(e.attendance)) log.billingNote = billingNote;
    return log;
  });
}

/** Lazy per-student session log index for O(1) bucket lookup and on-demand descending date/id sorting. */
export interface SessionLogIndex {
  byStudent: Map<string, SessionLog[]>;
  sorted: Set<string>;
}

/** Group session logs by studentId in a single pass; individual student buckets sort once on first lookup. */
export function createSessionLogIndex(sessionLogs: readonly SessionLog[]): SessionLogIndex {
  const byStudent = new Map<string, SessionLog[]>();
  for (const log of sessionLogs) {
    const list = byStudent.get(log.studentId);
    if (list) list.push(log);
    else byStudent.set(log.studentId, [log]);
  }
  return { byStudent, sorted: new Set() };
}

/** Previous saved session for a student on or before `date`, matching descending date then same-day id order. */
export function findLastSession(
  index: SessionLogIndex,
  studentId: string | null | undefined,
  excludeLogId: string | null | undefined,
  date: string,
): SessionLog | null {
  if (studentId == null) return null;
  const list = index.byStudent.get(studentId);
  if (!list || !list.length) return null;
  if (list.length > 1 && !index.sorted.has(studentId)) {
    list.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    index.sorted.add(studentId);
  }
  for (const log of list) {
    if (log.id !== excludeLogId && (!date || !log.date || log.date <= date)) {
      return log;
    }
  }
  return null;
}

/** Format minutes after midnight (e.g. 615 -> "10:15 AM"). */
function fmtTime(mins: number): string {
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const h12 = h24 % 12 || 12;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** True while the user is typing in a text field (shortcuts must not fire there). */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  if (el.isContentEditable || el.closest('textarea, [contenteditable=""], [contenteditable="true"]')) return true;
  const input = el.closest('input');
  return Boolean(input && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(input.type));
}

/**
 * Dual-mode score control: live + / - trial tally buttons alongside a direct text input.
 * Tapping + records a correct trial (a+1 / b+1); tapping - records a miss (a / b+1).
 * The percent and Undo always hold their space, so + and - stay under the pointer between taps.
 */
function TallyScore({
  value,
  target,
  label,
  placeholder = '8/10, 80%',
  describedBy,
  compact = false,
  className,
  gap,
  blank = false,
  onChange,
}: {
  value: string;
  target?: number | null;
  label: string;
  placeholder?: string;
  describedBy?: string;
  compact?: boolean;
  className?: string;
  /** Gap id and whether to point this field out as still blank. */
  gap?: string;
  blank?: boolean;
  onChange: (next: string) => void;
}) {
  const [history, setHistory] = useState<string[]>([]);
  const hitRef = useRef<HTMLButtonElement>(null);
  const pct = parseScore(value);
  const atTarget = pct !== null && target != null && pct >= target;

  const tap = (correct: boolean) => {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(value.trim());
    const [hits, total] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
    setHistory((h) => [...h.slice(-19), value]);
    onChange(`${hits + (correct ? 1 : 0)}/${total + 1}`);
  };

  const undo = () => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onChange(prev);
    // Undo hides once there is nothing left to undo; keep keyboard focus in this tally.
    if (history.length === 1) hitRef.current?.focus();
  };

  return (
    <div
      className={`ls-tally${compact ? ' is-compact' : ''}${blank ? ' is-blank' : ''}`}
      data-gap={gap}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={hitRef}
        type="button"
        className="ls-tally-btn is-hit"
        title="Correct trial: adds 1 correct and 1 to the total"
        aria-label={`Correct trial for ${label}`}
        onClick={() => tap(true)}
      >
        <Plus size={20} strokeWidth={3} aria-hidden />
        {!compact && <span>Correct</span>}
      </button>
      <button
        type="button"
        className="ls-tally-btn is-miss"
        title="Missed trial: adds 1 to the total only"
        aria-label={`Missed trial for ${label}`}
        onClick={() => tap(false)}
      >
        <Minus size={20} strokeWidth={3} aria-hidden />
        {!compact && <span>Missed</span>}
      </button>
      <input
        className={className ?? 'ls-score'}
        value={value}
        placeholder={placeholder}
        aria-label={`Score for ${label}${blank ? ' (still blank)' : ''}`}
        aria-describedby={describedBy}
        onChange={(ev) => {
          setHistory([]);
          onChange(ev.target.value);
        }}
      />
      <span className="ls-tally-result">
        {pct !== null && (
          <span
            className={`ls-tally-pct${atTarget ? ' is-target' : ''}`}
            title={atTarget ? `Reached ${target}% target` : undefined}
          >
            {atTarget && <Check size={12} strokeWidth={2.8} aria-hidden />}
            {Math.round(pct)}%
          </span>
        )}
      </span>
      <span className="ls-tally-undo-slot">
        {history.length > 0 && (
          <button
            type="button"
            className="icon-btn ls-tally-undo"
            title="Undo last tap"
            aria-label={`Undo last tap for ${label}`}
            onClick={undo}
          >
            <RotateCcw size={16} strokeWidth={2.4} aria-hidden />
          </button>
        )}
      </span>
    </div>
  );
}

export function LogSessionProvider({ children }: { children: ReactNode }) {
  const nav = useNav();
  const { data } = useStore();
  const latest = useRef(data);
  latest.current = data;
  const [req, setReq] = useState<OpenRequest>({});
  const [sessionKey, setSessionKey] = useState(0);
  const [entry, setEntry] = useState<LoggerEntry>({ page: 'sessionLogs', params: {} });

  const open = useCallback(
    (r: OpenRequest) => {
      setEntry((current) => loggerEntry(nav, current));
      // Never start a second copy of a session that's already under way.
      const match = r.draftId ? undefined : matchingDraft(latest.current, r);
      setReq(match ? { draftId: match.id } : r);
      setSessionKey((k) => k + 1);
      nav.go('logSession', {}, 'link');
    },
    [nav],
  );

  const close = useCallback(() => {
    nav.go(entry.page, entry.params, 'link');
  }, [nav, entry]);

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
    () => ({ req, entryPage: entry.page, sessionKey, open, close }),
    [req, entry.page, sessionKey, open, close],
  );

  return <LogCtx.Provider value={value}>{children}</LogCtx.Provider>;
}

const ALT = IS_MAC ? 'Option' : 'Alt';

function toggleSet(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** Level, optional Position, Support, and Rating selects shared by the live goal panel and Finalize dialog. */
function GoalMetaFields({
  g,
  articulation,
  labelFor,
  describedBy,
  gapPrefix,
  blank,
  onChange,
}: {
  g: GoalScore;
  articulation?: boolean;
  labelFor: string;
  describedBy?: string;
  gapPrefix?: string;
  blank: { level: boolean; support: boolean; rating: boolean };
  onChange: (patch: Partial<GoalScore>) => void;
}) {
  const showPosition = Boolean(g.position) || (Boolean(articulation) && (!g.level || POSITION_LEVELS.includes(g.level)));
  return (
    <div className="ls-goal-inputs">
      {showPosition && (
        <label className="ls-mini-field">
          <span>Position</span>
          <Select
            className=""
            ariaLabel={`Sound position for ${labelFor}`}
            describedBy={describedBy}
            placeholder="Position…"
            value={g.position ?? ''}
            options={toOpts(POSITION_OPTIONS)}
            onCommit={(position) => onChange({ position: position || undefined })}
          />
        </label>
      )}
      <label className={`ls-mini-field${blank.level ? ' is-blank' : ''}`} data-gap={gapPrefix ? `${gapPrefix}:level` : undefined}>
        <span>Level{blank.level && <BlankTag />}</span>
        <Select
          className=""
          ariaLabel={`Level for ${labelFor}`}
          describedBy={describedBy}
          placeholder="Level…"
          value={g.level}
          options={toOpts(LEVEL_OPTIONS)}
          onCommit={(level) => onChange({ level })}
        />
      </label>
      <label className={`ls-mini-field${blank.support ? ' is-blank' : ''}`} data-gap={gapPrefix ? `${gapPrefix}:support` : undefined}>
        <span>Support{blank.support && <BlankTag />}</span>
        <Select
          className=""
          ariaLabel={`Support for ${labelFor}`}
          describedBy={describedBy}
          placeholder="Support…"
          value={g.support}
          options={toOpts(SUPPORT_OPTIONS)}
          onCommit={(support) => onChange({ support })}
        />
      </label>
      <label className={`ls-mini-field${blank.rating ? ' is-blank' : ''}`} data-gap={gapPrefix ? `${gapPrefix}:rating` : undefined}>
        <span>Rating{blank.rating && <BlankTag />}</span>
        <Select
          className=""
          ariaLabel={`Rating for ${labelFor}`}
          describedBy={describedBy}
          placeholder="Rating…"
          value={g.rating}
          options={toOpts(RATING_OPTIONS)}
          onCommit={(rating) => onChange({ rating })}
        />
      </label>
    </div>
  );
}

/** Dedicated full-page Session Logger route (`page: 'logSession'`). */
export function LogSessionPage() {
  const ctx = useContext(LogCtx);
  if (!ctx) throw new Error('LogSessionPage outside LogSessionProvider');
  return (
    <LogSessionEditor key={ctx.sessionKey} req={ctx.req} entryPage={ctx.entryPage} onClose={ctx.close} onOpen={ctx.open} />
  );
}

/** The word beside a highlighted field, so it never relies on color alone. */
const BlankTag = () => <em className="ls-blank-tag"> blank</em>;

/** Modal shell for the end-of-session step; a native dialog, so focus stays inside and Esc closes it. */
function FinalizeDialog({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>('.is-blank select') ?? dialog.querySelector<HTMLElement>('select') ?? dialog.querySelector<HTMLElement>('.btn-primary'))?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={box}
      className="dlg-overlay"
      aria-labelledby={titleId}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="ls-finalize-modal">{children}</div>
    </dialog>
  );
}

export function LogSessionEditor({
  req,
  entryPage,
  onClose,
  onOpen,
}: {
  req: OpenRequest;
  /** Page the logger was opened from, for the anonymous task_source count. */
  entryPage: PageId;
  onClose: () => void;
  onOpen: (r: OpenRequest) => void;
}) {
  const { confirm } = useDialogs();
  const { data, setData, add, patch } = useStore();
  const [saved] = useState(() => data.sessionDrafts.find((x) => x.id === req.draftId));
  const [draftId] = useState(() => saved?.id ?? uid());
  const [d, setD] = useState<Draft>(() => draftFor(data, req, saved));
  const [activeIdx, setActiveIdx] = useState(saved?.activeIdx ?? 0);
  /** Setting and minutes the logger filled in itself. Once they are typed, or the session is a resumed or saved one, they are left alone. */
  const [auto, setAuto] = useState(() => {
    const fresh = !saved && !d.originalIds.length && (req.attendance ?? 'Present') === 'Present';
    return { setting: fresh, minutes: fresh };
  });
  const uidBase = useId();
  const pageRef = useRef<HTMLDivElement>(null);
  const studentRef = useRef<HTMLInputElement>(null);
  const confirming = useRef(false);
  /** Set once the session is saved, deleted or discarded: stop writing the draft. */
  const finished = useRef(false);

  /** Explicit open/close state per goal key so ANY goal (including the 1st) can always be collapsed. */
  const [goalOpenState, setGoalOpenState] = useState<Record<string, boolean>>({});
  /** Goals turned off ("Not today") for this session only. */
  const [skippedGoals, setSkippedGoals] = useState<Set<string>>(
    () => new Set(saved?.skippedGoals),
  );
  /** Objectives turned off for this session only. */
  const [skippedObjectives, setSkippedObjectives] = useState<Set<string>>(
    () => new Set(saved?.skippedObjectives),
  );
  /** Undo stack for removed students so removal is always reversible with full data repopulation. */
  const [removedStack, setRemovedStack] = useState<RemovedStudent[]>(saved?.removed ?? []);
  /** GoalDrawer for editing an existing goal (including adding objectives) or creating a new goal inside the session. */
  const [goalDrawer, setGoalDrawer] = useState<{ goal: Goal; isNew: boolean } | null>(null);
  /** End-of-session Finalize modal where Level / Support / Rating are completed in one pass. */
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  /** After a first look at Finalize, point out what is still blank until the session is saved or the hints are hidden. */
  const [guide, setGuide] = useState(false);
  /** Level / Support / Rating disclosures the user (or the guide) has opened or closed. */
  const [metaOpen, setMetaOpen] = useState<Record<string, boolean>>({});
  /** A blank field to show and focus once its student and goal are on screen. */
  const [jump, setJump] = useState<SessionGap | null>(null);
  /** The last blank field in focus and its place in the list (the Next button itself takes the focus). */
  const lastGap = useRef({ id: '', at: 0 });
  /** Full goal text disclosures. */
  const [expandedText, setExpandedText] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState('');
  /** Close after committing any focused field and flushing the draft effect. */
  const [closing, setClosing] = useState(false);
  const editing = d.originalIds.length > 0;

  const safeIdx = d.entries.length ? Math.min(activeIdx, d.entries.length - 1) : 0;
  useEffect(() => {
    if (safeIdx !== activeIdx) setActiveIdx(safeIdx);
  }, [safeIdx, activeIdx]);

  // Keep the draft in step with every change. Just opening a session, without changing it, leaves no draft.
  const { content, contentJson } = useMemo(() => {
    const content = {
      draft: d,
      skippedGoals: [...skippedGoals],
      skippedObjectives: [...skippedObjectives],
      removed: removedStack,
    };
    return { content, contentJson: JSON.stringify(content) };
  }, [d, skippedGoals, skippedObjectives, removedStack]);
  const writtenJson = useRef(contentJson);
  const withoutDraft = useCallback(
    (x: AppData): AppData => ({ ...x, sessionDrafts: x.sessionDrafts.filter((y) => y.id !== draftId) }),
    [draftId],
  );
  useEffect(() => {
    if (finished.current || contentJson === writtenJson.current) return;
    writtenJson.current = contentJson;
    const rec: SessionDraft = { id: draftId, activeIdx: safeIdx, ...content };
    setData((x) => {
      const exists = x.sessionDrafts.some((y) => y.id === draftId);
      if (!content.draft.entries.length) return exists ? withoutDraft(x) : x;
      return {
        ...x,
        sessionDrafts: exists ? x.sessionDrafts.map((y) => (y.id === draftId ? rec : y)) : [...x.sessionDrafts, rec],
      };
    });
  }, [content, contentJson, draftId, safeIdx, setData, withoutDraft]);
  useEffect(() => {
    if (closing) onClose();
  }, [closing, onClose]);
  const hasDraft = data.sessionDrafts.some((x) => x.id === draftId);

  const stage = useRef<CancelStage>('empty');
  stage.current = !d.entries.length
    ? 'empty'
    : d.groupNotes.trim() || d.entries.some((e) => e.notes.trim() || e.goals.some(hasData))
      ? 'filled'
      : 'partial';
  useTask('log_session', entryPage, stage);
  const missing = !d.entries.length ? 'student' : !d.date ? 'date' : null;

  const studentById = useMemo(() => new Map(data.students.map((s) => [s.id, s])), [data.students]);
  const studentName = (id: string) => {
    const s = studentById.get(id) ?? findPerson(data, id)?.rec;
    return s ? listName(data, s) : '';
  };
  const goalById = useMemo(() => new Map(data.goals.map((g) => [g.id, g])), [data.goals]);
  const sessionLogIndex = useMemo(() => createSessionLogIndex(data.sessionLogs), [data.sessionLogs]);
  const entryIdsKey = d.entries.map((e) => e.studentId).join('\0');
  const entryAttendanceKey = d.entries.map((e) => `${e.studentId}:${e.attendance}`).join('\0');
  const inDraft = useMemo(
    () => new Set(d.entries.length ? entryIdsKey.split('\0') : []),
    [entryIdsKey, d.entries.length],
  );
  // Only students enrolled by the session's date, and not dismissed, can be added to it.
  const addable = useMemo(
    () =>
      sortStudents(
        data.students.filter(
          (s) => !s.dismissed && canHaveSessions(s, d.date || todayISO()) && (s.firstName || s.lastName) && !inDraft.has(s.id),
        ),
      ),
    [data.students, d.date, inDraft],
  );
  const addableOptions = useMemo(
    () => addable.map((s) => ({ value: s.id, label: listName(data, s) })),
    // listName reads data.students and data.initialEvals for same-name disambiguation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addable, data.students, data.initialEvals],
  );
  /** In this session, but the date is before they enrolled (the date was changed, or they came in from elsewhere). */
  const tooEarly = useMemo(
    () =>
      d.date
        ? data.students
            .filter((s) => inDraft.has(s.id) && s.enrolledDate && s.enrolledDate > d.date)
            .map((s) => `${listName(data, s)} enrolls ${fmtDate(s.enrolledDate!)}`)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.students, data.initialEvals, d.date, inDraft],
  );

  // Today's planned sessions/groups for 1-click group launch.
  const todayPlans = useMemo(
    () => (d.date ? plansOn(data, d.date).filter((p) => p.studentIds.length > 0) : []),
    [data.plannedSessions, data.students, data.dismissals, data.settings, d.date], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Students still to see in the session's week (for quick-start picks and Save & next).
  const toSee = useMemo(() => stillToSee(data, d.date), [data.students, data.sessionLogs, data.settings, d.date]); // eslint-disable-line react-hooks/exhaustive-deps
  const explicitRef = useMemo(() => normalizePlannedOccurrence(d.plannedOccurrence), [d.plannedOccurrence]);
  const explicitPlan = useMemo(
    () => (explicitRef ? data.plannedSessions.find((p) => p.id === explicitRef.planId) ?? null : null),
    [explicitRef, data.plannedSessions],
  );
  const explicitStart = explicitRef ? normalizeStartMinute(explicitRef.start ?? explicitPlan?.start) : null;
  const next = useMemo(
    () => (editing ? null : nextUp(data, toSee, d, draftId)),
    // nextUp reads d.date, d.plannedOccurrence, and each entry's studentId/attendance; other drafts can't change while this one is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toSee, todayPlans, data.sessionLogs, editing, d.date, entryAttendanceKey, explicitRef?.planId, explicitRef?.date, draftId],
  );
  /** Heuristic plan behind an ad-hoc session's setting and minutes (kept distinct from explicit plannedOccurrence). */
  const plan = useMemo(
    () => (!explicitRef && (auto.setting || auto.minutes) ? planFor(data, d.entries.map((e) => e.studentId), d.date) : null),
    // planFor only reads what todayPlans does, plus the logs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [explicitRef, auto, todayPlans, data.sessionLogs, d.date, entryIdsKey],
  );
  const fromPlan = plan
    ? [
        auto.setting && d.setting === startingDefaults(data, d.entries.map((e) => e.studentId), plan).setting && 'setting',
        auto.minutes && plan.minutes === d.minutes && 'minutes',
      ].filter(Boolean)
    : [];
  const soloId = !editing && !d.setting && d.entries.length === 1 ? d.entries[0].studentId : '';
  const last = useMemo(() => (soloId ? lastSetting(data, soloId, d.date) : null), [data.sessionLogs, soloId, d.date]); // eslint-disable-line react-hooks/exhaustive-deps
  const otherWeek = toISO(mondayOf(parseISO(d.date) ?? today())) !== toISO(mondayOf(today()));

  const gaps = useMemo(
    () => sessionGaps(d, goalById, { seen: WORKED, skippedGoals, skippedObjectives }),
    [d, goalById, skippedGoals, skippedObjectives],
  );
  const blankIds = guide ? new Set(gaps.map((g) => g.id)) : new Set<string>();

  /** Back to the session with every goal that has something blank inside it opened up. */
  const startGuide = () => {
    setFinalizeOpen(false);
    if (!gaps.length) return;
    setGuide(true);
    const inside = gaps.filter((g) => g.goalKey && g.field !== 'score');
    setGoalOpenState((s) => ({ ...s, ...Object.fromEntries(inside.map((g) => [g.goalKey, true])) }));
    setMetaOpen((s) => ({ ...s, ...Object.fromEntries(inside.filter(inFinalize).map((g) => [g.goalKey, true])) }));
  };
  const goToGap = (gap: SessionGap) => {
    startGuide();
    lastGap.current = { id: gap.id, at: gaps.indexOf(gap) };
    if (gap.entry >= 0) setActiveIdx(gap.entry);
    if (gap.goalKey && gap.field !== 'score') {
      setGoalOpenState((s) => ({ ...s, [gap.goalKey]: true }));
      if (inFinalize(gap)) setMetaOpen((s) => ({ ...s, [gap.goalKey]: true }));
    }
    setJump(gap);
  };
  /** The next blank after the field in focus, wrapping round to the first. */
  const nextGap = () => {
    const { id, at } = lastGap.current;
    const i = gaps.findIndex((g) => g.id === id);
    // Once filled in, the field is gone from the list and the next blank has taken its place.
    goToGap(gaps[(i >= 0 ? i + 1 : at) % gaps.length]);
  };
  const rememberGap = (el: Element) => {
    const id = el.closest<HTMLElement>('[data-gap]')?.dataset.gap;
    const at = gaps.findIndex((g) => g.id === id);
    if (id && at >= 0) lastGap.current = { id, at };
  };
  useEffect(() => {
    if (!jump) return;
    const box = pageRef.current?.querySelector<HTMLElement>(`[data-gap="${CSS.escape(jump.id)}"]`);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    box?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    setJump(null);
  }, [jump]);

  const setEntry = (i: number, p: Partial<Entry>) =>
    setD((x) => ({ ...x, entries: x.entries.map((e, j) => (j === i ? { ...e, ...p } : e)) }));

  const setGoal = (i: number, gi: number, p: Partial<GoalScore>) =>
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) =>
        j === i ? { ...e, goals: e.goals.map((g, k) => (k === gi ? { ...g, ...p } : g)) } : e,
      ),
    }));

  const addGoalEntry = (i: number, gi: number, goalId: string) => {
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) => {
        if (j !== i) return e;
        const next = [...e.goals];
        next.splice(gi + 1, 0, { goalId, score: '', level: '', rating: '', support: '' });
        return { ...e, goals: next };
      }),
    }));
    const entry = d.entries[i];
    if (entry) {
      const nextKey = `${entry.studentId}-${goalId}#${gi + 1}`;
      setGoalOpenState((s) => ({ ...s, [nextKey]: true }));
      setMetaOpen((s) => ({ ...s, [nextKey]: true }));
    }
  };

  const removeGoalEntry = (i: number, gi: number) =>
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) =>
        j === i ? { ...e, goals: e.goals.filter((_, k) => k !== gi) } : e,
      ),
    }));

  const assignGoal = (i: number, gi: number, goalId: string) => {
    const targetEntry = d.entries[i];
    if (!targetEntry || !goalId) return;
    setD((x) => ({
      ...x,
      entries: x.entries.map((e, j) => (j === i ? { ...e, goals: assignGoalToRow(e.goals, gi, goalId) } : e)),
    }));
    const targetKey = `${targetEntry.studentId}-${goalId}`;
    setSkippedGoals((s) => {
      if (!s.has(targetKey)) return s;
      const n = new Set(s);
      n.delete(targetKey);
      return n;
    });
    setGoalOpenState((s) => ({ ...s, [targetKey]: true }));
  };

  const setObjectiveScore = (i: number, gi: number, objectiveId: string, patchObj: Partial<ObjectiveScore>) =>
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
              ? cur.map((o) => (o.objectiveId === objectiveId ? { ...o, ...patchObj } : o))
              : [...cur, { objectiveId, score: '', notes: '', ...patchObj }];
            return { ...g, objectives: next };
          }),
        };
      }),
    }));

  const blankGoal = (studentId: string): Goal => {
    const used = new Set(
      data.goals
        .filter((g) => g.studentId === studentId && g.status !== 'Mastered' && g.status !== 'Discontinued')
        .map((g) => g.goal),
    );
    return { ...newGoal(), studentId, start: d.date, goal: GOAL_NUMBERS.find((n) => !used.has(n)) ?? '' };
  };

  /** Save a new or edited goal from GoalDrawer (including newly added objectives) and sync immediately. */
  const saveGoalFromDrawer = (g: Goal) => {
    const prev = data.goals.find((x) => x.id === g.id);
    const next = { ...g, ...stampMastered(prev, g, todayISO()) };
    let nextGoals: Goal[];
    if (prev) {
      patch('goals', g.id, next);
      nextGoals = data.goals.map((x) => (x.id === g.id ? next : x));
    } else {
      add('goals', next);
      taskEnd('add_goal', 'done');
      nextGoals = [...data.goals, next];
    }
    const withGoal = { ...data, goals: nextGoals };
    setD((x) => ({
      ...x,
      entries: x.entries.map((e) =>
        e.studentId === next.studentId ? { ...e, goals: syncGoals(withGoal, e.goals, e.studentId, x.date) } : e,
      ),
    }));
    setGoalOpenState((s) => ({ ...s, [`${next.studentId}-${next.id}`]: true }));
    setGoalDrawer(null);
  };

  /** The plan for these students on a date, unless one of them is making up another day's session. */
  const planOf = (entries: Entry[], date: string) =>
    entries.some((e) => e.attendance === 'Makeup') ? null : planFor(data, entries.map((e) => e.studentId), date);
  /** Swap in a plan's setting and minutes, keeping whichever the user has set. */
  const fill = (x: Draft, p: PlannedSession | null): Draft => {
    const start = startingDefaults(data, x.entries.map((e) => e.studentId), p);
    return { ...x, setting: auto.setting ? start.setting : x.setting, minutes: auto.minutes ? start.minutes : x.minutes };
  };
  const setDate = (date: string) =>
    setD((x) => {
      const moved = { ...x, date, entries: x.entries.map((e) => ({ ...e, goals: syncGoals(data, e.goals, e.studentId, date) })) };
      // An explicit plannedOccurrence stays anchored to its original scheduled occurrence date.
      if (normalizePlannedOccurrence(x.plannedOccurrence)) return moved;
      const to = planOf(x.entries, date);
      // Leaving a planned day takes that plan's setting and minutes with it.
      return to || planFor(data, x.entries.map((e) => e.studentId), x.date) ? fill(moved, to) : moved;
    });
  const setStartMinute = (startMinute: number | null) => setD((x) => ({ ...x, startMinute }));
  const setSetting = (setting: string) => {
    setAuto((a) => ({ ...a, setting: false }));
    setD((x) => ({ ...x, setting }));
  };
  const setMinutes = (minutes: number | null) => {
    setAuto((a) => ({ ...a, minutes: false }));
    setD((x) => ({ ...x, minutes }));
  };
  const addStudent = (id: string) => {
    if (!id) return;
    const { restored, nextRemoved } = takeRemovedStudent(removedStack, id);
    if (restored) setRemovedStack(nextRemoved);
    setD((x) => {
      if (x.entries.some((e) => e.studentId === id)) return x;
      const entry = restored
        ? { ...restored, goals: syncGoals(data, restored.goals, id, x.date) }
        : newEntry(data, id, x.date);
      const entries = [...x.entries, entry];
      const s = data.students.find((y) => y.id === id);
      const added = {
        ...x,
        entries,
        setting: entries.length > 1 && (!x.setting || x.setting === 'Individual') ? 'Group' : x.setting,
        minutes: x.minutes ?? s?.serviceMinutes ?? null,
      };
      if (normalizePlannedOccurrence(x.plannedOccurrence)) return added;
      const p = planOf(entries, x.date);
      return p ? fill(added, p) : added;
    });
    setActiveIdx(d.entries.length);
  };

  /** Deliberate, undoable removal from the active student header; confirms first if scores or notes exist. */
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
        message: 'You can undo right away if you change your mind.',
        confirmLabel: 'Remove student',
        danger: true,
      });
      confirming.current = false;
      if (!ok) return;
    }
    setRemovedStack((stack) => [...stack, { entry, index: i, name }]);
    setD((x) => ({ ...x, entries: x.entries.filter((_, j) => j !== i) }));
    if (i < activeIdx) setActiveIdx((cur) => Math.max(0, cur - 1));
    else if (i === activeIdx) setActiveIdx((cur) => Math.max(0, Math.min(cur, d.entries.length - 2)));
  };

  /** Restore the most recently removed student with all of their session data intact. */
  const undoRemoveStudent = () => {
    if (!removedStack.length) return;
    const last = removedStack[removedStack.length - 1];
    const existingIdx = d.entries.findIndex((e) => e.studentId === last.entry.studentId);
    setRemovedStack((stack) => stack.slice(0, -1));
    setD((x) => undoRemovedStudentInDraft(data, x, last).draft);
    setActiveIdx(existingIdx >= 0 ? existingIdx : Math.min(last.index, d.entries.length));
  };

  const toggleSkipGoal = (key: string) => setSkippedGoals((s) => toggleSet(s, key));

  const toggleSkipObjective = (key: string) => setSkippedObjectives((s) => toggleSet(s, key));

  const canSave = d.entries.length > 0 && Boolean(d.date);

  const commitSave = (andNext: boolean) => {
    if (!canSave || finished.current) return;
    const logs = buildSessionLogsFromDraft(data, d, skippedGoals, skippedObjectives);
    const keep = new Set(logs.map((l) => l.id));
    const removed = new Set(d.originalIds.filter((id) => !keep.has(id)));
    finished.current = true;
    setData((prev) => {
      const x = withoutDraft(prev);
      const byId = new Map(logs.map((l) => [l.id, l]));
      const updated = x.sessionLogs.filter((l) => !removed.has(l.id)).map((l) => byId.get(l.id) ?? l);
      const added = logs.filter((l) => !x.sessionLogs.some((o) => o.id === l.id));
      return { ...x, sessionLogs: [...updated, ...added] };
    });
    window.dispatchEvent(new CustomEvent('slp:session-saved'));
    track('session_logged', d.originalIds.length ? 'edit' : 'new', d.entries.length > 1 ? 'group' : 'single', bucket(d.entries.length));
    taskEnd('log_session', andNext && next ? 'save_next' : 'done');
    void shouldAskEase().then((ask) => ask && askEase('log_session'));
    setFinalizeOpen(false);
    if (andNext && next) onOpen(next.req);
    else onClose();
  };

  const deleteAll = async () => {
    const ok = await confirm({
      title: d.entries.length > 1 ? 'Delete this group session?' : 'Delete this session?',
      message: d.entries.length > 1 ? 'This deletes the session for everyone in the group.' : undefined,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const ids = new Set(d.originalIds);
    const first = data.sessionLogs.find((l) => ids.has(l.id));
    const who = first && data.students.find((s) => s.id === first.studentId);
    const label = ids.size > 1 ? `Deleted group session (${ids.size} students)` : deletedLabel('session', who ? listName(data, who) : '');
    finished.current = true;
    setData((x) => ({ ...withoutDraft(x), sessionLogs: x.sessionLogs.filter((l) => !ids.has(l.id)) }), label);
    taskEnd('log_session', 'delete');
    onClose();
  };

  /** Throw away the unsaved work and leave; the app's Undo toast brings it back. */
  const discardDraft = () => {
    finished.current = true;
    setData(withoutDraft, editing ? 'Discarded session changes' : 'Discarded session draft');
    onClose();
  };

  // Esc leaves (the draft stays); Ctrl+Enter finalizes, then saves (with Shift, saves and opens the next one); Alt (Option) +1..9 / arrows switch students.
  const handleShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (confirming.current || goalDrawer) return;
    const submit = e.key === 'Enter' && (e.ctrlKey || e.metaKey);
    if (finalizeOpen) {
      // The dialog itself handles Esc.
      if (submit) {
        e.preventDefault();
        // A held key must not run on from Finalize into saving, nor a press meant for a dialog on top.
        if (e.repeat || document.querySelectorAll('dialog[open]').length > 1) return;
        if (!e.shiftKey) commitSave(false);
        else if (next) commitSave(true);
      }
      return;
    }
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      const minsEl = pageRef.current?.querySelector<HTMLInputElement>('.ls-minutes-input');
      if (minsEl && document.activeElement === minsEl) {
        const raw = minsEl.value.trim();
        const parsed = raw === '' ? null : Number(raw);
        if ((parsed === null || Number.isFinite(parsed)) && parsed !== d.minutes) setMinutes(parsed);
      }
      commitFocusedField();
      setClosing(true);
    }
    if (submit && canSave) {
      e.preventDefault();
      if (!e.repeat) setFinalizeOpen(true);
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && d.entries.length > 1) {
      if (e.key === 'ArrowUp' && safeIdx > 0) {
        e.preventDefault();
        setActiveIdx(safeIdx - 1);
      } else if (e.key === 'ArrowDown' && safeIdx < d.entries.length - 1) {
        e.preventDefault();
        setActiveIdx(safeIdx + 1);
      } else {
        // By physical key: Option+1 on a Mac types "¡", not "1".
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
        if (digit && Number(digit) <= d.entries.length) {
          e.preventDefault();
          setActiveIdx(Number(digit) - 1);
        }
      }
    }
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleShortcut(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const score = pageRef.current?.querySelector<HTMLInputElement>('.ls-score');
    (d.entries.length && score ? score : studentRef.current)?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Picking or switching student can remove the field in focus; carry on at the new student's first one.
  const activeStudentId = d.entries[safeIdx]?.studentId;
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const field = pageRef.current?.querySelector<HTMLElement>('.ls-score') ?? pageRef.current?.querySelector<HTMLElement>('.ls-notes');
    (activeStudentId && field ? field : studentRef.current)?.focus();
  }, [activeStudentId]);

  const toggleOpenGoal = (k: string, currentlyOpen: boolean) =>
    setGoalOpenState((s) => ({ ...s, [k]: !currentlyOpen }));

  const toggleFullText = (k: string) => setExpandedText((x) => toggleSet(x, k));

  const copyNote = (k: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(k);
      setTimeout(() => setCopied((c) => (c === k ? '' : c)), 1600);
    });
  };

  const shortName = (id: string) => {
    const s = studentById.get(id);
    return s ? listShortName(data, s) : '';
  };

  const nextIds = next?.req.studentIds ?? [];
  const nextNames = nextIds.map(shortName).filter(Boolean);
  const nextLabel = [
    next?.plan && fmtTime(next.plan.start),
    nextNames.length > 3 ? `${nextNames.slice(0, 2).join(', ')} +${nextNames.length - 2}` : nextNames.join(', '),
  ]
    .filter(Boolean)
    .join(' · ');

  const weekday = d.date ? new Date(`${d.date}T00:00`).getDay() : -1;
  const weekend = weekday === 0 || weekday === 6;
  const reasonId = `${uidBase}-reason`;
  const sourceId = `${uidBase}-source`;
  const removable = d.entries.length > 1 || !editing;

  const activeEntry = d.entries[safeIdx];
  const activeSeen = activeEntry ? WORKED(activeEntry.attendance) : true;
  const activeName = activeEntry ? studentName(activeEntry.studentId) || '(unknown student)' : '';

  /** Previous saved session for the active student ("Last time" continuity strip). */
  const lastSession = useMemo(
    () => findLastSession(sessionLogIndex, activeStudentId, activeEntry?.logId, d.date),
    [sessionLogIndex, activeStudentId, activeEntry?.logId, d.date],
  );

  /** Generated progress note for only the active student, avoiding full session-log scans on every keystroke. */
  const activePreviewNote = useMemo(() => {
    if (!activeEntry || !activeSeen) return '';
    const previewLog: SessionLog = {
      ...newSessionLog(),
      date: d.date,
      studentId: activeEntry.studentId,
      attendance: activeEntry.attendance,
      setting: d.setting,
      minutes: d.minutes,
      goals: activeEntry.goals
        .map((g, gi) => cleanGoalScoreFor(activeEntry.studentId, g, gi, skippedGoals, skippedObjectives))
        .filter((g): g is GoalScore => g !== null),
      notes: activeEntry.notes,
      groupNotes: d.groupNotes,
    };
    return progressNote(data, previewLog, activeName);
    // progressNote only reads data.goals alongside previewLog and activeName.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntry, activeSeen, activeName, d.date, d.setting, d.minutes, d.groupNotes, skippedGoals, skippedObjectives, data.goals]);

  const entrySummary = (e: Entry) => {
    if (e.attendance && !WORKED(e.attendance)) return e.attendance;
    const activeCount = e.goals.filter((g, gi) => !skippedGoals.has(`${e.studentId}-${g.goalId || gi}`)).length;
    const scored = e.goals.filter((g, gi) => !skippedGoals.has(`${e.studentId}-${g.goalId || gi}`) && hasData(g)).length;
    if (scored > 0) return `${scored} of ${activeCount} ${activeCount === 1 ? 'goal' : 'goals'}`;
    if (e.notes.trim()) return 'Notes added';
    return e.attendance === 'Makeup' ? 'Makeup' : 'Not logged yet';
  };
  const entryDone = (e: Entry) =>
    Boolean(
      e.notes.trim() ||
        e.goals.some((g, gi) => !skippedGoals.has(`${e.studentId}-${g.goalId || gi}`) && hasData(g)) ||
        (e.attendance && !WORKED(e.attendance)),
    );

  /** Blanks the Finalize step can't fill itself, one row per goal (or per session field). */
  const backRows: { key: string; title: string; rows: SessionGap[] }[] = [];
  for (const g of gaps) {
    if (inFinalize(g)) continue;
    const key = g.goalKey || (g.entry < 0 ? 'session' : g.id);
    const row = backRows.find((r) => r.key === key);
    if (row) {
      row.rows.push(g);
      continue;
    }
    const goal = goalById.get(g.goalId);
    const who = g.entry >= 0 ? studentName(d.entries[g.entry].studentId) : '';
    const what = g.goalKey ? ([goal?.goal, goal?.nickname].filter(Boolean).join(' · ') || 'Goal') : '';
    backRows.push({ key, title: g.entry < 0 ? 'Session details' : [d.entries.length > 1 || !what ? who : '', what].filter(Boolean).join(', '), rows: [g] });
  }

  const quickStart = toSee.filter((t) => !inDraft.has(t.studentId)).slice(0, 6);
  const isOtherAtt = activeEntry
    ? Boolean(activeEntry.attendance && !QUICK_ATTENDANCE.some((q) => q.value === activeEntry.attendance))
    : false;
  const lastRemoved = removedStack[removedStack.length - 1];
  const finalizeButton = (
    <SaveGate form="log_session" missing={missing}>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!canSave}
        aria-describedby={missing ? reasonId : undefined}
        onClick={() => setFinalizeOpen(true)}
      >
        Finalize &amp; save
      </button>
    </SaveGate>
  );

  return (
    <div ref={pageRef} className="page ls-page" data-area="log_panel" onFocusCapture={(e) => rememberGap(e.target)}>
      <header className="ls-page-head">
        <div className="ls-head-left">
          <button type="button" className="btn btn-quiet btn-small" title="Leave (Esc). Unfinished work is kept as a draft." onClick={onClose}>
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
          {hasDraft && <span className="ls-draft-pill">Draft saved</span>}
        </div>
        <div className="ls-head-actions">
          {editing && (
            <button type="button" className="btn btn-danger" onClick={deleteAll}>
              Delete
            </button>
          )}
          {hasDraft && (
            <button type="button" className="btn btn-quiet" onClick={discardDraft}>
              <Trash2 size={15} strokeWidth={2.2} aria-hidden /> {editing ? 'Discard changes' : 'Discard draft'}
            </button>
          )}
          {finalizeButton}
        </div>
      </header>

      {lastRemoved && (
        <div className="ls-undo-bar" role="status">
          <span>
            Removed <strong>{lastRemoved.name}</strong> from this session.
          </span>
          <button type="button" className="btn btn-small" onClick={undoRemoveStudent}>
            <RotateCcw size={14} strokeWidth={2.2} aria-hidden /> Undo
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss undo notice"
            onClick={() => setRemovedStack([])}
          >
            <X size={15} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}

      {tooEarly.length > 0 && (
        <p className="ls-early" role="status">
          {tooEarly.join(', ')}. A session before that date won&apos;t count toward what they&apos;re owed.
        </p>
      )}

      {/* Flat session details strip with optional Start time and quick-tap Minutes presets */}
      <section className="ls-details-bar" aria-label="Session details">
        <label className="field">
          <span>Date</span>
          <input type="date" value={d.date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field ls-time-field">
          <span>Start time</span>
          <input
            type="time"
            aria-label="Start time"
            value={d.startMinute != null ? toTimeInput(d.startMinute) : ''}
            onChange={(e) => setStartMinute(fromTimeInput(e.target.value))}
          />
        </label>
        <label className={`field${blankIds.has('setting') ? ' is-blank' : ''}`} data-gap="setting">
          <span>Setting{blankIds.has('setting') && <BlankTag />}</span>
          <Select
            className=""
            value={d.setting}
            options={toOpts(SETTING_OPTIONS)}
            describedBy={explicitRef || (plan && fromPlan.length) ? sourceId : undefined}
            onCommit={setSetting}
          />
        </label>
        <div className={`field ls-minutes-field${blankIds.has('minutes') ? ' is-blank' : ''}`} data-gap="minutes">
          <label htmlFor={`${uidBase}-mins`}>Minutes{blankIds.has('minutes') && <BlankTag />}</label>
          <div className="ls-minutes-row">
            <NumberInput
              id={`${uidBase}-mins`}
              className="ls-minutes-input"
              value={d.minutes}
              onCommit={setMinutes}
            />
            <div className="ls-minute-presets" role="group" aria-label="Quick minutes">
              {QUICK_MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`ls-preset-pill${d.minutes === m ? ' active' : ''}`}
                  aria-pressed={d.minutes === m}
                  onClick={() => setMinutes(m)}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>
        </div>
        {explicitRef ? (
          <p id={sourceId} className="ls-source">
            <CalendarClock size={14} strokeWidth={2.2} aria-hidden />
            {explicitRef.date !== d.date
              ? `Planned for ${fmtMD(explicitRef.date)}${explicitStart !== null ? ` · ${fmtTime(explicitStart)}` : ''}`
              : explicitStart !== null
                ? `From the ${fmtTime(explicitStart)} plan`
                : 'From scheduled plan'}
          </p>
        ) : plan && fromPlan.length > 0 ? (
          <p id={sourceId} className="ls-source">
            <CalendarClock size={14} strokeWidth={2.2} aria-hidden />
            {fromPlan.join(' and ').replace(/^./, (c) => c.toUpperCase())} from the {fmtTime(plan.start)} plan
          </p>
        ) : last ? (
          <p className="ls-source">
            <History size={14} strokeWidth={2.2} aria-hidden />
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setSetting(last.setting);
                // This offer goes away once taken; carry on from the field it filled.
                pageRef.current?.querySelector<HTMLElement>('[data-gap="setting"] select')?.focus();
              }}
            >
              Use last setting: {last.setting}
            </button>
            ({fmtMD(last.date)})
          </p>
        ) : null}
      </section>
      {weekend && (
        <p className="ls-warn" role="status">
          This date is a {weekday === 0 ? 'Sunday' : 'Saturday'}. Check it&apos;s the day you saw them.
        </p>
      )}

      {/* Shared Group Notes (sunken tint band, shown when 2+ students) */}
      {(d.entries.length > 1 || d.groupNotes) && (
        <section className="ls-group-band" aria-label="Group notes">
          <label className="field ls-group-notes">
            <span>
              <strong>{d.entries.length > 1 ? 'Group notes' : 'Earlier group notes'}</strong>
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
                const blanks = guide ? gaps.filter((g) => g.entry === i).length : 0;
                return (
                  <button
                    key={e.studentId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`ls-roster-item${isActive ? ' active' : ''}`}
                    title={d.entries.length > 1 && i < 9 ? `${name} (${ALT}+${i + 1})` : name}
                    onClick={() => setActiveIdx(i)}
                  >
                    <span className={`ls-roster-state${missed ? ' is-missed' : done ? ' is-done' : ''}`} aria-hidden>
                      {done && !missed ? <Check size={12} strokeWidth={3} /> : null}
                    </span>
                    <span className="ls-roster-text">
                      <span className="ls-roster-name">{name}</span>
                      <span className={`ls-roster-sub${blanks ? ' tone-warning' : ''}`}>{blanks ? `${blanks} still blank` : entrySummary(e)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="ls-roster-add">
              <StudentPicker
                id={`${uidBase}-student`}
                ref={studentRef}
                className="ls-student-pick"
                ariaLabel="Add student to session"
                options={addableOptions}
                placeholder="+ Add student…"
                onPick={addStudent}
              />
            </div>
          </aside>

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
                  {/* 1-click Attendance pills + Other dropdown */}
                  <div className="ls-att-pills" role="group" aria-label={`Attendance for ${activeName}`}>
                    {QUICK_ATTENDANCE.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`ls-att-pill${activeEntry.attendance === opt.value ? ' active' : ''}${opt.value === 'Student Absent' && activeEntry.attendance === opt.value ? ' is-absent' : ''}`}
                        aria-pressed={activeEntry.attendance === opt.value}
                        onClick={() => setEntry(safeIdx, { attendance: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <Select
                      className={`ls-att-more${isOtherAtt ? ' active' : ''}`}
                      ariaLabel={`Other attendance status for ${activeName}`}
                      placeholder="Other…"
                      value={isOtherAtt ? activeEntry.attendance : ''}
                      options={toOpts(OTHER_ATTENDANCE)}
                      onCommit={(attendance) => attendance && setEntry(safeIdx, { attendance })}
                    />
                  </div>

                  {d.entries.length > 1 && (
                    <div className="ls-ws-step" role="group" aria-label="Switch student">
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={safeIdx === 0}
                        title={`Previous student (${ALT}+Up)`}
                        aria-label="Previous student"
                        onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                      >
                        <ChevronLeft size={17} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={safeIdx >= d.entries.length - 1}
                        title={`Next student (${ALT}+Down)`}
                        aria-label="Next student"
                        onClick={() => setActiveIdx((i) => Math.min(d.entries.length - 1, i + 1))}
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

              {/* "Last time" continuity strip */}
              {lastSession && (
                <details className="ls-last-strip">
                  <summary>
                    <History size={14} strokeWidth={2.2} aria-hidden />
                    <strong>Last time ({fmtMD(lastSession.date)})</strong>
                    {lastSession.attendance && lastSession.attendance !== 'Present' && (
                      <span className="ls-last-att">{lastSession.attendance}</span>
                    )}
                    <span className="ls-last-summary">
                      {[
                        ...lastSession.goals
                          .filter((gs) => gs.score)
                          .map((gs) => {
                            const gl = goalById.get(gs.goalId);
                            return `${gl ? gl.nickname || gl.goal : 'Goal'} ${scoreLabel(gs.score)}`;
                          }),
                        lastSession.notes.trim(),
                        lastSession.groupNotes.trim() && `Group: ${lastSession.groupNotes.trim()}`,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'No notes recorded'}
                    </span>
                    <ChevronDown size={14} strokeWidth={2.2} className="ls-last-caret" aria-hidden />
                  </summary>
                  <div className="ls-last-body">
                    {lastSession.goals.length > 0 && (
                      <ul className="ls-last-goals">
                        {lastSession.goals.map((gs, i) => {
                          const gl = goalById.get(gs.goalId);
                          return (
                            <li key={`${gs.goalId}-${i}`}>
                              <b>{gl ? `${gl.goal} · ${gl.nickname || gl.goal}` : 'Goal'}:</b>{' '}
                              {[scoreLabel(gs.score), levelText(gs), gs.support, gs.rating, gs.notes].filter(Boolean).join(' · ') || 'Targeted'}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {lastSession.groupNotes.trim() && (
                      <p>
                        <b>Group notes:</b> {lastSession.groupNotes}
                      </p>
                    )}
                    {lastSession.notes.trim() && (
                      <p>
                        <b>Session notes:</b> {lastSession.notes}
                      </p>
                    )}
                  </div>
                </details>
              )}

              {activeSeen ? (
                <div className="ls-goals-section">
                  {activeEntry.goals.length > 0 ? (
                    <div className="ls-goals-list">
                      {activeEntry.goals.map((g, gi) => {
                        const goal = goalById.get(g.goalId);
                        const firstIdx = g.goalId ? activeEntry.goals.findIndex((x) => x.goalId === g.goalId) : gi;
                        const isDuplicateRow = Boolean(g.goalId && firstIdx !== gi);
                        const goalKey = isDuplicateRow
                          ? `${activeEntry.studentId}-${g.goalId}#${gi}`
                          : `${activeEntry.studentId}-${g.goalId || gi}`;
                        const skipped = skippedGoals.has(goalKey);
                        const filled = !skipped && hasData(g);
                        const isOpen = !skipped && (goalOpenState[goalKey] ?? (filled || isDuplicateRow));
                        const fullOpen = expandedText.has(goalKey);
                        const textId = `${uidBase}-goal-${safeIdx}-${gi}`;
                        const nick = goal ? goal.nickname || goal.goal : 'unassigned goal';
                        const activeStudentRec = data.students.find((s) => s.id === activeEntry.studentId);
                        const articulation = isArticulationGoal(goal, activeStudentRec);
                        const nudge = !isDuplicateRow && goal && !skipped
                          ? goalDataNudge(goalProgress(goal, data.sessionLogs, d.date || todayISO()), d.date || todayISO())
                          : '';
                        const target = goal ? goalCriterion(goal.fullGoal) : null;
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
                        const metaSummary = [levelText(g), g.support, g.rating].filter(Boolean).join(' · ');

                        return (
                          <div
                            key={`${g.goalId}-${gi}`}
                            className={`ls-goal-item${filled ? ' ls-filled' : ''}${isOpen ? ' is-open' : ''}${skipped ? ' is-skipped' : ''}`}
                          >
                            {/* Compact header row: Goal title + live + / - tally + Not today toggle */}
                            <div className="ls-goal-row-top">
                              <button
                                type="button"
                                className="ls-goal-expand"
                                aria-expanded={isOpen}
                                disabled={skipped}
                                onClick={() => toggleOpenGoal(goalKey, isOpen)}
                              >
                                <ChevronRight size={15} strokeWidth={2.4} className="ls-goal-chevron" aria-hidden />
                                {goal ? (
                                  <span className="ls-goal-label">
                                    <b>{goal.goal.replace('Goal ', '')}</b> · {nick}
                                    {isDuplicateRow && <span className="ls-goal-obj-count">{levelText(g) || 'Additional entry'}</span>}
                                    {target !== null && !skipped && !isDuplicateRow && <span className="ls-goal-target">target {target}%</span>}
                                    {shownObjectives.length > 0 && !skipped && !isDuplicateRow && (
                                      <span className="ls-goal-obj-count">
                                        {shownObjectives.length} {shownObjectives.length === 1 ? 'obj' : 'objs'}
                                      </span>
                                    )}
                                    {nudge && <span className="ls-goal-nudge">{nudge}</span>}
                                  </span>
                                ) : (
                                  <span className="ls-goal-label muted">(unassigned goal)</span>
                                )}
                              </button>

                              <div className="ls-goal-row-actions">
                                {!skipped ? (
                                  <>
                                    <TallyScore
                                      value={g.score}
                                      target={target}
                                      label={nick}
                                      describedBy={describedBy}
                                      gap={`${goalKey}:score`}
                                      blank={blankIds.has(`${goalKey}:score`)}
                                      onChange={(score) => {
                                        setGoal(safeIdx, gi, { score });
                                        if (score && goalOpenState[goalKey] === undefined) {
                                          setGoalOpenState((s) => ({ ...s, [goalKey]: true }));
                                        }
                                      }}
                                    />
                                    {isDuplicateRow ? (
                                      <button
                                        type="button"
                                        className="btn btn-quiet btn-small"
                                        title="Remove this extra position/level entry"
                                        onClick={() => removeGoalEntry(safeIdx, gi)}
                                      >
                                        <Trash2 size={14} strokeWidth={2.2} aria-hidden /> Remove
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn btn-quiet btn-small"
                                        title="Turn this goal off for today's session"
                                        onClick={() => toggleSkipGoal(goalKey)}
                                      >
                                        <EyeOff size={14} strokeWidth={2.2} aria-hidden /> Skip today
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <span className="muted">Skipped today</span>
                                    <button
                                      type="button"
                                      className="btn btn-quiet btn-small"
                                      onClick={() => toggleSkipGoal(goalKey)}
                                    >
                                      Include
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Expanded live workspace: Notes & Objectives first; Level/Support/Rating tucked away until Finalize */}
                            {isOpen && (
                              <div className="ls-goal-body">
                                {!goal && (
                                  <Select
                                    className=""
                                    ariaLabel={`Goal for ${activeName}`}
                                    value=""
                                    placeholder="(no goal) — assign…"
                                    options={assignableGoalsForRow(data, activeEntry, gi, d.date).map((x) => ({
                                      value: x.id,
                                      label: `${x.goal.replace('Goal ', '')} · ${x.nickname || x.goal}`,
                                    }))}
                                    onCommit={(goalId) => assignGoal(safeIdx, gi, goalId)}
                                  />
                                )}

                                <div className="ls-goal-toolbar">
                                  {goal?.fullGoal ? (
                                    <button
                                      type="button"
                                      className="link-btn ls-goal-full-btn"
                                      aria-expanded={fullOpen}
                                      aria-controls={textId}
                                      onClick={() => toggleFullText(goalKey)}
                                    >
                                      {fullOpen ? 'Hide full goal text' : 'Show full goal text'}
                                    </button>
                                  ) : (
                                    <span />
                                  )}
                                  {goal && (
                                    <div className="ls-goal-toolbar-actions">
                                      {articulation && (
                                        <button
                                          type="button"
                                          className="btn btn-quiet btn-small"
                                          onClick={() => addGoalEntry(safeIdx, gi, goal.id)}
                                        >
                                          <Plus size={14} strokeWidth={2.2} aria-hidden /> Add position / level
                                        </button>
                                      )}
                                      {!isDuplicateRow && (
                                        <button
                                          type="button"
                                          className="btn btn-quiet btn-small"
                                          onClick={() => setGoalDrawer({ goal, isNew: false })}
                                        >
                                          <Pencil size={14} strokeWidth={2.2} aria-hidden /> Edit goal &amp; objectives
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {goal?.fullGoal && fullOpen && (
                                  <p id={textId} className="ls-goal-text">
                                    {goal.fullGoal}
                                  </p>
                                )}

                                {goal?.notes?.trim() && (
                                  <p className="ls-goal-standing-note">Goal note: {goal.notes}</p>
                                )}

                                <label className="ls-goal-note-field">
                                  <span>Goal notes</span>
                                  <textarea
                                    rows={3}
                                    value={g.notes ?? ''}
                                    placeholder={`Session notes for ${nick}…`}
                                    onChange={(ev) => setGoal(safeIdx, gi, { notes: ev.target.value })}
                                  />
                                </label>

                                {shownObjectives.length > 0 && (
                                  <div className="ls-obj-list" aria-label={`Objectives for ${nick}`}>
                                    <div className="ls-obj-head">Objectives</div>
                                    {shownObjectives.map((obj, oi) => {
                                      const objKey = `${goalKey}-${obj.id}`;
                                      const objSkipped = skippedObjectives.has(objKey);
                                      const os = objScoreMap.get(obj.id) ?? { objectiveId: obj.id, score: '', notes: '' };
                                      const objFilled = !objSkipped && hasObjectiveData(os);
                                      return (
                                        <div
                                          key={obj.id}
                                          className={`ls-obj-row${objFilled ? ' is-filled' : ''}${objSkipped ? ' is-skipped' : ''}`}
                                        >
                                          <div className="ls-obj-label">
                                            <span className="ls-obj-text">
                                              <b>{oi + 1}.</b> {obj.text || 'Untitled objective'}
                                            </span>
                                            {!objSkipped && obj.notes.trim() && (
                                              <span className="ls-obj-standing">{obj.notes}</span>
                                            )}
                                          </div>
                                          {!objSkipped ? (
                                            <>
                                              <TallyScore
                                                compact
                                                value={os.score}
                                                label={`objective ${oi + 1}`}
                                                placeholder="7/10"
                                                className="ls-obj-score"
                                                gap={`${goalKey}:${obj.id}`}
                                                blank={blankIds.has(`${goalKey}:${obj.id}`)}
                                                onChange={(score) =>
                                                  setObjectiveScore(safeIdx, gi, obj.id, { score })
                                                }
                                              />
                                              <textarea
                                                rows={2}
                                                className="ls-obj-notes"
                                                value={os.notes}
                                                placeholder="Objective notes…"
                                                aria-label={`Notes for objective ${oi + 1}`}
                                                onChange={(ev) =>
                                                  setObjectiveScore(safeIdx, gi, obj.id, { notes: ev.target.value })
                                                }
                                              />
                                              <button
                                                type="button"
                                                className="icon-btn ls-obj-skip"
                                                title="Skip this objective today"
                                                aria-label={`Skip objective ${oi + 1} today`}
                                                onClick={() => toggleSkipObjective(objKey)}
                                              >
                                                <EyeOff size={14} strokeWidth={2.2} aria-hidden />
                                              </button>
                                            </>
                                          ) : (
                                            <button
                                              type="button"
                                              className="btn btn-quiet btn-small"
                                              onClick={() => toggleSkipObjective(objKey)}
                                            >
                                              Include
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Tucked Level / Support / Rating (also shown cleanly in the Finalize modal) */}
                                <details
                                  className="ls-goal-meta-toggle"
                                  open={metaOpen[goalKey] ?? guide}
                                  onToggle={(ev) => {
                                    const open = ev.currentTarget.open;
                                    setMetaOpen((s) => (s[goalKey] === open ? s : { ...s, [goalKey]: open }));
                                  }}
                                >
                                  <summary>
                                    <ChevronRight size={14} strokeWidth={2.4} aria-hidden />
                                    <span>Goal details</span>
                                    <span className="muted ls-goal-meta-val">
                                      {metaSummary || 'You can finish these later'}
                                    </span>
                                  </summary>
                                  <GoalMetaFields
                                    g={g}
                                    articulation={articulation}
                                    labelFor={nick}
                                    describedBy={describedBy}
                                    gapPrefix={goalKey}
                                    blank={{
                                      level: blankIds.has(`${goalKey}:level`),
                                      support: blankIds.has(`${goalKey}:support`),
                                      rating: blankIds.has(`${goalKey}:rating`),
                                    }}
                                    onChange={(patch) => setGoal(safeIdx, gi, patch)}
                                  />
                                </details>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="muted">No active goals for {activeName}.</p>
                  )}

                  <button
                    type="button"
                    className="btn btn-quiet btn-small ls-add-goal"
                    onClick={() => setGoalDrawer({ goal: blankGoal(activeEntry.studentId), isNew: true })}
                  >
                    <Plus size={16} strokeWidth={2.2} aria-hidden /> Add goal
                  </button>
                </div>
              ) : (
                <p className="muted">Not seen · {activeEntry.attendance}. No scores needed.</p>
              )}

              <label
                className={`ls-notes-label${blankIds.has(`${activeEntry.studentId}:notes`) ? ' is-blank' : ''}`}
                data-gap={`${activeEntry.studentId}:notes`}
              >
                <span className="ls-sub">
                  {d.entries.length > 1 ? `Notes for ${activeName}` : 'Session notes'}
                  {blankIds.has(`${activeEntry.studentId}:notes`) && <BlankTag />}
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
                activePreviewNote &&
                (() => {
                  const done = copied === activeEntry.studentId;
                  return (
                    <details className="ls-preview-details">
                      <summary>
                        <ChevronDown size={15} strokeWidth={2.2} aria-hidden />
                        <span>Session note preview</span>
                        <span className="spacer" />
                        <button
                          type="button"
                          className="btn btn-quiet btn-small ls-copy"
                          onClick={(ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            copyNote(activeEntry.studentId, activePreviewNote);
                          }}
                        >
                          {done ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2.2} aria-hidden />}
                          {done ? 'Copied' : 'Copy'}
                        </button>
                      </summary>
                      <p className="ls-preview-body">{activePreviewNote}</p>
                    </details>
                  );
                })()}
            </section>
          )}
        </div>
      ) : (
        <section className="ls-start-empty" aria-label="Choose a student">
          <h2>Who did you see?</h2>
          <p className="muted">Choose a student or open a scheduled group.</p>
          {liveDrafts(data).length > 0 && (
            <div className="ls-quick-picks">
              <span className="muted">Pick up where you left off:</span>
              <div className="ls-quick-chips">
                {liveDrafts(data).map((x) => (
                  <button key={x.id} type="button" className="btn btn-small" onClick={() => onOpen({ draftId: x.id })}>
                    <Pencil size={14} strokeWidth={2.2} aria-hidden /> {draftLabel(data, x)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="ls-start-picker">
            <StudentPicker
              id={`${uidBase}-student`}
              ref={studentRef}
              className="ls-student-pick"
              ariaLabel="Choose a student"
              options={addableOptions}
              placeholder="Choose a student…"
              onPick={addStudent}
            />
          </div>

          {todayPlans.length > 0 && (
            <div className="ls-quick-picks">
              <span className="muted ls-quick-label">
                <CalendarClock size={14} strokeWidth={2.2} aria-hidden /> Scheduled for {fmtMD(d.date)}:
              </span>
              <div className="ls-quick-chips">
                {todayPlans.map((plan) => {
                  const names = plan.studentIds.map(shortName).filter(Boolean).join(', ');
                  if (!names) return null;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      className="btn btn-small"
                      onClick={() => onOpen(plannedOpenRequest(plan, d.date))}
                    >
                      {fmtTime(plan.start)} · {names} ({plan.minutes}m)
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {quickStart.length > 0 && (
            <div className="ls-quick-picks">
              <span className="muted">Still to see {otherWeek ? 'that' : 'this'} week:</span>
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

      {/* After a look at Finalize: how much is blank, and a way straight to the next one */}
      {guide && (
        <div className="ls-guide" role="status">
          {gaps.length > 0 ? (
            <>
              <span className="ls-guide-text">
                <b>{gaps.length}</b> still blank
                <span className="muted"> · you can save now</span>
              </span>
              <button type="button" className="btn btn-small" onClick={nextGap}>
                Next blank field <ChevronRight size={15} strokeWidth={2.4} aria-hidden />
              </button>
            </>
          ) : (
            <span className="ls-guide-text tone-success">
              <Check size={16} strokeWidth={2.6} aria-hidden /> Everything is filled in.
            </span>
          )}
          <button type="button" className="icon-btn" aria-label="Hide blank-field hints" title="Hide these hints" onClick={() => setGuide(false)}>
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}

      <footer className="ls-page-foot">
        {missing ? (
          <span id={reasonId} className="ls-reason" role="status">
            {missing === 'student' ? 'Choose a student first' : 'Add a date'}
          </span>
        ) : (
          <span className="muted ls-hint">
            Draft saves automatically · {MOD}+Enter to finalize
            {d.entries.length > 1 ? ` · ${ALT}+1–9 switches students` : ''}
          </span>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          {hasDraft ? 'Finish later' : 'Back'}
        </button>
        {finalizeButton}
      </footer>

      {/* End-of-session Finalize modal: set Level / Support / Rating for all worked-on goals in one pass */}
      {finalizeOpen && (
        <FinalizeDialog titleId={`${uidBase}-finalize-title`} onClose={startGuide}>
            <header className="ls-finalize-head">
              <div>
                <h2 id={`${uidBase}-finalize-title`}>Finalize session</h2>
                <p className="muted">
                  {[
                    fmtDate(d.date),
                    d.startMinute != null ? fmtTime(d.startMinute) : '',
                    d.setting || 'No setting',
                    d.minutes !== null ? `${d.minutes} min` : '',
                    `${d.entries.length} ${d.entries.length === 1 ? 'student' : 'students'}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close finalize dialog"
                onClick={startGuide}
              >
                <X size={18} strokeWidth={2.2} aria-hidden />
              </button>
            </header>

            <div className="ls-finalize-body">
              {gaps.length === 0 ? (
                <p className="ls-finalize-intro tone-success">
                  <Check size={16} strokeWidth={2.6} aria-hidden /> Ready to save.
                </p>
              ) : (
                <p className="muted ls-finalize-intro">
                  <b>{gaps.length}</b> {gaps.length === 1 ? 'field is blank. Save now or fill it in first.' : 'fields are blank. Save now or fill them in first.'}
                </p>
              )}
              {backRows.length > 0 && (
                <section className="ls-fin-missing" aria-labelledby={`${uidBase}-missing`}>
                  <h3 id={`${uidBase}-missing`}>Complete in the session</h3>
                  <ul>
                    {backRows.map(({ key, title, rows }) => (
                      <li key={key}>
                        <span className="ls-fin-missing-text">
                          <b>{title}</b>
                          <span>{rows[0].field === 'notes' ? 'No entries yet' : `${gapWords(rows)} blank`}</span>
                        </span>
                        {rows[0].field === 'score' && (
                          <button type="button" className="btn btn-quiet btn-small" onClick={() => toggleSkipGoal(rows[0].goalKey)}>
                            Skip today
                          </button>
                        )}
                        <button type="button" className="btn btn-small" aria-label={`Fill in ${title}`} onClick={() => goToGap(rows[0])}>
                          Fill in
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {d.entries.map((entry, ei) => {
                const name = studentName(entry.studentId) || '(unknown student)';
                const seen = WORKED(entry.attendance);
                const workedGoals = entry.goals
                  .map((g, gi) => ({ g, gi }))
                  .filter(({ g, gi }) => !skippedGoals.has(`${entry.studentId}-${g.goalId || gi}`) && hasData(g));

                return (
                  <section key={entry.studentId} className="ls-fin-student">
                    <div className="ls-fin-student-head">
                      <h3>{name}</h3>
                      <span className={`snap-session-att ${seen ? 'is-seen' : 'is-missed'}`}>
                        {entry.attendance || 'Present'}
                      </span>
                    </div>

                    {!seen ? (
                      <p className="muted ls-fin-empty">No scores needed for this attendance status.</p>
                    ) : workedGoals.length > 0 ? (
                      <div className="ls-fin-goals">
                        {workedGoals.map(({ g, gi }) => {
                          const goal = goalById.get(g.goalId);
                          const nick = goal ? `${goal.goal.replace('Goal ', '')} · ${goal.nickname || goal.goal}` : 'IEP goal';
                          const pct = parseScore(g.score);
                          return (
                            <div key={`${g.goalId}-${gi}`} className="ls-fin-goal">
                              <div className="ls-fin-goal-title">
                                <strong>{nick}</strong>
                                {g.score && (
                                  <span className="ls-tally-pct">
                                    {g.score}
                                    {pct !== null && !g.score.includes('%') ? ` (${Math.round(pct)}%)` : ''}
                                  </span>
                                )}
                              </div>
                              <GoalMetaFields
                                g={g}
                                articulation={isArticulationGoal(goal, data.students.find((s) => s.id === entry.studentId))}
                                labelFor={`${name} ${nick}`}
                                blank={{ level: !g.level, support: !g.support, rating: !g.rating }}
                                onChange={(patch) => setGoal(ei, gi, patch)}
                              />
                              <label className="ls-goal-note-field">
                                <span>Goal notes</span>
                                <textarea
                                  rows={2}
                                  value={g.notes ?? ''}
                                  placeholder="Anything to remember about this goal today…"
                                  onChange={(ev) => setGoal(ei, gi, { notes: ev.target.value })}
                                />
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="muted ls-fin-empty">
                        {entry.notes.trim() ? 'Notes only — no goals scored.' : 'No scores or notes yet.'}
                      </p>
                    )}
                  </section>
                );
              })}
            </div>

            <footer className="ls-finalize-foot">
              <button type="button" className="btn" onClick={startGuide}>
                Back to session
              </button>
              <span className="muted ls-hint">
                {MOD}+Enter to save{next ? ` · ${MOD}+Shift+Enter for next` : ''}
              </span>
              <span className="spacer" />
              {next && (
                <button
                  type="button"
                  className="btn"
                  title={nextNames.join(', ')}
                  aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"
                  onClick={() => commitSave(true)}
                >
                  Save &amp; next: {nextLabel}
                </button>
              )}
              <button type="button" className="btn btn-primary" aria-keyshortcuts="Control+Enter Meta+Enter" onClick={() => commitSave(false)}>
                Save session
              </button>
            </footer>
        </FinalizeDialog>
      )}

      {goalDrawer && (
        <GoalDrawer
          data={data}
          initial={goalDrawer.goal}
          isNew={goalDrawer.isNew}
          todayISO={todayISO()}
          onSave={saveGoalFromDrawer}
          onCancel={() => setGoalDrawer(null)}
        />
      )}
    </div>
  );
}
