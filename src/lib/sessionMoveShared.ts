import type { Conflict } from './schedule';
import type { ISODate, PlannedSession, PlannedSessionParticipantException } from './types';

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

/** PII-free override summary for availability previews (shape of `DragMoveEvaluationOverride`). */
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

export function normalizeException(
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
