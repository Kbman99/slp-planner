import { parseISO } from './dates';
import { canHaveSessions, listName } from './people';
import { dismissalCutoff, occursOn, type Conflict } from './schedule';
import { isSchoolDay } from './schoolDays';
import type { AppData, ISODate, PlannedSession, PlannedSessionParticipantException, Student } from './types';

/**
 * How a move engine words a confirmable schedule conflict. 'timed-commitment' is a timed IEP meeting or eval assessment
 * holding the clinician's time (see `conflict.commitment`, whose `tentative` flag marks a Tentative ARD).
 */
export type MoveOverrideKind = 'availability' | 'student-booking' | 'clinician-booking' | 'timed-commitment';

export function moveOverrideKind(conflict: Conflict): MoveOverrideKind {
  if (conflict.commitment) return 'timed-commitment';
  if (conflict.clinician) return 'clinician-booking';
  return conflict.categoryId ? 'availability' : 'student-booking';
}

/** PII-free override summary for availability previews. */
export interface MoveOverrideSummary {
  kind: string;
  categoryId?: string;
  /** For 'timed-commitment': which kind of record holds the time. */
  commitmentKind?: 'meeting' | 'assessment';
  /** For 'timed-commitment': a Tentative ARD. */
  tentative?: boolean;
}

/** Shared by the student and whole-occurrence candidate evaluators so both previews read commitments the same way. */
export function mapMoveOverride(ov: { kind: string; conflict: Conflict }): MoveOverrideSummary {
  const out: MoveOverrideSummary = { kind: ov.kind, categoryId: ov.conflict.categoryId };
  if (ov.conflict.commitment) {
    out.commitmentKind = ov.conflict.commitment.kind;
    out.tentative = ov.conflict.commitment.tentative;
  }
  return out;
}

/** Shared candidate-evaluation mapper for drag availability previews. */
export function mapMoveEvaluationForDrag(result: {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  blockers: readonly { code: string }[];
  overrides: readonly { kind: string; conflict: Conflict }[];
}): {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  blockers: { code: string }[];
  overrides: MoveOverrideSummary[];
} {
  return {
    status: result.status,
    blockers: result.blockers.map((b) => ({ code: b.code })),
    overrides: result.overrides.map(mapMoveOverride),
  };
}

export interface MoveBaseBlocker {
  code:
    | 'invalid-source-date'
    | 'invalid-target-date'
    | 'unknown-source-plan'
    | 'source-occurrence-missing'
    | 'student-dismissed-on-target'
    | 'student-unenrolled-on-target';
  message: string;
}

/** Validate source/target dates, source plan existence, and source occurrence on `sourceDate`. */
export function validateMoveSourceAndDates(
  data: AppData,
  sourcePlanId: string,
  sourceDate: ISODate,
  targetDate: ISODate,
): {
  blockers: MoveBaseBlocker[];
  sourcePlan: PlannedSession | undefined;
  sourceDateValid: boolean;
  targetDateValid: boolean;
  sourceOccurs: boolean;
} {
  const tracker = data.settings.tracker;
  const blockers: MoveBaseBlocker[] = [];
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
  let sourceOccurs = false;
  if (sourcePlan && sourceDateValid) {
    sourceOccurs =
      (isSchoolDay(tracker, sourceDate) || sourcePlan.everyWeeks === 0) &&
      occursOn(sourcePlan, sourceDate, tracker.noSchoolWeeks, tracker.lastDay, tracker.noSchoolDays);
    if (!sourceOccurs) {
      blockers.push({ code: 'source-occurrence-missing', message: `Source session does not occur on ${sourceDate}.` });
    }
  }
  return { blockers, sourcePlan, sourceDateValid, targetDateValid, sourceOccurs };
}

/** Dismissal/enrollment blocker for a student on `targetDate`, or null when eligible. */
export function targetEligibilityBlocker(
  data: Pick<AppData, 'dismissals' | 'students'>,
  student: Student,
  targetDate: ISODate,
  asOf: ISODate,
): MoveBaseBlocker | null {
  const cutoff = dismissalCutoff(data, student, asOf);
  if (cutoff && targetDate >= cutoff) {
    return {
      code: 'student-dismissed-on-target',
      message: `${listName(data as AppData, student)} is dismissed as of ${cutoff} and cannot be scheduled on ${targetDate}.`,
    };
  }
  if (!canHaveSessions(student, targetDate)) {
    return {
      code: 'student-unenrolled-on-target',
      message: `${listName(data as AppData, student)} is not enrolled for sessions on ${targetDate}.`,
    };
  }
  return null;
}

/**
 * Commit a move inside a `store.setData` AppData transaction, re-running evaluation against
 * the latest AppData snapshot inside the transaction.
 */
export function commitMoveWithStore<TPreview, TApply extends TPreview & { applied: boolean; data: AppData }>(
  setData: (fn: (d: AppData) => AppData, undoLabel?: string) => boolean,
  currentData: AppData,
  evaluate: (d: AppData) => TPreview,
  apply: (d: AppData) => TApply,
  buildUndoLabel: (d: AppData, preview: TPreview) => string,
): TApply {
  const preview = evaluate(currentData);
  const undoLabel = buildUndoLabel(currentData, preview);
  let committed: TApply | null = null;

  setData((latestData) => {
    const res = apply(latestData);
    committed = res;
    return res.applied ? res.data : latestData;
  }, undoLabel);

  return (
    committed ??
    ({
      ...preview,
      applied: false,
      data: currentData,
    } as TApply)
  );
}

export function normalizeException(
  ex: PlannedSessionParticipantException,
): PlannedSessionParticipantException | null {
  const add = ex.add?.length ? Array.from(new Set(ex.add)) : undefined;
  const remove = ex.remove?.length ? Array.from(new Set(ex.remove)) : undefined;
  const vacated = ex.vacated ? true : undefined;
  if (!add && !remove && !vacated) return null;
  const out: PlannedSessionParticipantException = {};
  if (vacated) out.vacated = true;
  if (add) out.add = add;
  if (remove) out.remove = remove;
  return out;
}

export function setDateException(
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

export function isValidClockRange(start: number, minutes: number): boolean {
  return (
    Number.isInteger(start) &&
    Number.isInteger(minutes) &&
    start >= 0 &&
    start < 24 * 60 &&
    minutes > 0 &&
    start + minutes <= 24 * 60
  );
}

export function restoreFocusElement(target: HTMLElement | null | undefined) {
  if (!target || !target.isConnected) return;
  queueMicrotask(() => {
    if (target.isConnected) target.focus();
  });
}
