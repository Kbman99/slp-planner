import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Clock,
  Users,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { fmtDowMD, todayISO } from '../lib/dates';
import { listName, listShortName } from '../lib/people';
import {
  DEFAULT_SCHOOL_DAY,
  effectivePlanStudentIds,
  fmtRange,
  fromTimeInput,
  toTimeInput,
} from '../lib/schedule';
import {
  applyOccurrenceMove,
  checkSourceOccurrenceReadiness,
  commitOccurrenceMoveWithStore,
  evaluateOccurrenceMove,
  type OccurrenceMoveBlocker,
  type OccurrenceMoveCommitResult,
  type OccurrenceMoveDestination,
  type OccurrenceMovePlanResult,
  type OccurrenceMoveReadinessGuard,
  type OccurrenceMoveRequest,
  type OccurrenceMoveSource,
  type SourceOccurrenceReadiness,
} from '../lib/sessionOccurrenceMove';
import { effectivePlannedSetting } from '../lib/sessionSetting';
import type { AppData, ISODate, PlannedSession } from '../lib/types';
import { FormDrawer } from './FormDrawer';
import './SessionOccurrenceMove.css';

export type {
  OccurrenceMoveApplyResult,
  OccurrenceMoveBlocker,
  OccurrenceMoveCommitResult,
  OccurrenceMoveDestination,
  OccurrenceMovePlanResult,
  OccurrenceMoveReadinessGuard,
  OccurrenceMoveRequest,
  OccurrenceMoveSource,
  SourceOccurrenceReadiness,
} from '../lib/sessionOccurrenceMove';

/**
 * Dedicated CSS selectors for every student-name / clinical-PII element rendered by
 * `SessionOccurrenceMoveDialog`. Integrators should include these in `PII_SELECTOR_LIST`
 * (`src/lib/piiBlur.ts`) so bug-report screenshots mask all participant names and
 * conflict/blocker lines naming students.
 */
export const OCCURRENCE_MOVE_PII_SELECTORS: readonly string[] = [
  '.som-participant-name',
  '.som-blocked-item',
  '.som-override-item',
];

export interface PendingOccurrenceMoveConfirmation {
  source: OccurrenceMoveSource;
  initialDestination: OccurrenceMoveDestination;
  reason: 'override';
  evaluation: OccurrenceMovePlanResult;
  returnFocusTo?: HTMLElement | null;
}

export interface OccurrenceMoveParticipant {
  id: string;
  fullName: string;
  shortName: string;
}

export interface OccurrenceMoveDialogContext {
  sourcePlan: PlannedSession | null;
  participants: OccurrenceMoveParticipant[];
  preservedMinutes: number;
  sourceSetting: string;
  isRepeating: boolean;
  sourceReadiness: SourceOccurrenceReadiness;
}

export interface OccurrenceMoveDialogControlState {
  status: OccurrenceMovePlanResult['status'];
  submitDisabled: boolean;
  submitLabel: string;
  pillLabel: string;
  pillClass: 'som-pill-ready' | 'som-pill-warn' | 'som-pill-blocked';
  canSubmit: boolean;
  requiresOverrideCheck: boolean;
}

/**
 * Pure helper: resolve source plan metadata, all effective participants on `source.sourceDate`,
 * preserved duration, effective setting, and exact-occurrence logged/draft preflight readiness.
 */
export function resolveOccurrenceMoveDialogContext(
  data: AppData,
  source: OccurrenceMoveSource,
  asOf?: ISODate,
  fallbackMinutes = 30,
): OccurrenceMoveDialogContext {
  const effectiveAsOf = asOf ?? todayISO();
  const sourcePlan = data.plannedSessions.find((p) => p.id === source.sourcePlanId) ?? null;
  const participantIds = sourcePlan
    ? effectivePlanStudentIds(data, sourcePlan, source.sourceDate, effectiveAsOf)
    : [];
  const studentsById = new Map(data.students.map((s) => [s.id, s]));
  const participants: OccurrenceMoveParticipant[] = participantIds.map((id) => {
    const s = studentsById.get(id);
    return {
      id,
      fullName: s ? listName(data, s) : 'Unknown student',
      shortName: s ? listShortName(data, s) : 'Student',
    };
  });
  const preservedMinutes = sourcePlan?.minutes ?? fallbackMinutes;
  const sourceSetting = effectivePlannedSetting(sourcePlan?.setting, participants.length);
  const isRepeating = Boolean(sourcePlan && sourcePlan.everyWeeks > 0);
  const sourceReadiness = checkSourceOccurrenceReadiness(data, source);

  return {
    sourcePlan,
    participants,
    preservedMinutes,
    sourceSetting,
    isRepeating,
    sourceReadiness,
  };
}

