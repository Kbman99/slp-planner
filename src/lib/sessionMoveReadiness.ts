// Exact-occurrence readiness guard, join-target discovery, transaction commit helper,
// and pure pointer drag evaluation helpers for single-student exact-date moves.
// Never mutates existing SessionLogs or SessionDrafts and adds no persistence fields.

import { fmtDowMD, parseISO, todayISO } from './dates';
import { listName, listShortName } from './people';
import { SLOT_MIN, effectivePlanStudentIds, fmtClock, fmtRange, plansOn } from './schedule';
import { liveDrafts, normalizePlannedOccurrence, samePlannedOccurrence } from './sessionDraft';
import {
  applyStudentMove,
  composeReadinessGuards,
  evaluateStudentMove,
  type StudentMoveApplyResult,
  type StudentMoveDestination,
  type StudentMoveOptions,
  type StudentMovePlanResult,
  type StudentMoveReadinessBlocker,
  type StudentMoveReadinessGuard,
  type StudentMoveRequest,
} from './sessionMove';
import {
  evaluateOccurrenceMove,
  type OccurrenceMoveOptions,
  type OccurrenceMovePlanResult,
  type OccurrenceMoveSource,
  type SourceOccurrenceReadiness,
} from './sessionOccurrenceMove';
import type { DragMoveCandidateEvaluator } from './sessionDragAvailability';
import { DEFAULT_HOUR_HEIGHT_PX, minuteFromOffsetPx } from './sessionWeekGridGeometry';
import type { AppData, ISODate, PlannedSession } from './types';

export const DRAG_THRESHOLD_PX = 6;
export const DRAG_SNAP_MINUTES = SLOT_MIN;

export interface StudentMoveSource {
  studentId: string;
  sourcePlanId: string;
  sourceDate: ISODate;
}

export type SessionMoveReadinessCode =
  | 'source-participant-logged'
  | 'source-participant-draft'
  | 'target-occurrence-logged'
  | 'target-occurrence-draft';

export interface SessionMoveReadinessBlocker extends StudentMoveReadinessBlocker {
  code: SessionMoveReadinessCode;
  scope: 'source' | 'target';
  recordKind: 'log' | 'draft';
  recordId: string;
}

export interface SourceParticipantReadiness {
  canMove: boolean;
  blockers: SessionMoveReadinessBlocker[];
}

export interface TargetOccurrenceReadiness {
  canJoin: boolean;
  blockers: SessionMoveReadinessBlocker[];
}

export interface EligibleJoinTarget {
  plan: PlannedSession;
  date: ISODate;
  start: number;
  minutes: number;
  participantIds: string[];
  participantNames: string[];
  evaluation: StudentMovePlanResult;
}

export interface StudentMoveCommitResult extends StudentMoveApplyResult {
  undoLabel?: string;
}

export interface DragPointerPoint {
  clientX: number;
  clientY: number;
  pointerType: string;
  /**
   * Optional vertical grab offset (px) from the top edge of the dragged source card
   * to the pointer at pointerdown. Subtracted when snapping a whole-occurrence drag
   * so dropping at the same vertical position never shifts the start slot.
   */
  grabOffsetY?: number;
}

export type DragMoveSource =
  | ({ mode: 'student' } & StudentMoveSource)
  | ({ mode: 'occurrence' } & OccurrenceMoveSource);

export interface DragDropResolveContext {
  mode: 'student' | 'occurrence';
  /** Event id (`[data-event-id]`) of the actual card currently being dragged. */
  sourceEventId?: string | null;
  /** Effective duration in minutes of the dragged session/occurrence. */
  durationMin?: number;
}

export interface ResolvedGridDropTarget {
  destination: StudentMoveDestination;
  /** A timed card without a planned destination still occupies a whole-session drop. */
  occupied?: boolean;
  /** Optional concise target summary shown in the floating drag preview. */
  label?: string;
  /** Optional grid highlight descriptor for the host timeline. */
  highlight?: {
    date: ISODate;
    startMin: number;
    durationMin: number;
    targetEventId?: string;
    targetPlanId?: string;
  };
}

export type GridDropDestinationResolver = (
  point: DragPointerPoint,
  source: StudentMoveSource,
) => ResolvedGridDropTarget | null;

