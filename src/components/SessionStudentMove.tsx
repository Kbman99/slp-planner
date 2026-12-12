import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  GripVertical,
  Users,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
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
import type {
  DragAvailabilityCell,
  DragAvailabilityMap,
  DragAvailabilitySource,
} from '../lib/sessionDragAvailability';
import { getDragAvailabilityCell } from '../lib/sessionDragAvailability';
import type {
  StudentMoveDestination,
  StudentMovePlanResult,
  StudentMoveReadinessGuard,
  StudentMoveRequest,
} from '../lib/sessionMove';
import {
  applyOccurrenceMove,
  checkSourceOccurrenceReadiness,
  commitOccurrenceMoveWithStore,
  evaluateOccurrenceMove,
  type OccurrenceMoveCommitResult,
  type OccurrenceMoveDestination,
  type OccurrenceMovePlanResult,
  type OccurrenceMoveReadinessGuard,
  type OccurrenceMoveRequest,
  type OccurrenceMoveSource,
  type SourceOccurrenceReadiness,
} from '../lib/sessionOccurrenceMove';
import {
  DRAG_SNAP_MINUTES,
  DRAG_THRESHOLD_PX,
  applyStudentMoveWithReadiness,
  buildOccupiedOccurrenceBlockResult,
  checkSourceParticipantReadiness,
  commitStudentMoveWithStore,
  createOccurrenceMoveCandidateEvaluator,
  decideOccurrencePointerDropOutcome,
  decidePointerDropOutcome,
  evaluateStudentMoveWithReadiness,
  formatDestinationSummary,
  formatOccurrenceParticipantsSummary,
  hasExceededDragThreshold,
  listEligibleJoinTargets,
  snapCardOffsetToSlot,
  snapOffsetToSlot,
  type DragDropResolveContext,
  type DragMoveSource,
  type DragPointerPoint,
  type GridDropDestinationResolver,
  type OccurrencePointerDropDecision,
  type ResolvedGridDropTarget,
  type SourceParticipantReadiness,
  type StudentMoveCommitResult,
  type StudentMoveSource,
  type UnifiedGridDropDestinationResolver,
} from '../lib/sessionMoveReadiness';
import {
  DEFAULT_HOUR_HEIGHT_PX,
  minuteToOffsetPx,
  readWeekTimeScale,
  snapOffsetPxToSlot,
} from '../lib/sessionWeekGridGeometry';
import { useOverlayTimeScale } from './SessionWeekTimeScale';
import { restoreFocusElement } from '../lib/sessionMoveShared';
import { effectivePlanSetting, effectivePlannedSetting } from '../lib/sessionSetting';
import type { AppData, ISODate } from '../lib/types';
import { FormDrawer } from './FormDrawer';
import './SessionStudentMove.css';

export {
  OCCUPIED_OCCURRENCE_MERGE_BLOCK_CODE,
  buildOccupiedOccurrenceBlockResult,
  createOccurrenceMoveCandidateEvaluator,
  decideOccurrencePointerDropOutcome,
  formatOccurrenceParticipantsSummary,
  snapCardOffsetToSlot,
} from '../lib/sessionMoveReadiness';

export type {
  DragAvailabilitySource,
  DragDropResolveContext,
  DragMoveSource,
  DragPointerPoint,
  GridDropDestinationResolver,
  OccurrenceMoveCommitResult,
  OccurrenceMoveDestination,
  OccurrenceMovePlanResult,
  OccurrenceMoveReadinessGuard,
  OccurrenceMoveRequest,
  OccurrenceMoveSource,
  OccurrencePointerDropDecision,
  ResolvedGridDropTarget,
  SourceOccurrenceReadiness,
  SourceParticipantReadiness,
  StudentMoveCommitResult,
  StudentMoveSource,
  UnifiedGridDropDestinationResolver,
};

export interface PendingMoveConfirmation {
  source: StudentMoveSource;
  initialDestination: StudentMoveDestination;
  reason: 'join-existing' | 'override';
  evaluation: StudentMovePlanResult;
  returnFocusTo?: HTMLElement | null;
}

export interface PendingOccurrenceMoveConfirmation {
  source: OccurrenceMoveSource;
  initialDestination: OccurrenceMoveDestination;
  reason: 'override';
  evaluation: OccurrenceMovePlanResult;
  returnFocusTo?: HTMLElement | null;
}

export interface ActiveStudentDragState {
  /** 'student' for single-student drags; 'occurrence' for whole planned-occurrence drags. */
  mode?: 'student' | 'occurrence';
  /**
   * Backwards-compatible source descriptor.
   * For whole-occurrence drags, `studentId` is `''` (never matches a real student ID)
   * and `occurrenceSource` holds the exact `{ sourcePlanId, sourceDate }` pair.
   */
  source: StudentMoveSource;
  /** Exact whole-occurrence source `{ sourcePlanId, sourceDate }` when `mode === 'occurrence'`. */
  occurrenceSource?: OccurrenceMoveSource;
  /** Display title shown in the floating drag preview (student short name or session roster summary). */
  studentName: string;
  /** Effective duration in minutes for duration-aware previews and slot highlights. */
  durationMin?: number;
  /** Effective participant count when dragging a whole occurrence. */
  participantCount?: number;
  /** Source `[data-event-id]` of the card currently being dragged, if started from a grid card. */
  sourceEventId?: string;
  pointer: DragPointerPoint;
  resolvedTarget: ResolvedGridDropTarget | null;
  evaluation: StudentMovePlanResult | OccurrenceMovePlanResult | null;
  sourceReadiness: SourceParticipantReadiness;
  occurrenceReadiness?: SourceOccurrenceReadiness;
}

export interface MoveStudentActionButtonProps {
  data: AppData;
  source: StudentMoveSource;
  /** Visible button text; defaults to "Move student…". */
  label?: string;
  /** Disable button directly when source participant is already logged/drafted. Defaults to false so users can open and read why. */
  disableWhenBlocked?: boolean;
  className?: string;
  onOpenMove: (source: StudentMoveSource, triggerEl: HTMLButtonElement) => void;
}

/**
 * One visible, keyboard-accessible "Move student…" action per participant.
 * Always provides a unique accessible name identifying the participant.
 */