/**
 * Pure helper: build a whole-occurrence move request for an actual date and start time
 * preserving the source occurrence's exact duration (no join-existing mode).
 */
export function buildOccurrenceMoveRequest(
  source: OccurrenceMoveSource,
  targetDate: ISODate,
  targetStart: number,
  preservedMinutes: number,
  overrides?: Pick<OccurrenceMoveDestination, 'setting' | 'notes'>,
): OccurrenceMoveRequest {
  const destination: OccurrenceMoveDestination = {
    date: targetDate,
    start: targetStart,
    minutes: preservedMinutes,
  };
  if (overrides?.setting !== undefined) destination.setting = overrides.setting;
  if (overrides?.notes !== undefined) destination.notes = overrides.notes;
  return {
    sourcePlanId: source.sourcePlanId,
    sourceDate: source.sourceDate,
    destination,
  };
}

/**
 * Pure helper: evaluate a whole-occurrence move with exact logged/draft preflight surfaced
 * immediately (even before the user edits date/time away from the source no-op slot).
 */
export function evaluateOccurrenceMoveWithPreflight(
  data: AppData,
  request: OccurrenceMoveRequest,
  opts: { asOf?: ISODate; readinessGuard?: OccurrenceMoveReadinessGuard } = {},
): OccurrenceMovePlanResult {
  const preflight = checkSourceOccurrenceReadiness(data, {
    sourcePlanId: request.sourcePlanId,
    sourceDate: request.sourceDate,
  });
  const live = evaluateOccurrenceMove(data, request, opts);

  if (!preflight.canMove) {
    // Surface exact-occurrence logged/draft blockers ahead of a mere no-op so users
    // opening "Move session…" on a logged/drafted card immediately see why it is read-only.
    const existingCodes = new Set(live.blockers.map((b) => b.code));
    const nonNoOpBlockers = live.blockers.filter((b) => b.code !== 'no-op');
    const preflightBlockers: OccurrenceMoveBlocker[] = preflight.blockers
      .filter((b) => !existingCodes.has(b.code))
      .map((b) => ({
        code: b.code,
        message: b.message,
        recordKind: b.recordKind,
        recordId: b.recordId,
      }));
    const mergedBlockers = [...preflightBlockers, ...nonNoOpBlockers];
    if (mergedBlockers.length > 0) {
      return {
        status: 'blocked',
        canApply: false,
        requiresConfirmation: false,
        blockers: mergedBlockers,
        overrides: [],
        target: live.target,
      };
    }
  }

  return live;
}

/** Pure helper: derive submit button & status pill state from an evaluation and checkbox state. */
export function resolveOccurrenceMoveDialogState(
  evaluation: OccurrenceMovePlanResult,
  overrideConfirmed: boolean,
): OccurrenceMoveDialogControlState {
  const requiresOverrideCheck = evaluation.status === 'needs-confirmation' || evaluation.requiresConfirmation;
  const submitDisabled =
    evaluation.status === 'blocked' || (requiresOverrideCheck && !overrideConfirmed);
  const submitLabel = requiresOverrideCheck ? 'Move session anyway' : 'Move session';
  const pillLabel =
    evaluation.status === 'blocked'
      ? 'Blocked'
      : evaluation.status === 'needs-confirmation'
        ? 'Needs confirmation'
        : 'Ready';
  const pillClass =
    evaluation.status === 'blocked'
      ? 'som-pill-blocked'
      : evaluation.status === 'needs-confirmation'
        ? 'som-pill-warn'
        : 'som-pill-ready';

  return {
    status: evaluation.status,
    submitDisabled,
    submitLabel,
    pillLabel,
    pillClass,
    canSubmit: !submitDisabled,
    requiresOverrideCheck,
  };
}

/** Pure helper: format the target date/time route label for the day-only preview. */
export function formatOccurrenceDestinationSummary(
  date: ISODate,
  start: number,
  minutes: number,
  setting?: string,
): string {
  const dateText = fmtDowMD(date) || date || 'Pick a date';
  const timeText =
    Number.isInteger(start) && Number.isInteger(minutes) && minutes > 0
      ? fmtRange(start, minutes)
      : '';
  return [dateText, timeText, setting].filter(Boolean).join(' · ');
}