export type UnifiedGridDropDestinationResolver = (
  point: DragPointerPoint,
  source: StudentMoveSource,
  context?: DragDropResolveContext,
) => ResolvedGridDropTarget | null;

export type PointerDropDecision =
  | { action: 'commit'; evaluation: StudentMovePlanResult }
  | { action: 'confirm'; reason: 'join-existing' | 'override'; evaluation: StudentMovePlanResult }
  | { action: 'block'; evaluation: StudentMovePlanResult };

export const OCCUPIED_OCCURRENCE_MERGE_BLOCK_CODE = 'occupied-destination-merge-blocked';

export type OccurrencePointerDropDecision =
  | { action: 'commit'; evaluation: OccurrenceMovePlanResult }
  | { action: 'confirm'; reason: 'override'; evaluation: OccurrenceMovePlanResult }
  | { action: 'block'; evaluation: OccurrenceMovePlanResult };

function studentLabel(data: AppData, studentId: string): string {
  const student = data.students.find((s) => s.id === studentId);
  return student ? listName(data, student) : 'This student';
}

function studentShortLabel(data: AppData, studentId: string): string {
  const student = data.students.find((s) => s.id === studentId);
  return student ? listShortName(data, student) : 'Student';
}

/**
 * Inspect normalized `plannedOccurrence` on saved logs and active drafts for the
 * source participant ONLY. Never infers from service date alone.
 * Another student in the same source group can still be moved if only a sibling was logged/drafted.
 */
export function checkSourceParticipantReadiness(
  data: AppData,
  source: StudentMoveSource,
): SourceParticipantReadiness {
  const blockers: SessionMoveReadinessBlocker[] = [];
  const sourceRef = normalizePlannedOccurrence({ planId: source.sourcePlanId, date: source.sourceDate });
  if (!sourceRef || !source.studentId) {
    return { canMove: true, blockers };
  }

  const name = studentLabel(data, source.studentId);

  const logged = data.sessionLogs.find(
    (log) => log.studentId === source.studentId && samePlannedOccurrence(log.plannedOccurrence, sourceRef),
  );
  if (logged) {
    blockers.push({
      code: 'source-participant-logged',
      scope: 'source',
      recordKind: 'log',
      recordId: logged.id,
      message: `${name} already has a saved session log for this scheduled occurrence and cannot be moved.`,
    });
  }

  const activeDraft = liveDrafts(data).find(
    (draft) =>
      samePlannedOccurrence(draft.draft.plannedOccurrence, sourceRef) &&
      draft.draft.entries.some((entry) => entry.studentId === source.studentId),
  );
  if (activeDraft) {
    blockers.push({
      code: 'source-participant-draft',
      scope: 'source',
      recordKind: 'draft',
      recordId: activeDraft.id,
      message: `${name} has an active draft for this scheduled occurrence. Finish or discard the draft before moving.`,
    });
  }

  return { canMove: blockers.length === 0, blockers };
}

/**
 * Inspect normalized `plannedOccurrence` on saved logs and active drafts for a
 * target existing occurrence. Once ANY logging or drafting has started on the target
 * occurrence (for any student), the target occurrence is read-only and cannot be joined.
 * Never infers from date alone.
 */
export function checkTargetOccurrenceReadiness(
  data: AppData,
  targetPlanId: string,
  targetDate: ISODate,
): TargetOccurrenceReadiness {
  const blockers: SessionMoveReadinessBlocker[] = [];
  const targetRef = normalizePlannedOccurrence({ planId: targetPlanId, date: targetDate });
  if (!targetRef) {
    return { canJoin: true, blockers };
  }

  const logged = data.sessionLogs.find((log) => samePlannedOccurrence(log.plannedOccurrence, targetRef));
  if (logged) {
    blockers.push({
      code: 'target-occurrence-logged',
      scope: 'target',
      recordKind: 'log',
      recordId: logged.id,
      message: 'This target session already has a saved log and is read-only.',
    });
  }

  const activeDraft = liveDrafts(data).find((draft) => samePlannedOccurrence(draft.draft.plannedOccurrence, targetRef));
  if (activeDraft) {
    blockers.push({
      code: 'target-occurrence-draft',
      scope: 'target',
      recordKind: 'draft',
      recordId: activeDraft.id,
      message: 'This target session has an active draft in progress and is read-only.',
    });
  }

  return { canJoin: blockers.length === 0, blockers };
}

