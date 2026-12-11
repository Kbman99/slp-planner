// Pure exact-date whole-occurrence move rules and immutable AppData transaction builder.
// Moves affect only the concrete scheduled source occurrence — never the recurring template,
// and never mutate existing SessionLogs or SessionDrafts.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { fmtDowMD, parseISO, todayISO } from './dates';
import { uid } from './defaults';
import { canHaveSessions, listName, listShortName } from './people';
import {
  conflictLines,
  dismissalCutoff,
  effectivePlanStudentIds,
  fmtClock,
  occursOn,
  planConflicts,
  plansOn,
  weekdayOf,
  type Conflict,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import { liveDrafts, normalizePlannedOccurrence, samePlannedOccurrence } from './sessionDraft';
import type { AppData, ISODate, PlannedSession, PlannedSessionParticipantException } from './types';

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
  /** Optional explicit setting override; defaults to preserving the source setting. */
  setting?: string;
  /** Optional explicit notes override; defaults to preserving the source notes. */
  notes?: string;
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

export interface OccurrenceMoveReadinessContext {
  data: AppData;
  request: OccurrenceMoveRequest;
  sourcePlan: PlannedSession;
  participantIds: string[];
  targetDate: ISODate;
  targetStart: number;
  targetMinutes: number;
}

/**
 * Optional caller-supplied readiness guard run after built-in exact-occurrence log/draft checks
 * and before applying a whole-occurrence move.
 */
export type OccurrenceMoveReadinessGuard = (
  context: OccurrenceMoveReadinessContext,
) => readonly OccurrenceMoveReadinessBlocker[] | OccurrenceMoveReadinessBlocker | null | undefined;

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
  /** Optional extra readiness guard composed after built-in exact-occurrence log/draft checks. */
  readinessGuard?: OccurrenceMoveReadinessGuard;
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
  | 'no-op'
  | 'readiness-blocked';

export interface OccurrenceMoveBlocker {
  code: OccurrenceMoveBlockCode | (string & {});
  message: string;
  /** Affected student ID when a specific member fails target eligibility/dismissal checks. */
  studentId?: string;
  /** Blocking record kind when blocked by an exact-occurrence saved log or active draft. */
  recordKind?: 'log' | 'draft';
  /** Blocking record ID when blocked by an exact-occurrence saved log or active draft. */
  recordId?: string;
  /** True when produced by a caller-supplied readinessGuard rather than built-in validation. */
  fromReadinessGuard?: boolean;
}

export type OccurrenceMoveOverrideKind = 'availability' | 'student-booking' | 'clinician-booking';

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
  /** True when moving a repeating occurrence creates a new dated one-off plan. */
  isNewOneOff: boolean;
  /** True when moving an existing dated one-off updates that plan record in place. */
  movedInPlace: boolean;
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
  /** New one-off plan ID when splitting a repeating occurrence; undefined when moved in place. */
  createdPlanId?: string;
  /** Resulting target plan ID (either the updated in-place one-off ID or the newly created one-off ID). */
  targetPlanId?: string;
  /** True when an existing single dated one-off moved in place keeping its plan ID. */
  movedInPlace?: boolean;
}

export interface OccurrenceMoveCommitResult extends OccurrenceMoveApplyResult {
  undoLabel?: string;
}

