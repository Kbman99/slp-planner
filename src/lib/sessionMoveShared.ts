import type { ISODate, PlannedSession, PlannedSessionParticipantException } from './types';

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