/**
 * Create a reusable `StudentMoveReadinessGuard` enforcing exact normalized `plannedOccurrence`
 * checks for source participant only and read-only target occurrence once any logging started.
 */
export function createExactOccurrenceReadinessGuard(
  extraGuard?: StudentMoveReadinessGuard | null,
): StudentMoveReadinessGuard {
  const baseGuard: StudentMoveReadinessGuard = (ctx) => {
    const out: SessionMoveReadinessBlocker[] = [];
    const sourceCheck = checkSourceParticipantReadiness(ctx.data, {
      studentId: ctx.request.studentId,
      sourcePlanId: ctx.request.sourcePlanId,
      sourceDate: ctx.request.sourceDate,
    });
    out.push(...sourceCheck.blockers);

    if (ctx.request.destination.kind === 'existing-occurrence') {
      const targetCheck = checkTargetOccurrenceReadiness(
        ctx.data,
        ctx.request.destination.targetPlanId,
        ctx.request.destination.targetDate,
      );
      out.push(...targetCheck.blockers);
    }

    return out;
  };

  return extraGuard ? composeReadinessGuards(baseGuard, extraGuard) : baseGuard;
}

/** Default reusable exact-occurrence readiness guard instance. */
export const exactOccurrenceReadinessGuard: StudentMoveReadinessGuard = createExactOccurrenceReadinessGuard();

/** Evaluate a student move with the exact-occurrence readiness guard always enforced. */
export function evaluateStudentMoveWithReadiness(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): StudentMovePlanResult {
  return evaluateStudentMove(data, request, {
    ...opts,
    readinessGuard: createExactOccurrenceReadinessGuard(opts.readinessGuard),
  });
}

/** Build a clear, concise undo label for a committed exact-date student move. */
export function buildMoveUndoLabel(
  data: AppData,
  request: StudentMoveRequest,
  result: Pick<StudentMovePlanResult, 'target'>,
): string {
  const who = studentShortLabel(data, request.studentId);
  const targetDate = result.target?.date ?? (request.destination.kind === 'new-one-off' ? request.destination.date : request.destination.targetDate);
  const start = result.target?.start ?? (request.destination.kind === 'new-one-off' ? request.destination.start : undefined);
  const when = [fmtDowMD(targetDate) || targetDate, typeof start === 'number' ? fmtClock(start) : ''].filter(Boolean).join(' · ');
  return request.destination.kind === 'existing-occurrence'
    ? `Moved ${who} into ${when}`
    : `Moved ${who} to ${when}`;
}

/**
 * Apply a student move with the exact-occurrence readiness guard enforced.
 * Pure helper for parents managing AppData transitions directly.
 */
export function applyStudentMoveWithReadiness(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): StudentMoveCommitResult {
  const result = applyStudentMove(data, request, {
    ...opts,
    readinessGuard: createExactOccurrenceReadinessGuard(opts.readinessGuard),
  });
  return {
    ...result,
    undoLabel: result.applied ? buildMoveUndoLabel(data, request, result) : undefined,
  };
}

/**
 * Commit a student move inside a `store.setData` AppData transaction, re-running exact-readiness
 * and schedule validation immediately against the latest AppData snapshot inside the transaction.
 * If blocked or awaiting override confirmation, leaves AppData untouched (no Undo toast pushed).
 */
export function commitStudentMoveWithStore(
  setData: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean,
  currentData: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): StudentMoveCommitResult {
  const preview = evaluateStudentMoveWithReadiness(currentData, request, opts);
  const undoLabel = buildMoveUndoLabel(currentData, request, preview);
  let committed: StudentMoveCommitResult | null = null;

  setData((latestData) => {
    const res = applyStudentMoveWithReadiness(latestData, request, opts);
    committed = res;
    return res.applied ? res.data : latestData;
  }, undoLabel);

  return (
    committed ?? {
      ...preview,
      applied: false,
      data: currentData,
      undoLabel: undefined,
    }
  );
}

/**
 * List existing occurrences on `targetDate` that a student could join (or inspect why a
 * read-only logged/drafted target cannot be joined). Excludes the source occurrence itself
 * and occurrences where the student is already scheduled.
 */
