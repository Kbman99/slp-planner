// Pure exact-date student move rules and immutable AppData transaction builder.
// Moves affect only the source and target occurrence dates — never the recurring template,
// and never mutate existing SessionLogs or SessionDrafts.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { parseISO, todayISO } from './dates';
import { uid } from './defaults';
import { canHaveSessions, listName } from './people';
import {
  conflictLines,
  dismissalCutoff,
  effectivePlanStudentIds,
  occurrenceStudentIds,
  occursOn,
  planConflicts,
  plansOn,
  weekdayOf,
  type Conflict,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import { effectivePlannedSetting } from './sessionSetting';
import type { AppData, ISODate, PlannedSession, PlannedSessionParticipantException } from './types';

export interface MoveToNewOneOffDestination {
  kind: 'new-one-off';
  date: ISODate;
  /** Start time in minutes after midnight (0..1439). */
  start: number;
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  minutes?: number;
  /** Optional explicit setting; defaults to effectivePlannedSetting(sourcePlan.setting, 1) (Individual for Group/Individual/blank, preserving Push-In/Evaluation/custom). */
  setting?: string;
  /** Optional notes for the new one-off; defaults to ''. */
  notes?: string;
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
) => readonly StudentMoveReadinessBlocker[] | StudentMoveReadinessBlocker | null | undefined;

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
  /** True when produced by a caller-supplied readinessGuard rather than core schedule validation. */
  fromReadinessGuard?: boolean;
}

export type StudentMoveOverrideKind = 'availability' | 'student-booking' | 'clinician-booking';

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
  createdPlanId?: string;
  targetPlanId?: string;
  removedSourcePlan?: boolean;
}

/** Combine multiple optional readiness guards into a single composable guard. */
export function composeReadinessGuards(
  ...guards: readonly (StudentMoveReadinessGuard | null | undefined)[]
): StudentMoveReadinessGuard {
  const active = guards.filter((g): g is StudentMoveReadinessGuard => typeof g === 'function');
  return (ctx) => {
    const out: StudentMoveReadinessBlocker[] = [];
    for (const guard of active) {
      const res = guard(ctx);
      if (!res) continue;
      if (Array.isArray(res)) {
        for (const item of res) if (item) out.push(item);
      } else {
        out.push(res as StudentMoveReadinessBlocker);
      }
    }
    return out;
  };
}

function normalizeException(
  ex: PlannedSessionParticipantException,
): PlannedSessionParticipantException | null {
  const add = ex.add?.length ? Array.from(new Set(ex.add)) : undefined;
  const remove = ex.remove?.length ? Array.from(new Set(ex.remove)) : undefined;
  if (!add && !remove) return null;
  const out: PlannedSessionParticipantException = {};
  if (add) out.add = add;
  if (remove) out.remove = remove;
  return out;
}

function setDateException(
  plan: PlannedSession,
  iso: ISODate,
  nextEx: PlannedSessionParticipantException | null,
): PlannedSession {
  const prev = plan.participantExceptions;
  if (!nextEx) {
    if (!prev || !(iso in prev)) return plan;
    const { [iso]: _removed, ...rest } = prev;
    if (Object.keys(rest).length === 0) {
      const { participantExceptions: _dropped, ...without } = plan;
      return without;
    }
    return { ...plan, participantExceptions: rest };
  }
  return {
    ...plan,
    participantExceptions: {
      ...(prev ?? {}),
      [iso]: nextEx,
    },
  };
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
    const prevEx = plan.participantExceptions?.[iso];
    let updated: PlannedSession = studentIds.length === plan.studentIds.length ? plan : { ...plan, studentIds };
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
    if (nextSetting !== updated.setting) {
      updated = { ...updated, setting: nextSetting };
    }
    return updated;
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
    let updated: PlannedSession = studentIds === plan.studentIds ? plan : { ...plan, studentIds };
    const prevEx = updated.participantExceptions?.[iso];
    if (prevEx) {
      const nextEx = normalizeException({
        add: prevEx.add?.filter((id) => id !== studentId),
        remove: prevEx.remove?.filter((id) => id !== studentId),
      });
      updated = setDateException(updated, iso, nextEx);
    }
    const eligibleCount = effectivePlanStudentIds(data, updated, iso, asOf).length;
    const nextSetting = effectivePlannedSetting(updated.setting, eligibleCount);
    if (nextSetting !== updated.setting) {
      updated = { ...updated, setting: nextSetting };
    }
    return updated;
  }

  const prevEx = plan.participantExceptions?.[iso];
  const inTemplate = plan.studentIds.includes(studentId);
  const nextRemove = prevEx?.remove?.filter((id) => id !== studentId);
  const nextAdd = inTemplate
    ? prevEx?.add?.filter((id) => id !== studentId)
    : [...(prevEx?.add ?? []).filter((id) => id !== studentId), studentId];

  return setDateException(plan, iso, normalizeException({ add: nextAdd, remove: nextRemove }));
}