/** Combine multiple optional occurrence readiness guards into a single composable guard. */
export function composeOccurrenceReadinessGuards(
  ...guards: readonly (OccurrenceMoveReadinessGuard | null | undefined)[]
): OccurrenceMoveReadinessGuard {
  const active = guards.filter((g): g is OccurrenceMoveReadinessGuard => typeof g === 'function');
  return (ctx) => {
    const out: OccurrenceMoveReadinessBlocker[] = [];
    for (const guard of active) {
      const res = guard(ctx);
      if (!res) continue;
      if (Array.isArray(res)) {
        for (const item of res) if (item) out.push(item);
      } else {
        out.push(res as OccurrenceMoveReadinessBlocker);
      }
    }
    return out;
  };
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
 * Exclude all template participants (including legacy/pending/dismissed template members)
 * and clear any single-date additions on `iso` for a repeating plan, without altering the
 * recurring template or other dates.
 */
function vacateRepeatingOccurrence(plan: PlannedSession, iso: ISODate): PlannedSession {
  const removeIds = Array.from(new Set(plan.studentIds.filter(Boolean)));
  const nextEx = normalizeException({ remove: removeIds });
  return setDateException(plan, iso, nextEx);
}

/**
 * Resolve the effective setting for a moved occurrence's participant count.
 * Preserves non-Group/Individual settings (e.g. 'Push-In', 'Evaluation', custom, or ''),
 * and aligns 'Group'/'Individual' with the effective participant count (1 -> 'Individual', 2+ -> 'Group').
 *
 * NOTE: After the sibling branch introducing a shared effective-setting helper merges,
 * this helper can be replaced directly with that shared helper.
 */
function resolveOccurrenceSetting(sourceSetting: string, participantCount: number, explicitSetting?: string): string {
  if (explicitSetting !== undefined) return explicitSetting;
  if (sourceSetting === 'Group' && participantCount === 1) return 'Individual';
  if (sourceSetting === 'Individual' && participantCount > 1) return 'Group';
  return sourceSetting;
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

function collectOccurrenceOverrides(
  nextData: AppData,
  targetPlan: PlannedSession,
  targetDate: ISODate,
  asOf: ISODate,
): OccurrenceMoveOverride[] {
  const wd = weekdayOf(targetDate);
  let conflicts: Conflict[];
  if (wd) {
    conflicts = planConflicts(nextData, targetPlan, wd, targetDate, asOf);
  } else {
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
      let shared = false;
      for (const sid of targetParticipants) {
        if (o.studentIds.includes(sid)) {
          shared = true;
          conflicts.push({ studentId: sid, planId: o.id, start: overlapStart, end: overlapEnd });
        }
      }
      if (!shared && !o.studentIds.some((sid) => targetSet.has(sid))) {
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

  return conflicts.map((conflict) => {
    const kind: OccurrenceMoveOverrideKind = conflict.clinician
      ? 'clinician-booking'
      : conflict.categoryId
        ? 'availability'
        : 'student-booking';
    const message = conflictLines(nextData, [conflict])[0] ?? 'Schedule conflict';
    return { kind, message, conflict };
  });
}

interface InternalOccurrenceMoveEvaluation {
  result: OccurrenceMovePlanResult;
  nextData?: AppData;
  createdPlanId?: string;
  targetPlanId?: string;
  movedInPlace?: boolean;
}

function evaluateInternal(
  data: AppData,
  request: OccurrenceMoveRequest,
  opts: OccurrenceMoveOptions = {},
): InternalOccurrenceMoveEvaluation {
  const asOf = opts.asOf ?? todayISO();
  const tracker = data.settings.tracker;
  const blockers: OccurrenceMoveBlocker[] = [];
  const { sourcePlanId, sourceDate, destination } = request;
  const targetDate = destination.date;

  const sourceDateValid = !!parseISO(sourceDate);
  if (!sourceDateValid) {
    blockers.push({ code: 'invalid-source-date', message: 'Source date is not a valid calendar date.' });
  }
  const targetDateValid = !!parseISO(targetDate);
  if (!targetDateValid) {
    blockers.push({ code: 'invalid-target-date', message: 'Target date is not a valid calendar date.' });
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
    } else {
      sourceEffectiveIds = effectivePlanStudentIds(data, sourcePlan, sourceDate, asOf);
      if (sourceEffectiveIds.length === 0) {
        blockers.push({
          code: 'source-has-no-eligible-participants',
          message: `Source session on ${sourceDate} has no eligible students.`,
        });
      }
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
      message: reason
        ? `Cannot move session to ${targetDate} (${reason}).`
        : `Cannot move session to ${targetDate} (not a school day).`,
    });
  }

  if (targetDateValid && sourceEffectiveIds.length > 0) {
    const studentsById = new Map(data.students.map((s) => [s.id, s]));
    for (const sid of sourceEffectiveIds) {
      const student = studentsById.get(sid);
      if (!student) continue;
      const cutoff = dismissalCutoff(data, student, asOf);
      if (cutoff && targetDate >= cutoff) {
        blockers.push({
          code: 'student-dismissed-on-target',
          studentId: student.id,
          message: `${listName(data, student)} is dismissed as of ${cutoff} and cannot be scheduled on ${targetDate}.`,
        });
      } else if (!canHaveSessions(student, targetDate)) {
        blockers.push({
          code: 'student-unenrolled-on-target',
          studentId: student.id,
          message: `${listName(data, student)} is not enrolled for sessions on ${targetDate}.`,
        });
      }
    }
  }

  const resolvedSetting = sourcePlan
    ? resolveOccurrenceSetting(sourcePlan.setting, sourceEffectiveIds.length, destination.setting)
    : (destination.setting ?? '');
  const resolvedNotes = destination.notes ?? sourcePlan?.notes ?? '';

  if (
    sourcePlan &&
    sourceDateValid &&
    targetDateValid &&
    targetDate === sourceDate &&
    targetStart === sourcePlan.start &&
    targetMinutes === sourcePlan.minutes &&
    (destination.setting === undefined || destination.setting === sourcePlan.setting) &&
    (destination.notes === undefined || destination.notes === sourcePlan.notes)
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

  const isOneOff = sourcePlan.everyWeeks === 0;
  const target: OccurrenceMoveTargetSummary = {
    date: targetDate,
    start: targetStart,
    minutes: targetMinutes,
    planId: isOneOff ? sourcePlan.id : undefined,
    participantIds: [...sourceEffectiveIds],
    setting: resolvedSetting,
    notes: resolvedNotes,
    isNewOneOff: !isOneOff,
    movedInPlace: isOneOff,
  };

  // Built-in exact-occurrence readiness check: any linked saved log or active draft blocks whole-occurrence move.
  const builtInReadiness = checkSourceOccurrenceReadiness(data, { sourcePlanId, sourceDate });
  const readinessBlockers: OccurrenceMoveBlocker[] = builtInReadiness.blockers.map((b) => ({
    code: b.code,
    message: b.message,
    recordKind: b.recordKind,
    recordId: b.recordId,
  }));

  if (opts.readinessGuard) {
    const raw = opts.readinessGuard({
      data,
      request,
      sourcePlan,
      participantIds: [...sourceEffectiveIds],
      targetDate,
      targetStart,
      targetMinutes,
    });
    const guardList = !raw ? [] : Array.isArray(raw) ? raw : [raw];
    for (const b of guardList) {
      if (!b || typeof b.message !== 'string') continue;
      readinessBlockers.push({
        code: b.code || 'readiness-blocked',
        message: b.message,
        recordKind: b.recordKind,
        recordId: b.recordId,
        fromReadinessGuard: true,
      });
    }
  }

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
    createdPlanId: createdPlan?.id,
    targetPlanId: evaluatedTargetPlan.id,
    movedInPlace: isOneOff,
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
  const evaluated = evaluateInternal(data, request, opts);
  const { result, nextData, createdPlanId, targetPlanId, movedInPlace } = evaluated;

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
    movedInPlace,
  };
}

function participantSummaryLabel(data: AppData, participantIds: readonly string[]): string {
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
export function buildOccurrenceMoveUndoLabel(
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
): OccurrenceMoveCommitResult {
  const preview = evaluateOccurrenceMove(currentData, request, opts);
  const undoLabel = buildOccurrenceMoveUndoLabel(currentData, request, preview);
  let committed: OccurrenceMoveCommitResult | null = null;

  setData((latestData) => {
    const res = applyOccurrenceMove(latestData, request, opts);
    committed = {
      ...res,
      undoLabel: res.applied ? buildOccurrenceMoveUndoLabel(latestData, request, res) : undefined,
    };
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