export function listEligibleJoinTargets(
  data: AppData,
  source: StudentMoveSource,
  targetDate: ISODate,
  opts: Omit<StudentMoveOptions, 'allowOverrides'> & { includeBlocked?: boolean } = {},
): EligibleJoinTarget[] {
  if (!parseISO(targetDate)) return [];
  const asOf = opts.asOf ?? todayISO();
  const byId = new Map(data.students.map((s) => [s.id, s]));
  const plans = plansOn(data, targetDate, asOf);
  const targets: EligibleJoinTarget[] = [];

  for (const plan of plans) {
    if (plan.id === source.sourcePlanId && targetDate === source.sourceDate) continue;
    const participantIds = effectivePlanStudentIds(data, plan, targetDate, asOf);
    if (participantIds.length === 0) continue;
    if (participantIds.includes(source.studentId)) continue;

    const evaluation = evaluateStudentMoveWithReadiness(
      data,
      {
        ...source,
        destination: {
          kind: 'existing-occurrence',
          targetPlanId: plan.id,
          targetDate,
        },
      },
      opts,
    );

    if (!opts.includeBlocked && evaluation.status === 'blocked') continue;

    const participantNames = participantIds.map((id) => {
      const s = byId.get(id);
      return s ? listShortName(data, s) : 'Unknown student';
    });

    targets.push({
      plan,
      date: targetDate,
      start: plan.start,
      minutes: plan.minutes,
      participantIds,
      participantNames,
      evaluation,
    });
  }

  targets.sort((a, b) => a.start - b.start || a.minutes - b.minutes || a.plan.id.localeCompare(b.plan.id));
  return targets;
}

/** True once pointer movement exceeds the click-vs-drag threshold. */
export function hasExceededDragThreshold(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  thresholdPx = DRAG_THRESHOLD_PX,
): boolean {
  const dx = currentX - startX;
  const dy = currentY - startY;
  return dx * dx + dy * dy >= thresholdPx * thresholdPx;
}

/** Snap a vertical pixel offset inside a day column to the 15-minute schedule grid. */
export function snapOffsetToSlot(
  offsetPx: number,
  rangeStartMin: number,
  rangeEndMin: number,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  slotMinutes = DRAG_SNAP_MINUTES,
): number {
  return minuteFromOffsetPx(offsetPx, rangeStartMin, rangeEndMin, hourHeightPx, slotMinutes);
}

/**
 * Snap a card-top vertical pixel offset inside a day column to the nearest 15-minute grid slot.
 * Used when `grabOffsetY` preserves the source card's top edge so dropping at the same position
 * (even with subpixel rounding or minor horizontal-drag jitter) never accidentally shifts slots.
 */
export function snapCardOffsetToSlot(
  offsetPx: number,
  rangeStartMin: number,
  rangeEndMin: number,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  slotMinutes = DRAG_SNAP_MINUTES,
): number {
  const safeOffset = Math.max(0, offsetPx);
  const rawMin = rangeStartMin + (safeOffset / hourHeightPx) * 60;
  const snapped = Math.round(rawMin / slotMinutes) * slotMinutes;
  const maxStart = Math.max(rangeStartMin, rangeEndMin - slotMinutes);
  return Math.max(rangeStartMin, Math.min(maxStart, snapped));
}

/**
 * Build a clear blocked evaluation when a whole-occurrence drag targets another occupied session card.
 * Whole-occurrence moves never merge into existing sessions.
 */
export function buildOccupiedOccurrenceBlockResult(
  sourceReadiness?: SourceOccurrenceReadiness | null,
): OccurrenceMovePlanResult {
  const sourceBlockers = sourceReadiness && !sourceReadiness.canMove ? sourceReadiness.blockers : [];
  return {
    status: 'blocked',
    canApply: false,
    requiresConfirmation: false,
    blockers: [
      ...sourceBlockers,
      {
        code: OCCUPIED_OCCURRENCE_MERGE_BLOCK_CODE,
        message:
          'Whole sessions cannot be merged into another scheduled session. Drop on an open time slot or drag a single student to join.',
      },
    ],
    overrides: [],
  };
}

/**
 * Determine the required drop action for a whole-occurrence pointer drag.
 * - Dropping onto another scheduled session card ALWAYS blocks merge with a clear reason.
 * - Dropping onto an open time slot with allowed overlap/availability conflicts requires explicit confirmation.
 * - Only commits directly on a clean, ready empty-slot drop.
 */
