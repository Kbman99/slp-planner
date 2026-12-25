// Pure exact-date student move rules and immutable AppData transaction builder.
// Moves affect only the source and target occurrence dates — never the recurring template,
// and never mutate existing SessionLogs or SessionDrafts.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { fmtDate, todayISO } from './dates';
import { uid } from './defaults';
import { listName } from './people';
import {
  conflictLines,
  effectivePlanStudentIds,
  occurrenceStudentIds,
  occursOn,
  planConflicts,
  weekdayOf,
  type Conflict,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import {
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

export interface MoveToNewOneOffDestination {
  kind: 'new-one-off';
  date: ISODate;
  /** Start time in minutes after midnight (0..1439). */
  start: number;
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  minutes?: number;
}

export interface MoveToExistingOccurrenceDestination {
  kind: 'existing-occurrence';
  targetPlanId: string;
  targetDate: ISODate;
}

export type StudentMoveDestination = MoveToNewOneOffDestination | MoveToExistingOccurrenceDestination;

export interface StudentMoveRequest {
  studentId: string;
  sourcePlanId: string;
  sourceDate: ISODate;
  destination: StudentMoveDestination;
}

export interface StudentMoveReadinessContext {
  data: AppData;
  request: StudentMoveRequest;
  sourcePlan: PlannedSession;
  targetPlan?: PlannedSession;
  targetDate: ISODate;
  targetStart: number;
  targetMinutes: number;
}

export interface StudentMoveReadinessBlocker {
  code: string;
  message: string;
}

/**
 * Optional caller-supplied readiness guard run after schedule/eligibility validation and before applying a move.
 * Use this in the UI to verify exact-occurrence logger/draft lineage (without guessing by date/student alone).
 */
export type StudentMoveReadinessGuard = (
  context: StudentMoveReadinessContext,
) => readonly StudentMoveReadinessBlocker[];

export interface StudentMoveOptions {
  /** Reference date ('YYYY-MM-DD') for undated dismissal cutoffs; defaults to todayISO(). */
  asOf?: ISODate;
  /** ID generator for a newly created one-off plan; defaults to uid(). */
  newId?: () => string;
  /**
   * Explicitly confirm allowed availability/booking override warnings.
   * When false (default), `applyStudentMove` returns `data` unchanged if any overrides are present.
   */
  allowOverrides?: boolean;
  /** Composable readiness guard for caller-owned preconditions (e.g., exact-occurrence log/draft checks). */
  readinessGuard?: StudentMoveReadinessGuard;
}

export type StudentMoveBlockCode =
  | 'invalid-source-date'
  | 'invalid-target-date'
  | 'invalid-time'
  | 'unknown-student'
  | 'unknown-source-plan'
  | 'source-occurrence-missing'
  | 'student-not-in-source'
  | 'student-dismissed-on-target'
  | 'student-unenrolled-on-target'
  | 'target-not-school-day'
  | 'unknown-target-plan'
  | 'target-occurrence-missing'
  | 'target-has-no-eligible-participants'
  | 'same-occurrence'
  | 'student-already-in-target'
  | 'no-op'
  | 'readiness-blocked';

export interface StudentMoveBlocker {
  code: StudentMoveBlockCode | (string & {});
  message: string;
}

/** 'timed-commitment': a timed IEP meeting or eval assessment (tentative or confirmed) overlaps the target time. */
export type StudentMoveOverrideKind = MoveOverrideKind;

export interface StudentMoveOverride {
  kind: StudentMoveOverrideKind;
  message: string;
  conflict: Conflict;
}

export interface StudentMoveTargetSummary {
  date: ISODate;
  start: number;
  minutes: number;
  planId?: string;
  isNewOneOff: boolean;
}

export interface StudentMovePlanResult {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  canApply: boolean;
  requiresConfirmation: boolean;
  blockers: StudentMoveBlocker[];
  overrides: StudentMoveOverride[];
  target?: StudentMoveTargetSummary;
}

export interface StudentMoveApplyResult extends StudentMovePlanResult {
  applied: boolean;
  /** Updated AppData when `applied` is true; otherwise the exact original `data` reference unchanged. */
  data: AppData;
}

/** Update a one-off plan's roster, clear `studentId` from any dated exception, and keep its setting aligned. */
function updateOneOffRoster(
  data: Pick<AppData, 'students' | 'dismissals'>,
  plan: PlannedSession,
  iso: ISODate,
  studentId: string,
  studentIds: string[],
  asOf: ISODate,
): PlannedSession | null {
  let updated: PlannedSession = studentIds === plan.studentIds ? plan : { ...plan, studentIds };
  const prevEx = updated.participantExceptions?.[iso];
  if (prevEx) {
    const nextEx = normalizeException({
      add: prevEx.add?.filter((id) => id !== studentId),
      remove: prevEx.remove?.filter((id) => id !== studentId),
    });
    updated = setDateException(updated, iso, nextEx);
  }
  const remainingAdd = updated.participantExceptions?.[iso]?.add?.length ?? 0;
  if (updated.studentIds.length === 0 && remainingAdd === 0) return null;
  const eligibleCount = effectivePlanStudentIds(data, updated, iso, asOf).length;
  const nextSetting = effectivePlannedSetting(updated.setting, eligibleCount);
  return nextSetting !== updated.setting ? { ...updated, setting: nextSetting } : updated;
}

/**
 * Remove `studentId` from `plan` on occurrence date `iso`.
 * For a one-off plan, updates `studentIds` directly, updates stored `setting` for the surviving
 * eligible roster via `effectivePlannedSetting`, and returns `null` if no participants remain.
 * For a repeating plan, updates only `participantExceptions[iso]` and never mutates the recurring template.
 */
function removeStudentFromOccurrence(
  data: Pick<AppData, 'students' | 'dismissals'>,
  plan: PlannedSession,
  iso: ISODate,
  studentId: string,
  asOf: ISODate,
): PlannedSession | null {
  if (plan.everyWeeks === 0) {
    const studentIds = plan.studentIds.filter((id) => id !== studentId);
    return updateOneOffRoster(
      data,
      plan,
      iso,
      studentId,
      studentIds.length === plan.studentIds.length ? plan.studentIds : studentIds,
      asOf,
    );
  }

  const prevEx = plan.participantExceptions?.[iso];
  const inTemplate = plan.studentIds.includes(studentId);
  const nextAdd = prevEx?.add?.filter((id) => id !== studentId);
  const nextRemove = inTemplate
    ? [...(prevEx?.remove ?? []).filter((id) => id !== studentId), studentId]
    : prevEx?.remove?.filter((id) => id !== studentId);

  return setDateException(plan, iso, normalizeException({ add: nextAdd, remove: nextRemove }));
}

/**
 * Add `studentId` to `plan` on occurrence date `iso`.
 * For a one-off plan, updates `studentIds` directly (clearing any stale removal exception)
 * and updates stored `setting` for the updated eligible roster via `effectivePlannedSetting`.
 * For a repeating plan, updates only `participantExceptions[iso]` and never mutates the recurring template.
 */
function addStudentToOccurrence(
  data: Pick<AppData, 'students' | 'dismissals'>,
  plan: PlannedSession,
  iso: ISODate,
  studentId: string,
  asOf: ISODate,
): PlannedSession {
  if (plan.everyWeeks === 0) {
    const studentIds = plan.studentIds.includes(studentId) ? plan.studentIds : [...plan.studentIds, studentId];
    return updateOneOffRoster(data, plan, iso, studentId, studentIds, asOf)!;
  }

  const prevEx = plan.participantExceptions?.[iso];
  const inTemplate = plan.studentIds.includes(studentId);
  const nextRemove = prevEx?.remove?.filter((id) => id !== studentId);
  const nextAdd = inTemplate
    ? prevEx?.add?.filter((id) => id !== studentId)
    : [...(prevEx?.add ?? []).filter((id) => id !== studentId), studentId];

  return setDateException(plan, iso, normalizeException({ add: nextAdd, remove: nextRemove }));
}

function collectMoveOverrides(
  nextData: AppData,
  targetPlan: PlannedSession,
  targetDate: ISODate,
  movedStudentId: string,
  isExistingTarget: boolean,
  asOf: ISODate,
): StudentMoveOverride[] {
  const conflicts = planConflicts(nextData, targetPlan, weekdayOf(targetDate), targetDate, asOf);

  // Clinician-time conflicts (other groups, timed meetings/assessments) always matter; on an existing target only the
  // moved student's own conflicts are new.
  const relevant = conflicts.filter((c) => {
    if (c.clinician || c.commitment) return true;
    return !isExistingTarget || c.studentId === movedStudentId;
  });

  return relevant.map((conflict) => {
    const kind: StudentMoveOverrideKind = moveOverrideKind(conflict);
    const message = conflictLines(nextData, [conflict])[0] ?? 'Schedule conflict';
    return { kind, message, conflict };
  });
}

interface InternalMoveEvaluation {
  result: StudentMovePlanResult;
  nextData?: AppData;
}

function evaluateInternal(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): InternalMoveEvaluation {
  const asOf = opts.asOf ?? todayISO();
  const tracker = data.settings.tracker;
  const { studentId, sourcePlanId, sourceDate, destination } = request;
  const targetDate = destination.kind === 'new-one-off' ? destination.date : destination.targetDate;

  const base = validateMoveSourceAndDates(data, sourcePlanId, sourceDate, targetDate);
  const blockers: StudentMoveBlocker[] = [...base.blockers];
  const { sourcePlan, sourceDateValid, targetDateValid, sourceOccurs } = base;

  const student = data.students.find((s) => s.id === studentId);
  if (!student) {
    blockers.push({ code: 'unknown-student', message: 'Student no longer exists on the caseload.' });
  }

  let sourceEffectiveIds: string[] = [];
  if (sourcePlan && sourceOccurs && student) {
    sourceEffectiveIds = effectivePlanStudentIds(data, sourcePlan, sourceDate, asOf);
    if (!sourceEffectiveIds.includes(student.id)) {
      blockers.push({
        code: 'student-not-in-source',
        message: `${listName(data, student)} is not scheduled in the source session on ${sourceDate}.`,
      });
    }
  }

  if (student && targetDateValid) {
    const eligibility = targetEligibilityBlocker(data, student, targetDate, asOf);
    if (eligibility) blockers.push(eligibility);
  }

  let targetPlan: PlannedSession | undefined;
  let targetStart = 0;
  let targetMinutes = 0;

  if (destination.kind === 'new-one-off') {
    targetStart = destination.start;
    targetMinutes = destination.minutes ?? sourcePlan?.minutes ?? 0;
    if (!isValidClockRange(targetStart, targetMinutes)) {
      blockers.push({ code: 'invalid-time', message: 'Target start time and duration must be a valid time within the day.' });
    }
    if (targetDateValid && !isSchoolDay(tracker, targetDate)) {
      const reason = schoolClosureLabel(schoolClosureReason(tracker, targetDate));
      blockers.push({
        code: 'target-not-school-day',
        message: notSchoolDayMessage(targetDate, reason),
      });
    }
    if (
      sourcePlan &&
      sourceDateValid &&
      targetDateValid &&
      sourceEffectiveIds.length === 1 &&
      sourceEffectiveIds[0] === studentId &&
      targetDate === sourceDate &&
      targetStart === sourcePlan.start &&
      targetMinutes === sourcePlan.minutes
    ) {
      blockers.push({ code: 'no-op', message: 'Student is already scheduled in that exact slot.' });
    }
  } else {
    targetPlan = data.plannedSessions.find((p) => p.id === destination.targetPlanId);
    if (!targetPlan) {
      blockers.push({ code: 'unknown-target-plan', message: 'That session is no longer available.' });
    } else {
      targetStart = targetPlan.start;
      targetMinutes = targetPlan.minutes;
      if (sourcePlan && targetPlan.id === sourcePlan.id && targetDate === sourceDate) {
        blockers.push({ code: 'same-occurrence', message: 'Source and target are the same session occurrence.' });
      } else if (targetDateValid) {
        if (targetPlan.everyWeeks > 0 && !isSchoolDay(tracker, targetDate)) {
          const reason = schoolClosureLabel(schoolClosureReason(tracker, targetDate));
          blockers.push({
            code: 'target-not-school-day',
            message: reason
              ? `Target repeating session does not run on ${targetDate} (${reason}).`
              : `Target repeating session does not run on ${targetDate}.`,
          });
        } else if (!occursOn(targetPlan, targetDate, tracker.noSchoolWeeks, tracker.lastDay, tracker.noSchoolDays)) {
          blockers.push({ code: 'target-occurrence-missing', message: `Target session does not occur on ${targetDate}.` });
        } else {
          const targetEffectiveIds = effectivePlanStudentIds(data, targetPlan, targetDate, asOf);
          if (targetEffectiveIds.length === 0) {
            blockers.push({
              code: 'target-has-no-eligible-participants',
              message: `Target session on ${targetDate} has no eligible students.`,
            });
          } else if (
            student &&
            (targetEffectiveIds.includes(student.id) || occurrenceStudentIds(targetPlan, targetDate).includes(student.id))
          ) {
            blockers.push({
              code: 'student-already-in-target',
              message: `${listName(data, student)} is already in the target session on ${targetDate}.`,
            });
          }
        }
      }
    }
  }

  if (blockers.length > 0 || !sourcePlan || !student) {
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

  const target: StudentMoveTargetSummary = {
    date: targetDate,
    start: targetStart,
    minutes: targetMinutes,
    planId: targetPlan?.id,
    isNewOneOff: destination.kind === 'new-one-off',
  };

  if (opts.readinessGuard) {
    const readinessBlockers = opts.readinessGuard({
      data,
      request,
      sourcePlan,
      targetPlan,
      targetDate,
      targetStart,
      targetMinutes,
    });
    if (readinessBlockers.length > 0) {
      return {
        result: {
          status: 'blocked',
          canApply: false,
          requiresConfirmation: false,
          blockers: [...readinessBlockers],
          overrides: [],
          target,
        },
      };
    }
  }

  // Build single immutable AppData transaction touching only `plannedSessions`.
  const nextPlannedSessions: PlannedSession[] = [];
  let createdPlan: PlannedSession | undefined;
  let updatedTargetPlan: PlannedSession | undefined;
  const samePlanDifferentDate = !!targetPlan && targetPlan.id === sourcePlan.id;

  for (const p of data.plannedSessions) {
    if (p.id === sourcePlan.id) {
      let updated = removeStudentFromOccurrence(data, p, sourceDate, student.id, asOf);
      if (samePlanDifferentDate && updated) {
        updated = addStudentToOccurrence(data, updated, targetDate, student.id, asOf);
        updatedTargetPlan = updated;
      }
      if (updated) {
        nextPlannedSessions.push(updated);
      }
      continue;
    }
    if (targetPlan && p.id === targetPlan.id) {
      updatedTargetPlan = addStudentToOccurrence(data, p, targetDate, student.id, asOf);
      nextPlannedSessions.push(updatedTargetPlan);
      continue;
    }
    nextPlannedSessions.push(p);
  }

  if (destination.kind === 'new-one-off') {
    const makeId = opts.newId ?? uid;
    // Individual for Group/Individual/blank, preserving Push-In/Evaluation/custom settings.
    const inheritedSetting = effectivePlannedSetting(sourcePlan.setting, 1);
    createdPlan = {
      id: makeId(),
      studentIds: [student.id],
      start: targetStart,
      minutes: targetMinutes,
      date: targetDate,
      everyWeeks: 0,
      weekdays: [],
      until: '',
      setting: inheritedSetting,
      notes: '',
    };
    nextPlannedSessions.push(createdPlan);
  }

  const nextData: AppData = {
    ...data,
    plannedSessions: nextPlannedSessions,
  };

  const evaluatedTargetPlan = createdPlan ?? updatedTargetPlan!;
  const overrides = collectMoveOverrides(
    nextData,
    evaluatedTargetPlan,
    targetDate,
    student.id,
    destination.kind === 'existing-occurrence',
    asOf,
  );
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

/** Inspect whether a single-student exact-date move is valid, blocked, or requires override confirmation. */
export function evaluateStudentMove(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): StudentMovePlanResult {
  return evaluateInternal(data, request, opts).result;
}

/**
 * Apply a single-student exact-date move as one immutable `AppData` transaction suitable for `applyUndo`.
 * Returns the exact original `data` reference unchanged if blocked, no-op, or awaiting override confirmation.
 */
export function applyStudentMove(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): StudentMoveApplyResult {
  const { result, nextData } = evaluateInternal(data, request, opts);

  if (result.status === 'blocked' || !nextData) {
    return { ...result, applied: false, data };
  }
  if (result.requiresConfirmation && !opts.allowOverrides) {
    return { ...result, applied: false, data };
  }
  return { ...result, applied: true, data: nextData };
}

/** Blocker text for a destination that isn't a school day. */
export function notSchoolDayMessage(date: string, reason: string): string {
  const day = fmtDate(date) || date;
  if (!reason || /^weekend$/i.test(reason)) return `${day} is ${reason ? 'a weekend' : 'not a school day'}. Choose a school day.`;
  return `${day} is not a school day: ${reason}. Choose a school day.`;
}