function isValidClockRange(start: number, minutes: number): boolean {
  return (
    Number.isInteger(start) &&
    Number.isInteger(minutes) &&
    start >= 0 &&
    start < 24 * 60 &&
    minutes > 0 &&
    start + minutes <= 24 * 60
  );
}

function collectMoveOverrides(
  nextData: AppData,
  targetPlan: PlannedSession,
  targetDate: ISODate,
  movedStudentId: string,
  isExistingTarget: boolean,
  asOf: ISODate,
): StudentMoveOverride[] {
  const wd = weekdayOf(targetDate);
  let conflicts: Conflict[];
  if (wd) {
    conflicts = planConflicts(nextData, targetPlan, wd, targetDate, asOf);
  } else {
    // Manually dated weekend closure one-off: no weekday availability layer, but still check overlapping bookings.
    conflicts = [];
    const targetParticipants = effectivePlanStudentIds(nextData, targetPlan, targetDate, asOf);
    const targetSet = new Set(targetParticipants);
    const others = plansOn(nextData, targetDate, asOf).filter(
      (o) =>
        o.id !== targetPlan.id &&
        o.start < targetPlan.start + targetPlan.minutes &&
        targetPlan.start < o.start + o.minutes,
    );
    for (const o of others) {
      const overlapStart = Math.max(o.start, targetPlan.start);
      const overlapEnd = Math.min(o.start + o.minutes, targetPlan.start + targetPlan.minutes);
      if (o.studentIds.includes(movedStudentId)) {
        conflicts.push({ studentId: movedStudentId, planId: o.id, start: overlapStart, end: overlapEnd });
      }
      if (!o.studentIds.some((sid) => targetSet.has(sid))) {
        conflicts.push({
          studentId: '',
          clinician: true,
          clinicianStudentIds: o.studentIds,
          planId: o.id,
          start: overlapStart,
          end: overlapEnd,
        });
      }
    }
  }

  const relevant = conflicts.filter((c) => {
    if (c.clinician) return true;
    return !isExistingTarget || c.studentId === movedStudentId;
  });

  return relevant.map((conflict) => {
    const kind: StudentMoveOverrideKind = conflict.clinician
      ? 'clinician-booking'
      : conflict.categoryId
        ? 'availability'
        : 'student-booking';
    const message = conflictLines(nextData, [conflict])[0] ?? 'Schedule conflict';
    return { kind, message, conflict };
  });
}

interface InternalMoveEvaluation {
  result: StudentMovePlanResult;
  nextData?: AppData;
  createdPlanId?: string;
  targetPlanId?: string;
  removedSourcePlan?: boolean;
}

