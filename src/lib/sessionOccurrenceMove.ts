// Pure exact-date whole-occurrence move rules and immutable AppData transaction builder.
// Moves affect only the concrete scheduled source occurrence — never the recurring template,
// and never mutate existing SessionLogs or SessionDrafts.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { fmtDowMD, todayISO } from './dates';
import { notSchoolDayMessage } from './sessionMove';
import { uid } from './defaults';
import { listShortName } from './people';
import {
  conflictLines,
  effectivePlanStudentIds,
  fmtClock,
  planConflicts,
  weekdayOf,
  type Conflict,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import { liveDrafts, normalizePlannedOccurrence, samePlannedOccurrence } from './sessionDraft';
import {
  commitMoveWithStore,
  isValidClockRange,
  moveOverrideKind,
  normalizeException,
  setDateException,
  targetEligibilityBlocker,
  validateMoveSourceAndDates,
  type MoveOverrideKind,
} from './sessionMoveShared';
import { effectivePlannedSetting } from './sessionSetting';
import type { AppData, ISODate, PlannedSession } from './types';

export interface OccurrenceMoveSource {
  sourcePlanId: string;
  sourceDate: ISODate;
}

export interface OccurrenceMoveDestination {
  date: ISODate;
  /** Start time in minutes after midnight (0..1439). */
  start: number;
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  minutes?: number;
}

export interface OccurrenceMoveRequest extends OccurrenceMoveSource {
  destination: OccurrenceMoveDestination;
}

export type OccurrenceMoveReadinessCode = 'source-occurrence-logged' | 'source-occurrence-draft';

export interface OccurrenceMoveReadinessBlocker {
  code: OccurrenceMoveReadinessCode | (string & {});
  message: string;
  recordKind?: 'log' | 'draft';
  recordId?: string;
}

export interface SourceOccurrenceReadiness {
  canMove: boolean;
  blockers: OccurrenceMoveReadinessBlocker[];
}

export interface OccurrenceMoveOptions {
  /** Reference date ('YYYY-MM-DD') for undated dismissal cutoffs; defaults to todayISO(). */
  asOf?: ISODate;
  /** ID generator for a newly created one-off plan when splitting a repeating occurrence; defaults to uid(). */
  newId?: () => string;
  /**
   * Explicitly confirm allowed availability/booking override warnings.
   * When false (default), `applyOccurrenceMove` returns `data` unchanged if any overrides are present.
   */
  allowOverrides?: boolean;
}

export type OccurrenceMoveBlockCode =
  | 'invalid-source-date'
  | 'invalid-target-date'
  | 'invalid-time'
  | 'unknown-source-plan'
  | 'source-occurrence-missing'
  | 'source-has-no-eligible-participants'
  | 'source-occurrence-logged'
  | 'source-occurrence-draft'
  | 'student-dismissed-on-target'
  | 'student-unenrolled-on-target'
  | 'target-not-school-day'
  | 'no-op';

export interface OccurrenceMoveBlocker {
  code: OccurrenceMoveBlockCode | (string & {});
  message: string;
  /** Blocking record kind when blocked by an exact-occurrence saved log or active draft. */
  recordKind?: 'log' | 'draft';
  /** Blocking record ID when blocked by an exact-occurrence saved log or active draft. */
  recordId?: string;
}

/** 'timed-commitment': a timed IEP meeting or eval assessment (tentative or confirmed) overlaps the target time. */
export type OccurrenceMoveOverrideKind = MoveOverrideKind;

export interface OccurrenceMoveOverride {
  kind: OccurrenceMoveOverrideKind;
  message: string;
  conflict: Conflict;
}

export interface OccurrenceMoveTargetSummary {
  date: ISODate;
  start: number;
  minutes: number;
  planId?: string;
  participantIds: string[];
  setting: string;
  notes: string;
}

export interface OccurrenceMovePlanResult {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  canApply: boolean;
  requiresConfirmation: boolean;
  blockers: OccurrenceMoveBlocker[];
  overrides: OccurrenceMoveOverride[];
  target?: OccurrenceMoveTargetSummary;
}

export interface OccurrenceMoveApplyResult extends OccurrenceMovePlanResult {
  applied: boolean;
  /** Updated AppData when `applied` is true; otherwise the exact original `data` reference unchanged. */
  data: AppData;
}

/**
 * Inspect normalized `plannedOccurrence` on saved logs and active drafts (including edit drafts)
 * for the source occurrence across ANY member. Never infers from service date alone:
 * unrelated same-day logs/drafts do not block moving the occurrence.
 */
export function checkSourceOccurrenceReadiness(
  data: AppData,
  source: OccurrenceMoveSource,
): SourceOccurrenceReadiness {
  const blockers: OccurrenceMoveReadinessBlocker[] = [];
  const sourceRef = normalizePlannedOccurrence({ planId: source.sourcePlanId, date: source.sourceDate });
  if (!sourceRef) {
    return { canMove: true, blockers };
  }

  const linkedLogs = data.sessionLogs.filter((log) => samePlannedOccurrence(log.plannedOccurrence, sourceRef));
  if (linkedLogs.length > 0) {
    blockers.push({
      code: 'source-occurrence-logged',
      recordKind: 'log',
      recordId: linkedLogs[0].id,
      message: 'This scheduled session already has a saved log and cannot be moved as a whole.',
    });
  }

  const linkedLogIds = linkedLogs.length > 0 ? new Set(linkedLogs.map((log) => log.id)) : null;
  const activeDraft = liveDrafts(data).find(
    (draft) =>
      samePlannedOccurrence(draft.draft.plannedOccurrence, sourceRef) ||
      (linkedLogIds !== null && draft.draft.originalIds.some((id) => linkedLogIds.has(id))),
  );
  if (activeDraft) {
    blockers.push({
      code: 'source-occurrence-draft',
      recordKind: 'draft',
      recordId: activeDraft.id,
      message: 'This scheduled session has an active draft in progress. Finish or discard the draft before moving.',
    });
  }

  return { canMove: blockers.length === 0, blockers };
}

/**
 * Exclude all template participants (including legacy/pending/dismissed template members)
 * and clear any single-date additions on `iso` for a repeating plan, without altering the
 * recurring template or other dates.
 */
function vacateRepeatingOccurrence(plan: PlannedSession, iso: ISODate): PlannedSession {
  const removeIds = Array.from(new Set(plan.studentIds.filter(Boolean)));
  const nextEx = normalizeException({ remove: removeIds, vacated: true });
  return setDateException(plan, iso, nextEx);
}

function collectOccurrenceOverrides(
  nextData: AppData,
  targetPlan: PlannedSession,
  targetDate: ISODate,
  asOf: ISODate,
): OccurrenceMoveOverride[] {
  const conflicts = planConflicts(nextData, targetPlan, weekdayOf(targetDate)!, targetDate, asOf);

  return conflicts.map((conflict) => {
    const kind: OccurrenceMoveOverrideKind = moveOverrideKind(conflict);
    const message = conflictLines(nextData, [conflict])[0] ?? 'Schedule conflict';
    return { kind, message, conflict };
  });
}

interface InternalOccurrenceMoveEvaluation {
  result: OccurrenceMovePlanResult;
  nextData?: AppData;
}

function evaluateInternal(
  data: AppData,
  request: OccurrenceMoveRequest,
  opts: OccurrenceMoveOptions = {},
): InternalOccurrenceMoveEvaluation {
  const asOf = opts.asOf ?? todayISO();
  const tracker = data.settings.tracker;
  const { sourcePlanId, sourceDate, destination } = request;
  const targetDate = destination.date;

  const base = validateMoveSourceAndDates(data, sourcePlanId, sourceDate, targetDate);
  const blockers: OccurrenceMoveBlocker[] = [...base.blockers];
  const { sourcePlan, sourceDateValid, targetDateValid, sourceOccurs } = base;

  let sourceEffectiveIds: string[] = [];
  if (sourcePlan && sourceOccurs) {
    sourceEffectiveIds = effectivePlanStudentIds(data, sourcePlan, sourceDate, asOf);
    if (sourceEffectiveIds.length === 0) {
      blockers.push({
        code: 'source-has-no-eligible-participants',
        message: `Source session on ${sourceDate} has no eligible students.`,
      });
    }
  }

  const targetStart = destination.start;
  const targetMinutes = destination.minutes ?? sourcePlan?.minutes ?? 0;
  if (!isValidClockRange(targetStart, targetMinutes)) {
    blockers.push({
      code: 'invalid-time',
      message: 'Target start time and duration must be a valid time within the day.',
    });
  }

  if (targetDateValid && !isSchoolDay(tracker, targetDate)) {
    const reason = schoolClosureLabel(schoolClosureReason(tracker, targetDate));
    blockers.push({
      code: 'target-not-school-day',
      message: notSchoolDayMessage(targetDate, reason),
    });
  }

  if (targetDateValid && sourceEffectiveIds.length > 0) {
    const studentsById = new Map(data.students.map((s) => [s.id, s]));
    for (const sid of sourceEffectiveIds) {
      const student = studentsById.get(sid);
      if (!student) continue;
      const eligibility = targetEligibilityBlocker(data, student, targetDate, asOf);
      if (eligibility) blockers.push(eligibility);
    }
  }

  if (
    sourcePlan &&
    sourceDateValid &&
    targetDateValid &&
    targetDate === sourceDate &&
    targetStart === sourcePlan.start &&
    targetMinutes === sourcePlan.minutes
  ) {
    blockers.push({ code: 'no-op', message: 'Session is already scheduled in that exact slot.' });
  }

  if (blockers.length > 0 || !sourcePlan) {
    return {
      result: {
        status: 'blocked',
        canApply: false,
        requiresConfirmation: false,
        blockers,
        overrides: [],
      },
    };
  }

  const resolvedSetting = effectivePlannedSetting(sourcePlan.setting, sourceEffectiveIds.length);
  const resolvedNotes = sourcePlan.notes ?? '';
  const isOneOff = sourcePlan.everyWeeks === 0;
  const target: OccurrenceMoveTargetSummary = {
    date: targetDate,
    start: targetStart,
    minutes: targetMinutes,
    planId: isOneOff ? sourcePlan.id : undefined,
    participantIds: [...sourceEffectiveIds],
    setting: resolvedSetting,
    notes: resolvedNotes,
  };

  // Built-in exact-occurrence readiness check: any linked saved log or active draft blocks whole-occurrence move.
  const builtInReadiness = checkSourceOccurrenceReadiness(data, { sourcePlanId, sourceDate });
  const readinessBlockers: OccurrenceMoveBlocker[] = builtInReadiness.blockers.map((b) => ({
    code: b.code,
    message: b.message,
    recordKind: b.recordKind,
    recordId: b.recordId,
  }));

  if (readinessBlockers.length > 0) {
    return {
      result: {
        status: 'blocked',
        canApply: false,
        requiresConfirmation: false,
        blockers: readinessBlockers,
        overrides: [],
        target,
      },
    };
  }

  // Build single immutable AppData transaction touching only `plannedSessions`.
  const nextPlannedSessions: PlannedSession[] = [];
  let createdPlan: PlannedSession | undefined;
  let movedInPlacePlan: PlannedSession | undefined;

  for (const p of data.plannedSessions) {
    if (p.id !== sourcePlan.id) {
      nextPlannedSessions.push(p);
      continue;
    }

    if (isOneOff) {
      const { participantExceptions: _dropped, ...base } = p;
      movedInPlacePlan = {
        ...base,
        studentIds: [...sourceEffectiveIds],
        start: targetStart,
        minutes: targetMinutes,
        date: targetDate,
        everyWeeks: 0,
        weekdays: [],
        until: '',
        setting: resolvedSetting,
        notes: resolvedNotes,
      };
      nextPlannedSessions.push(movedInPlacePlan);
    } else {
      nextPlannedSessions.push(vacateRepeatingOccurrence(p, sourceDate));
    }
  }

  if (!isOneOff) {
    const makeId = opts.newId ?? uid;
    createdPlan = {
      id: makeId(),
      studentIds: [...sourceEffectiveIds],
      start: targetStart,
      minutes: targetMinutes,
      date: targetDate,
      everyWeeks: 0,
      weekdays: [],
      until: '',
      setting: resolvedSetting,
      notes: resolvedNotes,
    };
    nextPlannedSessions.push(createdPlan);
  }

  const nextData: AppData = {
    ...data,
    plannedSessions: nextPlannedSessions,
  };

  const evaluatedTargetPlan = movedInPlacePlan ?? createdPlan!;
  const overrides = collectOccurrenceOverrides(nextData, evaluatedTargetPlan, targetDate, asOf);
  const requiresConfirmation = overrides.length > 0;

  return {
    result: {
      status: requiresConfirmation ? 'needs-confirmation' : 'ready',
      canApply: true,
      requiresConfirmation,
      blockers: [],
      overrides,
      target: {
        ...target,
        planId: evaluatedTargetPlan.id,
      },
    },
    nextData,
  };
}

/**
 * Inspect whether a whole-occurrence exact-date move is valid, blocked (including linked logs/drafts),
 * or requires explicit conflict override confirmation.
 */
export function evaluateOccurrenceMove(
  data: AppData,
  request: OccurrenceMoveRequest,
  opts: OccurrenceMoveOptions = {},
): OccurrenceMovePlanResult {
  return evaluateInternal(data, request, opts).result;
}

/**
 * Apply a whole-occurrence exact-date move as one immutable `AppData` transaction suitable for `applyUndo`.
 * Returns the exact original `data` reference unchanged if blocked, no-op, or awaiting override confirmation.
 */
export function applyOccurrenceMove(
  data: AppData,
  request: OccurrenceMoveRequest,
  opts: OccurrenceMoveOptions = {},
): OccurrenceMoveApplyResult {
  const { result, nextData } = evaluateInternal(data, request, opts);

  if (result.status === 'blocked' || !nextData) {
    return { ...result, applied: false, data };
  }
  if (result.requiresConfirmation && !opts.allowOverrides) {
    return { ...result, applied: false, data };
  }
  return { ...result, applied: true, data: nextData };
}

export function participantSummaryLabel(data: AppData, participantIds: readonly string[]): string {
  if (participantIds.length === 0) return 'session';
  const names = participantIds.map((id) => {
    const s = data.students.find((x) => x.id === id);
    return s ? listShortName(data, s) : 'Student';
  });
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]}, ${names[1]} +${names.length - 2}`;
}

/** Build a clear, concise undo label for a committed exact-date whole-occurrence move. */
function buildOccurrenceMoveUndoLabel(
  data: AppData,
  request: OccurrenceMoveRequest,
  result: Pick<OccurrenceMovePlanResult, 'target'>,
): string {
  const participantIds = result.target?.participantIds ?? [];
  const who = participantSummaryLabel(data, participantIds);
  const targetDate = result.target?.date ?? request.destination.date;
  const start = result.target?.start ?? request.destination.start;
  const when = [fmtDowMD(targetDate) || targetDate, typeof start === 'number' ? fmtClock(start) : '']
    .filter(Boolean)
    .join(' · ');
  return `Moved ${who} to ${when}`;
}

/**
 * Commit a whole-occurrence move inside a `store.setData` AppData transaction, re-running exact-readiness
 * and schedule validation immediately against the latest AppData snapshot inside the transaction.
 * If blocked or awaiting override confirmation, leaves AppData untouched (no Undo toast pushed).
 */
export function commitOccurrenceMoveWithStore(
  setData: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean,
  currentData: AppData,
  request: OccurrenceMoveRequest,
  opts: OccurrenceMoveOptions = {},
): OccurrenceMoveApplyResult {
  return commitMoveWithStore(
    setData,
    currentData,
    (d) => evaluateOccurrenceMove(d, request, opts),
    (d) => applyOccurrenceMove(d, request, opts),
    (d, preview) => buildOccurrenceMoveUndoLabel(d, request, preview),
  );
}