function restoreFocusElement(target: HTMLElement | null | undefined) {
  if (!target || !target.isConnected) return;
  queueMicrotask(() => {
    if (target.isConnected) target.focus();
  });
}

/* ---------- Accessible whole-session move action button ---------- */

export interface MoveSessionActionButtonProps {
  data: AppData;
  source: OccurrenceMoveSource;
  /** Visible button text; defaults to "Move session…". */
  label?: string;
  /** Disable button directly when source occurrence is already logged/drafted. Defaults to false so keyboard users can open and read why. */
  disableWhenBlocked?: boolean;
  className?: string;
  onOpenMove: (source: OccurrenceMoveSource, triggerEl: HTMLButtonElement) => void;
}

/**
 * Keyboard-accessible "Move session…" action for moving a whole scheduled occurrence on one date.
 * Preflights exact-occurrence saved logs and active drafts without blocking keyboard discovery by default.
 */
export function MoveSessionActionButton({
  data,
  source,
  label = 'Move session…',
  disableWhenBlocked = false,
  className,
  onOpenMove,
}: MoveSessionActionButtonProps) {
  const readiness = useMemo(() => checkSourceOccurrenceReadiness(data, source), [data, source]);
  const sourcePlan = useMemo(
    () => data.plannedSessions.find((p) => p.id === source.sourcePlanId) ?? null,
    [data.plannedSessions, source.sourcePlanId],
  );
  const sourceDateText = fmtDowMD(source.sourceDate) || source.sourceDate;
  const sourceTimeText = sourcePlan ? fmtRange(sourcePlan.start, sourcePlan.minutes) : '';
  const blockedReason = readiness.blockers[0]?.message;

  return (
    <button
      type="button"
      className={`btn btn-small som-trigger-btn${!readiness.canMove ? ' is-blocked' : ''}${className ? ` ${className}` : ''}`}
      data-move-occurrence-plan-id={source.sourcePlanId}
      data-move-occurrence-date={source.sourceDate}
      data-move-occurrence-blocked={!readiness.canMove ? 'true' : 'false'}
      aria-label={`Move session on ${sourceDateText}${sourceTimeText ? ` at ${sourceTimeText}` : ''}…`}
      title={blockedReason ?? `Move whole session on ${sourceDateText}`}
      disabled={disableWhenBlocked && !readiness.canMove}
      onClick={(e) => {
        e.stopPropagation();
        onOpenMove(source, e.currentTarget);
      }}
    >
      <CalendarClock size={14} strokeWidth={2.2} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

/* ---------- FormDrawer-based whole-occurrence move & conflict confirmation dialog ---------- */

export interface SessionOccurrenceMoveDialogProps {
  data: AppData;
  source: OccurrenceMoveSource;
  /** Optional pre-populated destination (e.g. from a whole-bubble drag drop onto a conflict slot). */
  initialDestination?: OccurrenceMoveDestination | null;
  /** Optional element or ref to restore focus to on Esc / Cancel / Commit. */
  returnFocusTo?: HTMLElement | RefObject<HTMLElement | null> | null;
  /** Reference date for dismissal cutoffs; defaults to todayISO(). */
  asOf?: ISODate;
  /** Optional extra readiness guard composed after built-in exact-occurrence log/draft checks. */
  readinessGuard?: OccurrenceMoveReadinessGuard;
  /** Store `setData` to commit atomically inside a fresh AppData transaction with Undo. */
  setData?: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean;
  /** Custom commit handler when the parent owns AppData transactions outside `useStore()`. */
  onCommitMove?: (
    request: OccurrenceMoveRequest,
    opts: { allowOverrides: boolean },
  ) => OccurrenceMoveCommitResult;
  /** Called once a whole-occurrence move commits. */
  onMoved?: (result: OccurrenceMoveCommitResult, request: OccurrenceMoveRequest) => void;
  /** Called when the user cancels or closes the dialog (Esc / Cancel / backdrop). */
  onClose: () => void;
}

/**
 * Keyboard-accessible FormDrawer dialog for moving a whole scheduled session occurrence on one exact date
 * (or confirming a whole-bubble conflict drop with an initial destination).
 * Preserves the source duration, names every effective participant, never joins another session,
 * preflights exact-occurrence logs/drafts, and revalidates inside the atomic commit transaction.
 */
export function SessionOccurrenceMoveDialog({
  data,
  source,
  initialDestination,
  returnFocusTo,
  asOf,
  readinessGuard,
  setData,
  onCommitMove,
  onMoved,
  onClose,
}: SessionOccurrenceMoveDialogProps) {
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const context = useMemo(
    () => resolveOccurrenceMoveDialogContext(data, source, asOf, initialDestination?.minutes ?? 30),
    [data, source, asOf, initialDestination?.minutes],
  );
  const { sourcePlan, participants, preservedMinutes, sourceSetting, isRepeating } = context;

  const [fallbackOpener] = useState<HTMLElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const active = document.activeElement;
    return active instanceof HTMLElement ? active : null;
  });

  const initialDate = initialDestination?.date ?? source.sourceDate;
  const initialStart = initialDestination?.start ?? sourcePlan?.start ?? schoolDay.start;

  const [targetDate, setTargetDate] = useState<ISODate>(initialDate);
  const [startMin, setStartMin] = useState<number>(initialStart);
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [transactionError, setTransactionError] = useState<OccurrenceMovePlanResult | null>(null);

  const request = useMemo(
    () =>
      buildOccurrenceMoveRequest(source, targetDate, startMin, preservedMinutes, {
        setting: initialDestination?.setting,
        notes: initialDestination?.notes,
      }),
    [source, targetDate, startMin, preservedMinutes, initialDestination?.setting, initialDestination?.notes],
  );

  // Reset explicit conflict confirmation and stale commit errors whenever destination changes.
  const destKey = `${targetDate}|${startMin}`;
  const prevDestKeyRef = useRef(destKey);
  useEffect(() => {
    if (prevDestKeyRef.current !== destKey) {
      prevDestKeyRef.current = destKey;
      setOverrideConfirmed(false);
      setTransactionError(null);
    }
  }, [destKey]);

  const liveEvaluation = useMemo(
    () => evaluateOccurrenceMoveWithPreflight(data, request, { asOf, readinessGuard }),
    [data, request, asOf, readinessGuard],
  );

  const evaluation = transactionError ?? liveEvaluation;
  const controlState = useMemo(
    () => resolveOccurrenceMoveDialogState(evaluation, overrideConfirmed),
    [evaluation, overrideConfirmed],
  );

  const finishClose = useCallback(() => {
    const explicit =
      returnFocusTo && 'current' in returnFocusTo
        ? returnFocusTo.current
        : (returnFocusTo ?? null);
    onClose();
    restoreFocusElement(explicit ?? fallbackOpener);
  }, [onClose, returnFocusTo, fallbackOpener]);

  const handleSubmit = useCallback(() => {
    if (!controlState.canSubmit) return;

    const allowOverrides = controlState.requiresOverrideCheck && overrideConfirmed;
    let result: OccurrenceMoveCommitResult;

    if (onCommitMove) {
      result = onCommitMove(request, { allowOverrides });
    } else if (setData) {
      result = commitOccurrenceMoveWithStore(setData, data, request, {
        asOf,
        allowOverrides,
        readinessGuard,
      });
    } else {
      result = applyOccurrenceMove(data, request, {
        asOf,
        allowOverrides,
        readinessGuard,
      });
    }

    if (!result.applied) {
      // Fresh in-transaction revalidation blocked or discovered new conflicts.
      setTransactionError(result);
      if (result.requiresConfirmation) setOverrideConfirmed(false);
      return;
    }

    onMoved?.(result, request);
    finishClose();
  }, [
    controlState.canSubmit,
    controlState.requiresOverrideCheck,
    overrideConfirmed,
    onCommitMove,
    setData,
    data,
    request,
    asOf,
    readinessGuard,
    onMoved,
    finishClose,
  ]);

  const sourceDateText = fmtDowMD(source.sourceDate) || source.sourceDate;
  const sourceTimeText = sourcePlan ? fmtRange(sourcePlan.start, sourcePlan.minutes) : '';
  const targetDateText = fmtDowMD(targetDate) || targetDate;
  const targetSetting = evaluation.target?.setting ?? sourceSetting;
  const targetSummary = formatOccurrenceDestinationSummary(
    targetDate,
    startMin,
    preservedMinutes,
    targetSetting || undefined,
  );
  const participantCountLabel =
    participants.length === 1 ? '1 student' : `${participants.length} students`;

  return (
    <FormDrawer
      title="Move session"
      className="som-drawer"
      onCancel={finishClose}
      onSubmit={handleSubmit}
      submit={{ label: controlState.submitLabel, disabled: controlState.submitDisabled }}
    >
      <div className="drawer-fields" data-area="session_occurrence_move">
        <div className="som-context">
          <p className="som-context-schedule">
            Scheduled {sourceDateText}
            {sourceTimeText ? ` · ${sourceTimeText}` : ''}
            {sourceSetting ? ` · ${sourceSetting}` : ''}
          </p>
          <div className="som-participants">
            <p className="som-participants-head">
              <Users size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>
                {participants.length === 1 ? 'Student (1)' : `Students (${participants.length})`}
              </span>
            </p>
            {participants.length > 0 ? (
              <ul className="som-participant-list" aria-label="Session participants">
                {participants.map((p) => (
                  <li
                    key={p.id}
                    className="som-participant-name"
                    data-occurrence-participant-id={p.id}
                  >
                    {p.fullName}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="som-participants-empty">No eligible students on this date.</p>
            )}
          </div>
        </div>

        <p className="som-scope-note">
          <CalendarClock size={15} strokeWidth={2.2} aria-hidden="true" />
          <span>
            {isRepeating
              ? `Moves ${sourceDateText} only. The repeating weekly template and other dates stay unchanged.`
              : `Moves this single-date occurrence only. Saved session logs and drafts are never altered.`}
          </span>
        </p>

        <label className="field">
          Target date
          <input
            type="date"
            required
            data-initial-focus=""
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
        </label>

        <div className="drawer-field-pair">
          <label className="field">
            Start time
            <input
              type="time"
              step={60}
              value={toTimeInput(startMin)}
              onChange={(e) => {
                const parsed = fromTimeInput(e.target.value);
                if (parsed !== null) setStartMin(parsed);
              }}
            />
          </label>
          <div className="som-length-field">
            <span className="som-length-label">Length</span>
            <div className="som-length-value" data-occurrence-length-min={preservedMinutes}>
              <Clock size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{preservedMinutes} min</span>
              <span className="som-length-hint">Same length</span>
            </div>
          </div>
        </div>

        <section className="som-preview" aria-label="Day-only move preview">
          <div className="som-preview-head">
            <h3 className="som-preview-title">Day-only preview</h3>
            <span className={`som-pill ${controlState.pillClass}`} data-occurrence-move-status={evaluation.status}>
              {controlState.pillLabel}
            </span>
          </div>
          <p className="som-preview-route">
            <span>
              {sourceDateText}
              {sourceTimeText ? ` · ${sourceTimeText}` : ''}
            </span>
            <ArrowRight size={14} strokeWidth={2.3} className="som-preview-arrow" aria-hidden="true" />
            <span>{targetSummary}</span>
          </p>
          <p className="som-preview-detail">
            {isRepeating
              ? `Creates a one-off session for ${participantCountLabel} on ${targetDateText} (${preservedMinutes} min) and vacates ${sourceDateText} only. Other dates in the repeating series stay untouched.`
              : `Moves this one-off session for ${participantCountLabel} in place to ${targetDateText} (${preservedMinutes} min).`}
          </p>
        </section>

        {evaluation.status === 'blocked' && (
          <div className="som-blocked" role="alert" data-occurrence-move-alert="blocked">
            <p className="som-blocked-title">
              <AlertCircle size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Cannot move session</span>
            </p>
            <ul>
              {evaluation.blockers.map((b, idx) => (
                <li key={`${b.code}-${idx}`} className="som-blocked-item">
                  {b.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {evaluation.status === 'needs-confirmation' && (
          <div className="som-override" role="status" data-occurrence-move-alert="override">
            <p className="som-override-title">
              <AlertTriangle size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Schedule conflicts — confirm override to continue</span>
            </p>
            <ul>
              {evaluation.overrides.map((ov, idx) => (
                <li key={`${ov.kind}-${idx}`} className="som-override-item">
                  {ov.message}
                </li>
              ))}
            </ul>
            <label className="som-override-check">
              <input
                type="checkbox"
                checked={overrideConfirmed}
                onChange={(e) => setOverrideConfirmed(e.target.checked)}
              />
              <span>
                Move session despite {evaluation.overrides.length === 1 ? 'this conflict' : 'these conflicts'}
              </span>
            </label>
          </div>
        )}
      </div>
    </FormDrawer>
  );
}