function evaluateInternal(
  data: AppData,
  request: StudentMoveRequest,
  opts: StudentMoveOptions = {},
): InternalMoveEvaluation {
  const asOf = opts.asOf ?? todayISO();
  const tracker = data.settings.tracker;
  const blockers: StudentMoveBlocker[] = [];
  const { studentId, sourcePlanId, sourceDate, destination } = request;
  const targetDate = destination.kind === 'new-one-off' ? destination.date : destination.targetDate;

  const sourceDateValid = !!parseISO(sourceDate);
  if (!sourceDateValid) {
    blockers.push({ code: 'invalid-source-date', message: 'Source date is not a valid calendar date.' });
  }
  const targetDateValid = !!parseISO(targetDate);
  if (!targetDateValid) {
    blockers.push({ code: 'invalid-target-date', message: 'Target date is not a valid calendar date.' });
  }

  const student = data.students.find((s) => s.id === studentId);
  if (!student) {
    blockers.push({ code: 'unknown-student', message: 'Student no longer exists on the caseload.' });
  }

  const sourcePlan = data.plannedSessions.find((p) => p.id === sourcePlanId);
  if (!sourcePlan) {
    blockers.push({ code: 'unknown-source-plan', message: 'Source planned session no longer exists.' });
  }

  let sourceEffectiveIds: string[] = [];
  if (sourcePlan && sourceDateValid) {
    const sourceOccurs =
      (isSchoolDay(tracker, sourceDate) || sourcePlan.everyWeeks === 0) &&
      occursOn(sourcePlan, sourceDate, tracker.noSchoolWeeks, tracker.lastDay, tracker.noSchoolDays);
    if (!sourceOccurs) {
      blockers.push({ code: 'source-occurrence-missing', message: `Source session does not occur on ${sourceDate}.` });
    } else if (student) {
      sourceEffectiveIds = effectivePlanStudentIds(data, sourcePlan, sourceDate, asOf);
      if (!sourceEffectiveIds.includes(student.id)) {
        blockers.push({
          code: 'student-not-in-source',
          message: `${listName(data, student)} is not scheduled in the source session on ${sourceDate}.`,
        });
      }
    }
  }

  if (student && targetDateValid) {
    const cutoff = dismissalCutoff(data, student, asOf);
    if (cutoff && targetDate >= cutoff) {
      blockers.push({
        code: 'student-dismissed-on-target',
        message: `${listName(data, student)} is dismissed as of ${cutoff} and cannot be scheduled on ${targetDate}.`,
      });
    } else if (!canHaveSessions(student, targetDate)) {
      blockers.push({
        code: 'student-unenrolled-on-target',
        message: `${listName(data, student)} is not enrolled for sessions on ${targetDate}.`,
      });
    }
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
        message: reason
          ? `Cannot create a moved session on ${targetDate} (${reason}).`
          : `Cannot create a moved session on ${targetDate} (not a school day).`,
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
      blockers.push({ code: 'unknown-target-plan', message: 'Target planned session no longer exists.' });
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
    const raw = opts.readinessGuard({
      data,
      request,
      sourcePlan,
      targetPlan,
      targetDate,
      targetStart,
      targetMinutes,
    });
    const guardList = !raw ? [] : Array.isArray(raw) ? raw : [raw];
    const readinessBlockers: StudentMoveBlocker[] = guardList
      .filter((b): b is StudentMoveReadinessBlocker => !!b && typeof b.message === 'string')
      .map((b) => ({
        code: b.code || 'readiness-blocked',
        message: b.message,
        fromReadinessGuard: true,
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
  }

  // Build single immutable AppData transaction touching only `plannedSessions`.
  const nextPlannedSessions: PlannedSession[] = [];
  let removedSourcePlan = false;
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
      } else {
        removedSourcePlan = true;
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
    const inheritedSetting =
      destination.setting ?? effectivePlannedSetting(sourcePlan.setting, 1);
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
      notes: destination.notes ?? '',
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
    createdPlanId: createdPlan?.id,
    targetPlanId: updatedTargetPlan?.id,
    removedSourcePlan,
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
  const evaluated = evaluateInternal(data, request, opts);
  const { result, nextData, createdPlanId, targetPlanId, removedSourcePlan } = evaluated;

  if (result.status === 'blocked' || !nextData) {
    return { ...result, applied: false, data };
  }
  if (result.requiresConfirmation && !opts.allowOverrides) {
    return { ...result, applied: false, data };
  }
  return {
    ...result,
    applied: true,
    data: nextData,
    createdPlanId,
    targetPlanId,
    removedSourcePlan,
  };
}