export function MoveStudentActionButton({
  data,
  source,
  label = 'Move student…',
  disableWhenBlocked = false,
  className,
  onOpenMove,
}: MoveStudentActionButtonProps) {
  const student = data.students.find((s) => s.id === source.studentId);
  const fullName = student ? listName(data, student) : 'student';
  const readiness = useMemo(() => checkSourceParticipantReadiness(data, source), [data, source]);
  const blockedReason = readiness.blockers[0]?.message;

  return (
    <button
      type="button"
      className={`btn btn-small ssm-trigger-btn${!readiness.canMove ? ' is-blocked' : ''}${className ? ` ${className}` : ''}`}
      data-move-student-id={source.studentId}
      data-move-plan-id={source.sourcePlanId}
      data-move-date={source.sourceDate}
      data-move-blocked={!readiness.canMove ? 'true' : 'false'}
      aria-label={`Move ${fullName}…`}
      title={blockedReason ?? `Move ${fullName} on ${fmtDowMD(source.sourceDate) || source.sourceDate}`}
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

export interface SessionStudentMoveDialogProps {
  data: AppData;
  source: StudentMoveSource;
  /** Optional pre-populated destination (e.g. from a pointer drop onto an occupied group or override slot). */
  initialDestination?: StudentMoveDestination | null;
  /** Optional element or ref to restore focus to on Esc / Cancel / Commit. */
  returnFocusTo?: HTMLElement | RefObject<HTMLElement | null> | null;
  /** Reference date for dismissal cutoffs; defaults to todayISO(). */
  asOf?: ISODate;
  /** Optional extra readiness guard composed with the exact-occurrence guard. */
  readinessGuard?: StudentMoveReadinessGuard;
  /** Store `setData` to commit the move directly in a fresh AppData transaction with Undo. */
  setData?: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean;
  /** Custom commit handler when the parent owns AppData transactions outside `useStore()`. */
  onCommitMove?: (
    request: StudentMoveRequest,
    opts: { allowOverrides: boolean },
  ) => StudentMoveCommitResult;
  /** Called with the clean publish result once a move commits. */
  onMoved?: (result: StudentMoveCommitResult, request: StudentMoveRequest) => void;
  /** Called when the user cancels or closes the dialog (Esc / Cancel / backdrop). */
  onClose: () => void;
}

type MoveMode = 'new-one-off' | 'existing-occurrence';

/**
 * Keyboard-accessible modal dialog for moving a single student on one exact occurrence date.
 * Reuses FormDrawer, app form controls, and design tokens. Never mutates recurring templates,
 * existing SessionLogs, or SessionDrafts.
 */
export function SessionStudentMoveDialog({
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
}: SessionStudentMoveDialogProps) {
  const sourcePlan = useMemo(
    () => data.plannedSessions.find((p) => p.id === source.sourcePlanId) ?? null,
    [data.plannedSessions, source.sourcePlanId],
  );
  const student = useMemo(
    () => data.students.find((s) => s.id === source.studentId) ?? null,
    [data.students, source.studentId],
  );
  const studentFullName = student ? listName(data, student) : 'Unknown student';
  const studentShort = student ? listShortName(data, student) : 'Student';
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;

  const [fallbackOpener] = useState<HTMLElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const active = document.activeElement;
    return active instanceof HTMLElement ? active : null;
  });

  const initialMode: MoveMode =
    initialDestination?.kind === 'existing-occurrence' ? 'existing-occurrence' : 'new-one-off';
  const initialDate =
    initialDestination?.kind === 'existing-occurrence'
      ? initialDestination.targetDate
      : initialDestination?.kind === 'new-one-off'
        ? initialDestination.date
        : source.sourceDate;
  const initialStart =
    initialDestination?.kind === 'new-one-off'
      ? initialDestination.start
      : (sourcePlan?.start ?? schoolDay.start);
  const initialMinutes =
    initialDestination?.kind === 'new-one-off' && typeof initialDestination.minutes === 'number'
      ? initialDestination.minutes
      : (sourcePlan?.minutes ?? 30);
  const initialTargetPlanId =
    initialDestination?.kind === 'existing-occurrence' ? initialDestination.targetPlanId : '';

  const [mode, setMode] = useState<MoveMode>(initialMode);
  const [targetDate, setTargetDate] = useState<ISODate>(initialDate);
  const [startMin, setStartMin] = useState<number>(initialStart);
  const [minutes, setMinutes] = useState<number>(initialMinutes);
  const [targetPlanId, setTargetPlanId] = useState<string>(initialTargetPlanId);
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [transactionError, setTransactionError] = useState<StudentMovePlanResult | null>(null);

  const joinTargets = useMemo(
    () =>
      listEligibleJoinTargets(data, source, targetDate, {
        asOf,
        readinessGuard,
        includeBlocked: true,
      }),
    [data, source, targetDate, asOf, readinessGuard],
  );

  const joinableCount = useMemo(
    () => joinTargets.filter((t) => t.evaluation.status !== 'blocked').length,
    [joinTargets],
  );

  // If in join mode and current selection is not in targetDate's list, pick the first joinable one.
  const effectiveTargetPlanId = useMemo(() => {
    if (mode !== 'existing-occurrence') return targetPlanId;
    if (joinTargets.some((t) => t.plan.id === targetPlanId)) return targetPlanId;
    const firstJoinable = joinTargets.find((t) => t.evaluation.status !== 'blocked');
    return firstJoinable?.plan.id ?? joinTargets[0]?.plan.id ?? '';
  }, [mode, targetPlanId, joinTargets]);

  const request: StudentMoveRequest = useMemo(() => {
    if (mode === 'existing-occurrence') {
      return {
        studentId: source.studentId,
        sourcePlanId: source.sourcePlanId,
        sourceDate: source.sourceDate,
        destination: {
          kind: 'existing-occurrence',
          targetPlanId: effectiveTargetPlanId,
          targetDate,
        },
      };
    }
    return {
      studentId: source.studentId,
      sourcePlanId: source.sourcePlanId,
      sourceDate: source.sourceDate,
      destination: {
        kind: 'new-one-off',
        date: targetDate,
        start: startMin,
        minutes,
      },
    };
  }, [mode, source, effectiveTargetPlanId, targetDate, startMin, minutes]);

  // Reset explicit override confirmation whenever destination inputs change.
  const destKey = JSON.stringify(request.destination);
  const prevDestKeyRef = useRef(destKey);
  useEffect(() => {
    if (prevDestKeyRef.current !== destKey) {
      prevDestKeyRef.current = destKey;
      setOverrideConfirmed(false);
      setTransactionError(null);
    }
  }, [destKey]);

  const liveEvaluation = useMemo(
    () => evaluateStudentMoveWithReadiness(data, request, { asOf, readinessGuard }),
    [data, request, asOf, readinessGuard],
  );

  const evaluation = transactionError ?? liveEvaluation;

  const sourceParticipantCount = useMemo(() => {
    if (!sourcePlan) return 0;
    return effectivePlanStudentIds(data, sourcePlan, source.sourceDate, asOf ?? todayISO()).length;
  }, [data, sourcePlan, source.sourceDate, asOf]);
  const sourceSetting = effectivePlannedSetting(sourcePlan?.setting, sourceParticipantCount);

  const isRepeatingSource = Boolean(sourcePlan && sourcePlan.everyWeeks > 0);
  const selectedJoinTarget = useMemo(
    () => joinTargets.find((t) => t.plan.id === effectiveTargetPlanId) ?? null,
    [joinTargets, effectiveTargetPlanId],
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
    if (evaluation.status === 'blocked') return;
    if (evaluation.requiresConfirmation && !overrideConfirmed) return;

    const allowOverrides = evaluation.requiresConfirmation && overrideConfirmed;
    let result: StudentMoveCommitResult;

    if (onCommitMove) {
      result = onCommitMove(request, { allowOverrides });
    } else if (setData) {
      result = commitStudentMoveWithStore(setData, data, request, {
        asOf,
        allowOverrides,
        readinessGuard,
      });
    } else {
      result = applyStudentMoveWithReadiness(data, request, {
        asOf,
        allowOverrides,
        readinessGuard,
      });
    }

    if (!result.applied) {
      // Fresh in-transaction re-check blocked or discovered new overrides.
      setTransactionError(result);
      if (result.requiresConfirmation) setOverrideConfirmed(false);
      return;
    }

    onMoved?.(result, request);
    finishClose();
  }, [
    evaluation,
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

  const submitDisabled =
    evaluation.status === 'blocked' ||
    (mode === 'existing-occurrence' && !effectiveTargetPlanId) ||
    (evaluation.requiresConfirmation && !overrideConfirmed);

  const submitLabel =
    mode === 'existing-occurrence'
      ? evaluation.requiresConfirmation
        ? 'Join session anyway'
        : 'Join session'
      : evaluation.requiresConfirmation
        ? 'Move anyway'
        : 'Move student';

  const sourceTimeText = sourcePlan ? fmtRange(sourcePlan.start, sourcePlan.minutes) : '';
  const sourceDateText = fmtDowMD(source.sourceDate) || source.sourceDate;
  const targetSummary = formatDestinationSummary(data, request.destination, sourcePlan?.minutes ?? minutes);

  return (
    <FormDrawer
      title={`Move ${studentShort}`}
      className="ssm-drawer"
      onCancel={finishClose}
      onSubmit={handleSubmit}
      submit={{ label: submitLabel, disabled: submitDisabled }}
    >
      <div className="drawer-fields" data-area="session_student_move">
        <div className="ssm-context">
          <p className="ssm-context-student">{studentFullName}</p>
          <p className="ssm-context-source">
            Scheduled {sourceDateText}
            {sourceTimeText ? ` · ${sourceTimeText}` : ''}
            {sourceSetting ? ` · ${sourceSetting}` : ''}
          </p>
        </div>

        <p className="ssm-scope-note">
          <CalendarClock size={15} strokeWidth={2.2} aria-hidden="true" />
          <span>
            {isRepeatingSource
              ? `Changes ${sourceDateText} only. The repeating weekly template stays unchanged.`
              : `Moves this single-date occurrence only. Saved session logs and drafts are never altered.`}
          </span>
        </p>

        <div className="ssm-mode-switch" role="group" aria-label="Move destination type">
          <button
            type="button"
            className="ssm-mode-btn"
            aria-pressed={mode === 'new-one-off'}
            onClick={() => setMode('new-one-off')}
          >
            <CalendarClock size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>New time</span>
          </button>
          <button
            type="button"
            className="ssm-mode-btn"
            aria-pressed={mode === 'existing-occurrence'}
            onClick={() => setMode('existing-occurrence')}
          >
            <Users size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>Join existing</span>
            <span className="ssm-mode-count">{joinableCount}</span>
          </button>
        </div>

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

        {mode === 'new-one-off' ? (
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
            <label className="field">
              Length (minutes)
              <input
                type="number"
                min={5}
                max={240}
                step={1}
                value={minutes || ''}
                onChange={(e) => setMinutes(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              />
            </label>
          </div>
        ) : (
          <div className="field">
            <span id="ssm-join-label">Sessions on {fmtDowMD(targetDate) || targetDate}</span>
            {joinTargets.length === 0 ? (
              <p className="ssm-join-empty">
                No other sessions are scheduled on {fmtDowMD(targetDate) || targetDate}. Pick another date or switch to New time.
              </p>
            ) : (
              <ul className="ssm-join-list" aria-labelledby="ssm-join-label">
                {joinTargets.map((item) => {
                  const setting = effectivePlanSetting(item.plan, item.participantIds.length);
                  const selected = item.plan.id === effectiveTargetPlanId;
                  const blocked = item.evaluation.status === 'blocked';
                  const hasWarn = item.evaluation.status === 'needs-confirmation';
                  return (
                    <li key={item.plan.id}>
                      <button
                        type="button"
                        className={`ssm-join-option${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        disabled={blocked}
                        data-join-plan-id={item.plan.id}
                        onClick={() => setTargetPlanId(item.plan.id)}
                      >
                        <span className="ssm-join-row">
                          <span className="ssm-join-time">
                            {fmtRange(item.start, item.minutes)}
                            {setting ? ` · ${setting}` : ''}
                          </span>
                          <span
                            className={`ssm-pill ${
                              blocked ? 'ssm-pill-blocked' : hasWarn ? 'ssm-pill-warn' : 'ssm-pill-ready'
                            }`}
                          >
                            {blocked ? 'Read-only' : hasWarn ? 'Has conflicts' : 'Available'}
                          </span>
                        </span>
                        <span className="ssm-join-people">{item.participantNames.join(', ')}</span>
                        {blocked && item.evaluation.blockers[0] && (
                          <span className="ssm-join-reason">{item.evaluation.blockers[0].message}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <section className="ssm-preview" aria-label="Day-only move preview">
          <div className="ssm-preview-head">
            <h3 className="ssm-preview-title">Day-only preview</h3>
            <span
              className={`ssm-pill ${
                evaluation.status === 'blocked'
                  ? 'ssm-pill-blocked'
                  : evaluation.status === 'needs-confirmation'
                    ? 'ssm-pill-warn'
                    : 'ssm-pill-ready'
              }`}
            >
              {evaluation.status === 'blocked'
                ? 'Blocked'
                : evaluation.status === 'needs-confirmation'
                  ? 'Needs confirmation'
                  : 'Ready'}
            </span>
          </div>
          <p className="ssm-preview-route">
            <span>
              {sourceDateText}
              {sourceTimeText ? ` · ${sourceTimeText}` : ''}
            </span>
            <ArrowRight size={14} strokeWidth={2.3} className="ssm-preview-arrow" aria-hidden="true" />
            <span>{targetSummary}</span>
          </p>
          <p className="ssm-preview-detail">
            {mode === 'existing-occurrence' && selectedJoinTarget
              ? `Adds ${studentShort} to ${selectedJoinTarget.participantNames.join(', ')} on ${fmtDowMD(targetDate) || targetDate} only.`
              : `Creates a one-off session for ${studentShort} on ${fmtDowMD(targetDate) || targetDate}.`}
            {' '}
            {isRepeatingSource
              ? `Other dates in the repeating series are untouched.`
              : sourceParticipantCount <= 1
                ? `The original one-off slot will be replaced.`
                : `Other students remain in the original slot.`}
          </p>
        </section>

        {evaluation.status === 'blocked' && (
          <div className="ssm-blocked" role="alert" data-move-alert="blocked">
            <p className="ssm-blocked-title">
              <AlertCircle size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Cannot move student</span>
            </p>
            <ul>
              {evaluation.blockers.map((b, idx) => (
                <li key={`${b.code}-${idx}`}>{b.message}</li>
              ))}
            </ul>
          </div>
        )}

        {evaluation.status === 'needs-confirmation' && (
          <div className="ssm-override" role="status" data-move-alert="override">
            <p className="ssm-override-title">
              <AlertTriangle size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Schedule conflicts — confirm override to continue</span>
            </p>
            <ul>
              {evaluation.overrides.map((ov, idx) => (
                <li key={`${ov.kind}-${idx}`}>{ov.message}</li>
              ))}
            </ul>
            <label className="ssm-override-check">
              <input
                type="checkbox"
                checked={overrideConfirmed}
                onChange={(e) => setOverrideConfirmed(e.target.checked)}
              />
              <span>Move {studentShort} despite {evaluation.overrides.length === 1 ? 'this conflict' : 'these conflicts'}</span>
            </label>
          </div>
        )}
      </div>
    </FormDrawer>
  );
}

/* ---------- Composable pointer drag controller & DOM grid resolver ---------- */

export interface WeekGridDropResolverOptions {
  rangeStartMin: number;
  rangeEndMin: number;
  hourHeightPx?: number;
  slotMinutes?: number;
  /**
   * Optional lookup turning a hovered `[data-event-id]` into a planned occurrence target.
   * Return null if the hovered event is not a planned session occurrence.
   */
  resolveEventTarget?: (
    eventId: string,
    dayIso: string,
  ) => {
    targetPlanId: string;
    targetDate: ISODate;
    startMin: number;
    durationMin: number;
    label?: string;
  } | null;
  getSourceDurationMin?: (source: StudentMoveSource) => number;
  /** Optional duration lookup for whole-occurrence drags; falls back to `context.durationMin` and `getSourceDurationMin`. */
  getOccurrenceDurationMin?: (source: OccurrenceMoveSource) => number;
}

/**
 * Default DOM coordinate/destination resolver compatible with `SessionWeekGrid`'s
 * `[data-day-col]` and `[data-event-id]` attributes. Snaps empty slots on the 15-min grid,
 * ignores ONLY the actual dragging card when resolving same-source hits during whole-occurrence drags,
 * and preserves card-top `grabOffsetY` when provided.
 */
export function createWeekGridDropResolver(options: WeekGridDropResolverOptions): UnifiedGridDropDestinationResolver {
  const {
    rangeStartMin,
    rangeEndMin,
    hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
    slotMinutes = DRAG_SNAP_MINUTES,
    resolveEventTarget,
    getSourceDurationMin,
    getOccurrenceDurationMin,
  } = options;

  return (point, source, context) => {
    if (typeof document === 'undefined') return null;
    const mode = context?.mode ?? 'student';
    const sourceEventId = context?.sourceEventId ?? null;
    const hitEls = document.elementsFromPoint(point.clientX, point.clientY);

    let dayCol: HTMLElement | null = null;
    const eventEls: HTMLElement[] = [];
    const seenEvents = new Set<HTMLElement>();

    for (const el of hitEls) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest('.ssm-drag-preview, .swg-detail, .swg-hover-card')) continue;
      const ev = el.closest<HTMLElement>('[data-event-id]');
      if (ev && !seenEvents.has(ev)) {
        seenEvents.add(ev);
        eventEls.push(ev);
      }
      if (!dayCol) {
        const col = el.closest<HTMLElement>('[data-day-col]');
        if (col) dayCol = col;
      }
    }

    const dayIso = dayCol?.dataset.dayCol ?? '';
    let occupiedEventId: string | undefined;
    if (dayIso && eventEls.length > 0) {
      for (const ev of eventEls) {
        const eventId = ev.dataset.eventId ?? '';
        // Ignore ONLY the actual dragging card when resolving same-source hits so nudging or
        // dropping over its original footprint snaps to the underlying day column (or hits a
        // distinct overlapping sibling card underneath).
        if (mode === 'occurrence' && sourceEventId && eventId === sourceEventId) {
          continue;
        }
        const target = resolveEventTarget?.(eventId, dayIso);
        if (!target) {
          if (mode === 'occurrence' && ev.hasAttribute('data-start-min')) {
            occupiedEventId = eventId;
            break;
          }
          continue;
        }
        if (
          mode === 'occurrence' &&
          !sourceEventId &&
          target.targetPlanId === source.sourcePlanId &&
          target.targetDate === source.sourceDate
        ) {
          continue;
        }
        return {
          destination: {
            kind: 'existing-occurrence',
            targetPlanId: target.targetPlanId,
            targetDate: target.targetDate,
          },
          label:
            target.label ??
            (mode === 'occurrence'
              ? `${fmtDowMD(target.targetDate)} · ${fmtRange(target.startMin, target.durationMin)} (occupied)`
              : `Join ${fmtDowMD(target.targetDate)} · ${fmtRange(target.startMin, target.durationMin)}`),
          highlight: {
            date: target.targetDate,
            startMin: target.startMin,
            durationMin: target.durationMin,
            targetEventId: eventId,
            targetPlanId: target.targetPlanId,
          },
        };
      }
    }

    if (!dayCol || !dayIso) return null;
    const bodyEl = dayCol.closest<HTMLElement>('.swg-body');
    const liveStart = Number(bodyEl?.dataset.rangeStartMin);
    const liveEnd = Number(bodyEl?.dataset.rangeEndMin);
    const liveHourPx = Number(bodyEl?.dataset.hourHeightPx);
    const effStart = Number.isFinite(liveStart) && bodyEl?.dataset.rangeStartMin ? liveStart : rangeStartMin;
    const effEnd = Number.isFinite(liveEnd) && bodyEl?.dataset.rangeEndMin ? liveEnd : rangeEndMin;
    const effHourPx = Number.isFinite(liveHourPx) && liveHourPx > 0 ? liveHourPx : hourHeightPx;

    const rect = dayCol.getBoundingClientRect();
    const hasGrabOffset = typeof point.grabOffsetY === 'number' && Number.isFinite(point.grabOffsetY);
    const offsetY = point.clientY - (hasGrabOffset ? point.grabOffsetY! : 0) - rect.top;
    // A Week Lens makes the column non-linear: map through the grid's own inverse transform.
    const liveScale = readWeekTimeScale(bodyEl?.dataset);
    const snappedStart = liveScale?.lensStartMin != null
      ? snapOffsetPxToSlot(liveScale, offsetY, slotMinutes, hasGrabOffset ? 'round' : 'floor')
      : hasGrabOffset
        ? snapCardOffsetToSlot(offsetY, effStart, effEnd, effHourPx, slotMinutes)
        : snapOffsetToSlot(offsetY, effStart, effEnd, effHourPx, slotMinutes);

    const durationMin =
      context?.durationMin ??
      (mode === 'occurrence'
        ? getOccurrenceDurationMin?.({
            sourcePlanId: source.sourcePlanId,
            sourceDate: source.sourceDate,
          })
        : undefined) ??
      getSourceDurationMin?.(source) ??
      30;

    return {
      destination: {
        kind: 'new-one-off',
        date: dayIso,
        start: snappedStart,
        minutes: durationMin,
      },
      label: `${fmtDowMD(dayIso) || dayIso} · ${fmtRange(snappedStart, durationMin)}`,
      occupied: Boolean(occupiedEventId),
      highlight: {
        date: dayIso,
        startMin: snappedStart,
        durationMin,
        targetEventId: occupiedEventId,
      },
    };
  };
}

export interface UseSessionStudentDragOptions {
  data: AppData;
  resolveDestination: UnifiedGridDropDestinationResolver;
  asOf?: ISODate;
  readinessGuard?: StudentMoveReadinessGuard;
  /** Optional extra readiness guard composed into whole-occurrence exact-date moves. */
  occurrenceReadinessGuard?: OccurrenceMoveReadinessGuard;
  thresholdPx?: number;
  setData?: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean;
  onCommitMove?: (
    request: StudentMoveRequest,
    opts: { allowOverrides: boolean },
  ) => StudentMoveCommitResult;
  onMoveCommitted?: (result: StudentMoveCommitResult, request: StudentMoveRequest) => void;
  onRequestConfirmation?: (pending: PendingMoveConfirmation) => void;
  onMoveBlocked?: (evaluation: StudentMovePlanResult, request: StudentMoveRequest) => void;
  /** Custom commit handler for whole-occurrence moves when the parent owns AppData transactions outside `useStore()`. */
  onCommitOccurrenceMove?: (
    request: OccurrenceMoveRequest,
    opts: { allowOverrides: boolean },
  ) => OccurrenceMoveCommitResult;
  /** Called once a clean whole-occurrence drop commits atomically. */
  onOccurrenceMoveCommitted?: (result: OccurrenceMoveCommitResult, request: OccurrenceMoveRequest) => void;
  /**
   * Called when a whole-occurrence blank-slot drop hits allowed overlap/availability conflicts
   * requiring explicit confirmation (mounts standalone occurrence move dialog).
   */
  onRequestOccurrenceConfirmation?: (pending: PendingOccurrenceMoveConfirmation) => void;
  /** Called when a whole-occurrence drop is blocked (occupied merge, clinical lock, closure, dismissal, or no-op). */
  onOccurrenceMoveBlocked?: (evaluation: OccurrenceMovePlanResult, request: OccurrenceMoveRequest) => void;
  onDragCancel?: () => void;
}

export interface DragHandleBindProps {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  'data-drag-student-id': string;
  'data-drag-plan-id': string;
  'data-drag-date': string;
}

export interface OccurrenceDragHandleMeta {
  /** Concise display label shown in the floating drag preview (defaults to participant roster summary). */
  label?: string;
  /** Source `[data-event-id]` on the week grid so same-source hit resolution ignores only this card. */
  eventId?: string;
  /** Explicit duration in minutes; defaults to the source plan's duration. */
  durationMin?: number;
  /** Optional custom tooltip title for the drag trigger. */
  title?: string;
}

export type OccurrenceDragHandleBindProps = {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  title?: string;
  'data-drag-mode': 'occurrence';
  'data-drag-session-id'?: string;
  'data-drag-plan-id': string;
  'data-drag-date': string;
  'data-drag-blocked'?: 'true' | 'false';
  [dataAttr: `data-${string}`]: string | undefined;
};

export interface UseSessionStudentDragResult {
  dragState: ActiveStudentDragState | null;
  /** Active drag mode ('student' | 'occurrence'), or null when idle. */
  dragMode: 'student' | 'occurrence' | null;
  isDragging: boolean;
  /**
   * Referentially stable availability source for `useDragAvailabilityMap` / `SessionDragAvailabilityLayer`.
   * Only changes when drag starts/ends or underlying source/data changes — never on pointer motion.
   */
  activeDragSource: DragAvailabilitySource | null;
  /** Currently hovered blank grid slot `{ date, startMin }` (null when idle or over an occupied card). */
  hoveredSlot: { date: ISODate; startMin: number } | null;
  /** Event id currently hovered as a drag drop target card, or null. */
  dropTargetEventId: string | null;
  /** Semantic tone for the hovered drag drop target card ('join' | 'warn' | 'blocked' | null). */
  dropTargetTone: 'join' | 'warn' | 'blocked' | null;
  cancelDrag: () => void;
  /** Returns pointer props to attach to any single-student drag handle or draggable participant chip. */
  getDragHandleProps: (
    source: StudentMoveSource,
    meta?: { studentName?: string; eventId?: string },
  ) => DragHandleBindProps;
  /**
   * Returns pointer props to attach to a whole-occurrence drag grip (structurally assignable to
   * `SessionWeekGrid`'s `getSessionDragTriggerProps`).
   */
  getOccurrenceDragHandleProps: (
    source: OccurrenceMoveSource,
    meta?: OccurrenceDragHandleMeta,
  ) => OccurrenceDragHandleBindProps;
  /** True right after a drag ends; host click handlers can also check this if needed. */
  wasRecentlyDragged: () => boolean;
}

interface ActivePointerSession {
  mode: 'student' | 'occurrence';
  pointerId: number;
  startX: number;
  startY: number;
  pointerType: string;
  source: StudentMoveSource;
  occurrenceSource?: OccurrenceMoveSource;
  studentName: string;
  durationMin: number;
  participantCount?: number;
  sourceEventId?: string;
  grabOffsetY?: number;
  sourceReadiness: SourceParticipantReadiness;
  occurrenceReadiness?: SourceOccurrenceReadiness;
  triggerEl: HTMLElement | null;
  started: boolean;
  captured: boolean;
  lastResolved: ResolvedGridDropTarget | null;
  lastEvaluation: StudentMovePlanResult | OccurrenceMovePlanResult | null;
}

function resolveOccurrenceCardContext(
  triggerEl: HTMLElement,
  clientY: number,
  explicitEventId?: string,
): { sourceEventId?: string; grabOffsetY?: number } {
  const directCard = triggerEl.closest<HTMLElement>('[data-event-id]');
  if (directCard) {
    const rect = directCard.getBoundingClientRect();
    return {
      sourceEventId: explicitEventId ?? directCard.dataset.eventId,
      grabOffsetY: clientY - rect.top,
    };
  }
  const hoverCard = triggerEl.closest<HTMLElement>('[data-hover-event-id]');
  const hoverEventId = explicitEventId ?? hoverCard?.dataset.hoverEventId;
  if (hoverCard && hoverEventId) {
    let matchedCard: HTMLElement | null = null;
    const candidates = document.querySelectorAll<HTMLElement>('[data-event-id]');
    for (const el of candidates) {
      if (el.dataset.eventId === hoverEventId) {
        matchedCard = el;
        break;
      }
    }
    // Always measure from the real card, never the bubble: the bubble may have grown up past it or
    // far below it, and either way the session should move by the distance the pointer moves.
    return {
      sourceEventId: hoverEventId,
      grabOffsetY: clientY - (matchedCard ?? hoverCard).getBoundingClientRect().top,
    };
  }
  return { sourceEventId: explicitEventId };
}

/**
 * Composable pointer drag controller for moving either a single student OR a whole planned occurrence
 * across a week grid.
 * - Distinguishes click vs drag via movement threshold (default 6px) so regular activation still opens details.
 * - Participant pointer press always wins over whole-occurrence drag triggers.
 * - Uses Pointer Events + pointer capture for both mouse and touch.
 * - Suppresses trailing click after drag so no click-through to log/plan occurs.
 * - Cleanly cancels on Escape or pointercancel.
 * - Evaluates every hover/drop through `evaluateStudentMoveWithReadiness` (student) or
 *   `evaluateOccurrenceMove` (whole occurrence) and commits atomically with Undo.
 * - Never silently joins an occupied target, never merges whole sessions into occupied cards,
 *   and never silently overrides conflicts.
 */
export function useSessionStudentDrag(options: UseSessionStudentDragOptions): UseSessionStudentDragResult {
  const {
    data,
    resolveDestination,
    asOf,
    readinessGuard,
    occurrenceReadinessGuard,
    thresholdPx = DRAG_THRESHOLD_PX,
    setData,
    onCommitMove,
    onMoveCommitted,
    onRequestConfirmation,
    onMoveBlocked,
    onCommitOccurrenceMove,
    onOccurrenceMoveCommitted,
    onRequestOccurrenceConfirmation,
    onOccurrenceMoveBlocked,
    onDragCancel,
  } = options;

  const [dragState, setDragState] = useState<ActiveStudentDragState | null>(null);

  // Keep latest callbacks/data in refs so active window listeners never go stale.
  const latestRef = useRef({
    data,
    resolveDestination,
    asOf,
    readinessGuard,
    occurrenceReadinessGuard,
    thresholdPx,
    setData,
    onCommitMove,
    onMoveCommitted,
    onRequestConfirmation,
    onMoveBlocked,
    onCommitOccurrenceMove,
    onOccurrenceMoveCommitted,
    onRequestOccurrenceConfirmation,
    onOccurrenceMoveBlocked,
    onDragCancel,
  });
  latestRef.current = {
    data,
    resolveDestination,
    asOf,
    readinessGuard,
    occurrenceReadinessGuard,
    thresholdPx,
    setData,
    onCommitMove,
    onMoveCommitted,
    onRequestConfirmation,
    onMoveBlocked,
    onCommitOccurrenceMove,
    onOccurrenceMoveCommitted,
    onRequestOccurrenceConfirmation,
    onOccurrenceMoveBlocked,
    onDragCancel,
  };

  const suppressClickUntilRef = useRef<number>(0);
  const cleanupRef = useRef<(() => void) | null>(null);
  const activeSessionRef = useRef<ActivePointerSession | null>(null);

  const installClickSuppressor = useCallback(() => {
    suppressClickUntilRef.current = performance.now() + 250;
    const stopClick = (ev: MouseEvent) => {
      window.removeEventListener('click', stopClick, true);
      if (ev.isTrusted && ev.detail === 0) return;
      if (ev.target instanceof Element && ev.target.closest('.undo-toast, dialog')) {
        suppressClickUntilRef.current = 0;
        return;
      }
      if (performance.now() <= suppressClickUntilRef.current) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
      }
      suppressClickUntilRef.current = 0;
    };
    window.addEventListener('click', stopClick, true);
    window.setTimeout(() => window.removeEventListener('click', stopClick, true), 260);
  }, []);

  const teardownSession = useCallback(
    (wasDrag: boolean) => {
      const sess = activeSessionRef.current;
      if (sess && sess.captured && sess.triggerEl?.isConnected) {
        try {
          if (sess.triggerEl.hasPointerCapture?.(sess.pointerId)) {
            sess.triggerEl.releasePointerCapture(sess.pointerId);
          }
        } catch {
          // Ignore synthetic pointer capture release errors.
        }
      }
      cleanupRef.current?.();
      cleanupRef.current = null;
      activeSessionRef.current = null;
      setDragState(null);
      if (wasDrag) installClickSuppressor();
    },
    [installClickSuppressor],
  );

  const cancelDrag = useCallback(() => {
    const sess = activeSessionRef.current;
    if (!sess) return;
    const wasStarted = sess.started;
    teardownSession(wasStarted);
    if (wasStarted) latestRef.current.onDragCancel?.();
  }, [teardownSession]);

  useEffect(() => () => teardownSession(false), [teardownSession]);

  const beginPointerDrag = useCallback(
    (sess: ActivePointerSession) => {
      if (activeSessionRef.current) teardownSession(false);
      activeSessionRef.current = sess;

      const makePoint = (ev: PointerEvent): DragPointerPoint => ({
        clientX: ev.clientX,
        clientY: ev.clientY,
        pointerType: ev.pointerType || sess.pointerType,
        ...(typeof sess.grabOffsetY === 'number' ? { grabOffsetY: sess.grabOffsetY } : {}),
      });

      const resolveContext: DragDropResolveContext = {
        mode: sess.mode,
        sourceEventId: sess.sourceEventId ?? null,
        durationMin: sess.durationMin,
      };

      const evaluateAt = (point: DragPointerPoint) => {
        const live = latestRef.current;
        const resolved = live.resolveDestination(point, sess.source, resolveContext);
        let evaluation: StudentMovePlanResult | OccurrenceMovePlanResult | null = null;

        if (sess.mode === 'occurrence' && sess.occurrenceSource) {
          if (resolved) {
            if (resolved.occupied || resolved.destination.kind === 'existing-occurrence') {
              evaluation = buildOccupiedOccurrenceBlockResult(sess.occurrenceReadiness);
            } else {
              evaluation = evaluateOccurrenceMove(
                live.data,
                {
                  sourcePlanId: sess.occurrenceSource.sourcePlanId,
                  sourceDate: sess.occurrenceSource.sourceDate,
                  destination: {
                    date: resolved.destination.date,
                    start: resolved.destination.start,
                    minutes: resolved.destination.minutes ?? sess.durationMin,
                  },
                },
                {
                  asOf: live.asOf,
                  readinessGuard: live.occurrenceReadinessGuard,
                },
              );
            }
          } else if (sess.occurrenceReadiness && !sess.occurrenceReadiness.canMove) {
            evaluation = {
              status: 'blocked',
              canApply: false,
              requiresConfirmation: false,
              blockers: sess.occurrenceReadiness.blockers,
              overrides: [],
            };
          }
        } else if (resolved) {
          evaluation = evaluateStudentMoveWithReadiness(
            live.data,
            {
              ...sess.source,
              destination: resolved.destination,
            },
            {
              asOf: live.asOf,
              readinessGuard: live.readinessGuard,
            },
          );
        } else if (!sess.sourceReadiness.canMove) {
          evaluation = {
            status: 'blocked',
            canApply: false,
            requiresConfirmation: false,
            blockers: sess.sourceReadiness.blockers.map((b) => ({
              ...b,
              fromReadinessGuard: true,
            })),
            overrides: [],
          };
        }

        sess.lastResolved = resolved;
        sess.lastEvaluation = evaluation;
        setDragState({
          mode: sess.mode,
          source: sess.source,
          occurrenceSource: sess.occurrenceSource,
          studentName: sess.studentName,
          durationMin: sess.durationMin,
          participantCount: sess.participantCount,
          sourceEventId: sess.sourceEventId,
          pointer: point,
          resolvedTarget: resolved,
          evaluation,
          sourceReadiness: sess.sourceReadiness,
          occurrenceReadiness: sess.occurrenceReadiness,
        });
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (ev.pointerId !== sess.pointerId) return;
        const point = makePoint(ev);

        if (!sess.started) {
          if (!hasExceededDragThreshold(sess.startX, sess.startY, ev.clientX, ev.clientY, latestRef.current.thresholdPx)) {
            return;
          }
          sess.started = true;
          try {
            if (sess.triggerEl?.isConnected && sess.triggerEl.setPointerCapture) {
              sess.triggerEl.setPointerCapture(sess.pointerId);
              sess.captured = true;
            }
          } catch {
            // Synthetic PointerEvents without active browser pointer id do not support setPointerCapture.
          }
        }

        ev.preventDefault();
        evaluateAt(point);
      };

      const onPointerUp = (ev: PointerEvent) => {
        if (ev.pointerId !== sess.pointerId) return;
        if (!sess.started) {
          // Click/tap below threshold: release cleanly without suppressing click.
          teardownSession(false);
          return;
        }

        ev.preventDefault();
        const point = makePoint(ev);
        const live = latestRef.current;
        const resolved = live.resolveDestination(point, sess.source, resolveContext) ??
          (sess.mode === 'student' ? sess.lastResolved : null);
        const triggerForFocus = sess.triggerEl;
        teardownSession(true);

        if (!resolved) {
          live.onDragCancel?.();
          return;
        }

        if (sess.mode === 'occurrence' && sess.occurrenceSource) {
          const occSource = sess.occurrenceSource;
          const freshReadiness = checkSourceOccurrenceReadiness(live.data, occSource);

          if (resolved.destination.kind === 'existing-occurrence') {
            const occDest: OccurrenceMoveDestination = {
              date: resolved.destination.targetDate,
              start: resolved.highlight?.startMin ?? 0,
              minutes: sess.durationMin,
            };
            const request: OccurrenceMoveRequest = {
              sourcePlanId: occSource.sourcePlanId,
              sourceDate: occSource.sourceDate,
              destination: occDest,
            };
            const blockedEval = buildOccupiedOccurrenceBlockResult(freshReadiness);
            live.onOccurrenceMoveBlocked?.(blockedEval, request);
            return;
          }

          const occDest: OccurrenceMoveDestination = {
            date: resolved.destination.date,
            start: resolved.destination.start,
            minutes: resolved.destination.minutes ?? sess.durationMin,
          };
          const request: OccurrenceMoveRequest = {
            sourcePlanId: occSource.sourcePlanId,
            sourceDate: occSource.sourceDate,
            destination: occDest,
          };
          if (resolved.occupied) {
            live.onOccurrenceMoveBlocked?.(buildOccupiedOccurrenceBlockResult(freshReadiness), request);
            return;
          }
          const evaluation = evaluateOccurrenceMove(live.data, request, {
            asOf: live.asOf,
            readinessGuard: live.occurrenceReadinessGuard,
          });
          const decision = decideOccurrencePointerDropOutcome(resolved.destination, evaluation, freshReadiness);

          if (decision.action === 'block') {
            live.onOccurrenceMoveBlocked?.(decision.evaluation, request);
            return;
          }

          if (decision.action === 'confirm') {
            live.onRequestOccurrenceConfirmation?.({
              source: occSource,
              initialDestination: occDest,
              reason: decision.reason,
              evaluation: decision.evaluation,
              returnFocusTo: triggerForFocus,
            });
            return;
          }

          // Clean blank-slot ready drop: commit atomically with fresh inside-transaction re-check.
          let result: OccurrenceMoveCommitResult;
          if (live.onCommitOccurrenceMove) {
            result = live.onCommitOccurrenceMove(request, { allowOverrides: false });
          } else if (live.setData) {
            result = commitOccurrenceMoveWithStore(live.setData, live.data, request, {
              asOf: live.asOf,
              allowOverrides: false,
              readinessGuard: live.occurrenceReadinessGuard,
            });
          } else {
            result = applyOccurrenceMove(live.data, request, {
              asOf: live.asOf,
              allowOverrides: false,
              readinessGuard: live.occurrenceReadinessGuard,
            });
          }

          if (result.applied) {
            live.onOccurrenceMoveCommitted?.(result, request);
          } else if (result.requiresConfirmation) {
            live.onRequestOccurrenceConfirmation?.({
              source: occSource,
              initialDestination: occDest,
              reason: 'override',
              evaluation: result,
              returnFocusTo: triggerForFocus,
            });
          } else {
            live.onOccurrenceMoveBlocked?.(result, request);
          }
          return;
        }

        // Single-student drop flow (preserved verbatim).
        const request: StudentMoveRequest = {
          ...sess.source,
          destination: resolved.destination,
        };
        const evaluation = evaluateStudentMoveWithReadiness(live.data, request, {
          asOf: live.asOf,
          readinessGuard: live.readinessGuard,
        });
        const decision = decidePointerDropOutcome(resolved.destination, evaluation);

        if (decision.action === 'block') {
          live.onMoveBlocked?.(decision.evaluation, request);
          return;
        }

        if (decision.action === 'confirm') {
          live.onRequestConfirmation?.({
            source: sess.source,
            initialDestination: resolved.destination,
            reason: decision.reason,
            evaluation: decision.evaluation,
            returnFocusTo: triggerForFocus,
          });
          return;
        }

        // Clean empty-slot ready drop: commit immediately with fresh inside-transaction re-check.
        let result: StudentMoveCommitResult;
        if (live.onCommitMove) {
          result = live.onCommitMove(request, { allowOverrides: false });
        } else if (live.setData) {
          result = commitStudentMoveWithStore(live.setData, live.data, request, {
            asOf: live.asOf,
            allowOverrides: false,
            readinessGuard: live.readinessGuard,
          });
        } else {
          result = applyStudentMoveWithReadiness(live.data, request, {
            asOf: live.asOf,
            allowOverrides: false,
            readinessGuard: live.readinessGuard,
          });
        }

        if (result.applied) {
          live.onMoveCommitted?.(result, request);
        } else if (result.requiresConfirmation) {
          live.onRequestConfirmation?.({
            source: sess.source,
            initialDestination: resolved.destination,
            reason: 'override',
            evaluation: result,
            returnFocusTo: triggerForFocus,
          });
        } else {
          live.onMoveBlocked?.(result, request);
        }
      };

      const onPointerCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== sess.pointerId) return;
        const wasStarted = sess.started;
        teardownSession(wasStarted);
        if (wasStarted) latestRef.current.onDragCancel?.();
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        const wasStarted = sess.started;
        if (wasStarted) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        teardownSession(wasStarted);
        if (wasStarted) latestRef.current.onDragCancel?.();
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerCancel, true);
      window.addEventListener('keydown', onKeyDown, true);

      cleanupRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerCancel, true);
        window.removeEventListener('keydown', onKeyDown, true);
      };
    },
    [teardownSession],
  );

  const getDragHandleProps = useCallback(
    (source: StudentMoveSource, meta?: { studentName?: string; eventId?: string }): DragHandleBindProps => ({
      'data-drag-student-id': source.studentId,
      'data-drag-plan-id': source.sourcePlanId,
      'data-drag-date': source.sourceDate,
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        // Ignore right/middle click on mouse.
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // Participant pointer press always wins over any ancestor whole-occurrence drag trigger.
        e.stopPropagation();

        const cur = latestRef.current;
        const student = cur.data.students.find((s) => s.id === source.studentId);
        const studentName = meta?.studentName ?? (student ? listShortName(cur.data, student) : 'Student');
        const sourcePlan = cur.data.plannedSessions.find((p) => p.id === source.sourcePlanId);
        const sourceReadiness = checkSourceParticipantReadiness(cur.data, source);
        const triggerEl = e.currentTarget;

        beginPointerDrag({
          mode: 'student',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          pointerType: e.pointerType || 'mouse',
          source,
          studentName,
          durationMin: sourcePlan?.minutes ?? 30,
          sourceEventId: meta?.eventId,
          sourceReadiness,
          triggerEl,
          started: false,
          captured: false,
          lastResolved: null,
          lastEvaluation: null,
        });
      },
    }),
    [beginPointerDrag],
  );

  const getOccurrenceDragHandleProps = useCallback(
    (source: OccurrenceMoveSource, meta?: OccurrenceDragHandleMeta): OccurrenceDragHandleBindProps => {
      const readiness = checkSourceOccurrenceReadiness(latestRef.current.data, source);
      const blockedMsg = readiness.blockers[0]?.message;
      return {
        'data-drag-mode': 'occurrence',
        'data-drag-session-id': meta?.eventId,
        'data-drag-plan-id': source.sourcePlanId,
        'data-drag-date': source.sourceDate,
        'data-drag-blocked': readiness.canMove ? 'false' : 'true',
        title:
          meta?.title ??
          (blockedMsg ?? 'Drag to move this session on this date'),
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
          // Ignore right/middle click on mouse.
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          // Belt-and-suspenders: participant drag press always wins over whole-occurrence drag.
          if (e.target instanceof Element && e.target.closest('[data-drag-student-id]')) return;

          const cur = latestRef.current;
          const sourcePlan = cur.data.plannedSessions.find((p) => p.id === source.sourcePlanId);
          const summary = formatOccurrenceParticipantsSummary(cur.data, source, cur.asOf);
          const occurrenceReadiness = checkSourceOccurrenceReadiness(cur.data, source);
          const triggerEl = e.currentTarget;
          const cardCtx = resolveOccurrenceCardContext(triggerEl, e.clientY, meta?.eventId);

          beginPointerDrag({
            mode: 'occurrence',
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            pointerType: e.pointerType || 'mouse',
            source: {
              studentId: '',
              sourcePlanId: source.sourcePlanId,
              sourceDate: source.sourceDate,
            },
            occurrenceSource: source,
            studentName: meta?.label ?? summary.label,
            durationMin: meta?.durationMin ?? sourcePlan?.minutes ?? 30,
            participantCount: summary.participantIds.length,
            sourceEventId: cardCtx.sourceEventId,
            grabOffsetY: cardCtx.grabOffsetY,
            sourceReadiness: { canMove: occurrenceReadiness.canMove, blockers: [] },
            occurrenceReadiness,
            triggerEl,
            started: false,
            captured: false,
            lastResolved: null,
            lastEvaluation: null,
          });
        },
      };
    },
    [beginPointerDrag],
  );

  const wasRecentlyDragged = useCallback(() => performance.now() <= suppressClickUntilRef.current, []);

  // Build a referentially stable DragAvailabilitySource for `useDragAvailabilityMap` that only
  // changes on drag start/end or underlying source/data changes — NEVER on pointer motion.
  const activeMode = dragState?.mode ?? null;
  const activePlanId = dragState?.occurrenceSource?.sourcePlanId ?? dragState?.source.sourcePlanId ?? '';
  const activeDate = dragState?.occurrenceSource?.sourceDate ?? dragState?.source.sourceDate ?? '';
  const activeStudentId = activeMode === 'student' ? (dragState?.source.studentId ?? '') : '';
  const activeDurationMin = dragState?.durationMin;

  const activeDragSource = useMemo<DragAvailabilitySource | null>(() => {
    if (!activeMode || !activePlanId || !activeDate) return null;
    if (activeMode === 'student') {
      if (!activeStudentId) return null;
      return {
        mode: 'student',
        studentId: activeStudentId,
        sourcePlanId: activePlanId,
        sourceDate: activeDate,
        durationMin: activeDurationMin,
      };
    }
    const occSource: OccurrenceMoveSource = {
      sourcePlanId: activePlanId,
      sourceDate: activeDate,
    };
    return {
      mode: 'occurrence',
      sourcePlanId: activePlanId,
      sourceDate: activeDate,
      durationMin: activeDurationMin,
      evaluateCandidate: createOccurrenceMoveCandidateEvaluator(data, occSource, {
        asOf,
        readinessGuard: occurrenceReadinessGuard,
      }),
    };
  }, [activeMode, activePlanId, activeDate, activeStudentId, activeDurationMin, data, asOf, occurrenceReadinessGuard]);

  const hl = dragState?.resolvedTarget?.highlight;
  const dropTargetEventId = hl?.targetEventId ?? null;
  const dropTargetTone: 'join' | 'warn' | 'blocked' | null = !dropTargetEventId
    ? null
    : dragState?.evaluation?.status === 'blocked'
      ? 'blocked'
      : dragState?.evaluation?.status === 'needs-confirmation'
        ? 'warn'
        : 'join';

  const hoveredDate = hl && !hl.targetEventId ? hl.date : null;
  const hoveredStartMin = hl && !hl.targetEventId ? hl.startMin : null;
  const hoveredSlot = useMemo<{ date: ISODate; startMin: number } | null>(
    () => (hoveredDate !== null && hoveredStartMin !== null ? { date: hoveredDate, startMin: hoveredStartMin } : null),
    [hoveredDate, hoveredStartMin],
  );

  return {
    dragState,
    dragMode: activeMode,
    isDragging: dragState !== null,
    activeDragSource,
    hoveredSlot,
    dropTargetEventId,
    dropTargetTone,
    cancelDrag,
    getDragHandleProps,
    getOccurrenceDragHandleProps,
    wasRecentlyDragged,
  };
}

export interface SessionStudentDragHandleProps {
  source: StudentMoveSource;
  studentName: string;
  bindProps: DragHandleBindProps;
  isDragging?: boolean;
  isBlocked?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Composable pointer drag handle for a single participant.
 * Uses `touch-action: none` ONLY on the actual grip so touch drags never conflict with vertical scroll.
 */
export function SessionStudentDragHandle({
  studentName,
  bindProps,
  isDragging = false,
  isBlocked = false,
  className,
  children,
}: SessionStudentDragHandleProps) {
  return (
    <span
      {...bindProps}
      role="presentation"
      className={`ssm-drag-handle${isDragging ? ' is-dragging' : ''}${isBlocked ? ' is-blocked' : ''}${className ? ` ${className}` : ''}`}
      title={isBlocked ? `${studentName} cannot be moved` : `Drag ${studentName} to another slot`}
    >
      <GripVertical size={14} strokeWidth={2.2} aria-hidden="true" />
      {children}
    </span>
  );
}

export interface SessionOccurrenceDragHandleProps {
  source: OccurrenceMoveSource;
  label: string;
  bindProps: OccurrenceDragHandleBindProps;
  isDragging?: boolean;
  isBlocked?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Composable non-button pointer drag grip for moving a whole planned occurrence on its exact date.
 * Uses `touch-action: none` ONLY on the actual grip and never nests buttons.
 */
export function SessionOccurrenceDragHandle({
  label,
  bindProps,
  isDragging = false,
  isBlocked = false,
  className,
  children,
}: SessionOccurrenceDragHandleProps) {
  return (
    <span
      {...bindProps}
      role="presentation"
      className={`ssm-drag-handle ssm-occurrence-drag-handle${isDragging ? ' is-dragging' : ''}${isBlocked ? ' is-blocked' : ''}${className ? ` ${className}` : ''}`}
      title={bindProps.title ?? (isBlocked ? `${label} cannot be moved` : `Drag ${label} to another slot`)}
    >
      <GripVertical size={14} strokeWidth={2.2} aria-hidden="true" />
      {children}
    </span>
  );
}

export interface SessionStudentDragPreviewProps {
  dragState: ActiveStudentDragState | null;
  /** Optional precomputed availability map to display a compact PII-free slot note when hovering. */
  availabilityMap?: DragAvailabilityMap | null;
  /** Optional pre-resolved availability cell for the hovered slot. */
  availabilityCell?: DragAvailabilityCell | null;
}

/**
 * Floating pointer drag preview showing student or whole-session roster summary, duration-aware
 * snapped destination, and live words-plus-color move status (Drop to move / Confirm join /
 * Confirm conflicts / Blocked).
 */
export function SessionStudentDragPreview({
  dragState,
  availabilityMap,
  availabilityCell,
}: SessionStudentDragPreviewProps) {
  if (!dragState) return null;

  const { mode = 'student', studentName, durationMin, participantCount, pointer, resolvedTarget, evaluation } =
    dragState;
  const isOccurrence = mode === 'occurrence';
  const isBlocked = evaluation?.status === 'blocked';
  const isWarn = evaluation?.status === 'needs-confirmation';
  const isJoin = !isOccurrence && resolvedTarget?.destination.kind === 'existing-occurrence' && !isBlocked;
  const isReady = evaluation?.status === 'ready' && !isJoin;

  const toneClass = isBlocked
    ? 'is-blocked'
    : isWarn
      ? 'is-warn'
      : isReady
        ? 'is-ready'
        : '';

  const pillClass = isBlocked
    ? 'ssm-pill-blocked'
    : isWarn
      ? 'ssm-pill-warn'
      : isJoin
        ? 'ssm-pill-accent'
        : isReady
          ? 'ssm-pill-ready'
          : 'ssm-pill-accent';

  const statusText = isBlocked
    ? 'Blocked'
    : isWarn
      ? 'Confirm conflicts'
      : isJoin
        ? 'Confirm join'
        : isReady
          ? 'Drop to move'
          : 'Drag to slot';

  const reasonText = isBlocked
    ? evaluation?.blockers[0]?.message
    : isWarn
      ? evaluation?.overrides[0]?.message
      : undefined;

  const hl = resolvedTarget?.highlight;
  const resolvedAvailabilityCell =
    availabilityCell !== undefined
      ? availabilityCell
      : availabilityMap && hl && !hl.targetEventId
        ? getDragAvailabilityCell(availabilityMap, hl.date, hl.startMin)
        : null;

  const effectiveDuration = hl?.durationMin ?? durationMin;
  const occurrenceMetaText = isOccurrence
    ? [
        typeof participantCount === 'number' && participantCount > 0
          ? `${participantCount} ${participantCount === 1 ? 'student' : 'students'}`
          : 'Whole session',
        typeof effectiveDuration === 'number' && effectiveDuration > 0 ? `${effectiveDuration} min` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const offsetX = pointer.pointerType === 'touch' ? -110 : 14;
  const offsetY = pointer.pointerType === 'touch' ? -72 : 14;
  const style: CSSProperties = {
    transform: `translate3d(${Math.round(pointer.clientX + offsetX)}px, ${Math.round(pointer.clientY + offsetY)}px, 0)`,
  };

  return (
    <div
      className={`ssm-drag-preview ${toneClass}`}
      style={style}
      role="status"
      aria-live="polite"
      data-drag-mode={mode}
      data-drag-status={evaluation?.status ?? 'idle'}
      data-drag-duration={effectiveDuration ?? undefined}
    >
      <div className="ssm-drag-preview-top">
        <span className="ssm-drag-preview-name">{studentName}</span>
        <span className={`ssm-pill ${pillClass}`}>
          {isReady && <Check size={11} strokeWidth={2.5} aria-hidden="true" />}
          {isWarn && <AlertTriangle size={11} strokeWidth={2.3} aria-hidden="true" />}
          {isBlocked && <AlertCircle size={11} strokeWidth={2.3} aria-hidden="true" />}
          <span>{statusText}</span>
        </span>
      </div>
      <div className="ssm-drag-preview-target">
        {resolvedTarget?.label ?? 'Move over a school day slot'}
      </div>
      {occurrenceMetaText && (
        <div className="ssm-drag-preview-meta" data-drag-occurrence-meta="true">
          {occurrenceMetaText}
        </div>
      )}
      {reasonText && <div className="ssm-drag-preview-reason">{reasonText}</div>}
      {!reasonText && resolvedAvailabilityCell && resolvedAvailabilityCell.status === 'unknown' && (
        <div className="ssm-drag-preview-note" data-drag-availability-note={resolvedAvailabilityCell.status}>
          {resolvedAvailabilityCell.reasonLabel}
        </div>
      )}
    </div>
  );
}

export interface SessionStudentSlotHighlightProps {
  dragState: ActiveStudentDragState | null;
  dayIso: string;
  rangeStartMin: number;
  hourHeightPx?: number;
}

/**
 * Duration-aware snapped drop-slot highlight rendered inside a day column while dragging
 * either a single student or a whole planned occurrence.
 */
export function SessionStudentSlotHighlight({
  dragState,
  dayIso,
  rangeStartMin,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
}: SessionStudentSlotHighlightProps) {
  // Follows the enclosing grid's Week Lens so the highlight sits on the slot a drop will use.
  const scale = useOverlayTimeScale(rangeStartMin, hourHeightPx);
  const hl = dragState?.resolvedTarget?.highlight;
  if (!dragState || !hl || hl.date !== dayIso || hl.targetEventId) return null;

  const topPx = minuteToOffsetPx(scale, hl.startMin);
  const heightPx = Math.max(24, minuteToOffsetPx(scale, hl.startMin + hl.durationMin) - topPx);
  const status = dragState.evaluation?.status;
  const toneClass =
    status === 'blocked'
      ? 'is-blocked'
      : status === 'needs-confirmation'
        ? 'is-warn'
        : status === 'ready'
          ? 'is-ready'
          : '';

  return (
    <div
      className={`ssm-slot-highlight ${toneClass}`}
      style={{ top: `${topPx}px`, height: `${heightPx}px` }}
      data-drag-mode={dragState.mode ?? 'student'}
      data-slot-highlight-date={dayIso}
      data-slot-highlight-start={hl.startMin}
      data-slot-highlight-duration={hl.durationMin}
      aria-hidden="true"
    />
  );
}