export function decideOccurrencePointerDropOutcome(
  destination: StudentMoveDestination,
  evaluation: OccurrenceMovePlanResult,
  sourceReadiness?: SourceOccurrenceReadiness | null,
): OccurrencePointerDropDecision {
  if (destination.kind === 'existing-occurrence') {
    return {
      action: 'block',
      evaluation: buildOccupiedOccurrenceBlockResult(sourceReadiness),
    };
  }
  if (evaluation.status === 'blocked') {
    return { action: 'block', evaluation };
  }
  if (evaluation.status === 'needs-confirmation') {
    return { action: 'confirm', reason: 'override', evaluation };
  }
  return { action: 'commit', evaluation };
}

/**
 * Create the authoritative, PII-free candidate evaluator for a whole-occurrence drag,
 * delegating directly to `evaluateOccurrenceMove` so the availability overlay never diverges
 * from the real whole-occurrence move engine.
 */
export function createOccurrenceMoveCandidateEvaluator(
  data: AppData,
  source: OccurrenceMoveSource,
  opts: Pick<OccurrenceMoveOptions, 'asOf' | 'readinessGuard'> = {},
): DragMoveCandidateEvaluator {
  return (candidate) => {
    const result = evaluateOccurrenceMove(
      data,
      {
        sourcePlanId: source.sourcePlanId,
        sourceDate: source.sourceDate,
        destination: {
          date: candidate.date,
          start: candidate.startMin,
          minutes: candidate.durationMin,
        },
      },
      opts,
    );
    return {
      status: result.status,
      canApply: result.canApply,
      requiresConfirmation: result.requiresConfirmation,
      blockers: result.blockers.map((b) => ({ code: b.code })),
      overrides: result.overrides.map((ov) => ({
        kind: ov.kind,
        categoryId: ov.conflict.categoryId,
      })),
    };
  };
}

/** Build a concise display label for a whole planned occurrence's effective participants. */
export function formatOccurrenceParticipantsSummary(
  data: AppData,
  source: OccurrenceMoveSource,
  asOf?: ISODate,
): { label: string; participantIds: string[] } {
  const plan = data.plannedSessions.find((p) => p.id === source.sourcePlanId);
  if (!plan) return { label: 'Session', participantIds: [] };
  const participantIds = effectivePlanStudentIds(data, plan, source.sourceDate, asOf ?? todayISO());
  if (participantIds.length === 0) return { label: 'Session', participantIds };
  const names = participantIds.map((id) => studentShortLabel(data, id));
  const label =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? `${names[0]} & ${names[1]}`
        : `${names[0]}, ${names[1]} +${names.length - 2}`;
  return { label, participantIds };
}

/**
 * Determine the required drop action using the same move evaluation used by the keyboard flow.
 * - Never silently joins an occupied/existing occurrence (always requires explicit confirmation).
 * - Never silently overrides conflicts (always requires explicit confirmation).
 * - Only commits directly on a clean, ready empty-slot drop.
 */
export function decidePointerDropOutcome(
  destination: StudentMoveDestination,
  evaluation: StudentMovePlanResult,
): PointerDropDecision {
  if (evaluation.status === 'blocked') {
    return { action: 'block', evaluation };
  }
  if (destination.kind === 'existing-occurrence') {
    return { action: 'confirm', reason: 'join-existing', evaluation };
  }
  if (evaluation.status === 'needs-confirmation') {
    return { action: 'confirm', reason: 'override', evaluation };
  }
  return { action: 'commit', evaluation };
}

/** Format a human-readable destination label for previews and summaries. */
export function formatDestinationSummary(
  data: AppData,
  destination: StudentMoveDestination,
  fallbackMinutes: number,
): string {
  if (destination.kind === 'new-one-off') {
    const mins = destination.minutes ?? fallbackMinutes;
    const day = fmtDowMD(destination.date) || destination.date;
    return `${day} · ${fmtRange(destination.start, mins)}`;
  }
  const targetPlan = data.plannedSessions.find((p) => p.id === destination.targetPlanId);
  const day = fmtDowMD(destination.targetDate) || destination.targetDate;
  if (!targetPlan) return `Join session on ${day}`;
  return `Join ${day} · ${fmtRange(targetPlan.start, targetPlan.minutes)}`;
}
