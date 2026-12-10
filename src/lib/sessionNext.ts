import { parseISO, today } from './dates';
import { computeTracker, type ToSee } from './tracker';
import type { AppData, SessionDraftBody } from './types';

/** Students still to see in the week of a session's date (this week when it has no date). */
export const stillToSee = (data: AppData, date: string): ToSee[] => computeTracker(data, parseISO(date) ?? today()).toSee;

/**
 * Who "Save & next" opens: the next student still to see after the ones in this session, wrapping round.
 * Keeps the session's date, so catching up on Monday's sessions doesn't log the second one as today.
 */
export function nextSession(toSee: ToSee[], d: Pick<SessionDraftBody, 'date' | 'entries'>): { studentId: string; date: string } | null {
  const here = new Set(d.entries.map((e) => e.studentId));
  const last = toSee.reduce((at, t, i) => (here.has(t.studentId) ? i : at), -1);
  const next = [...toSee.slice(last + 1), ...toSee.slice(0, last + 1)].find((t) => !here.has(t.studentId));
  return next ? { studentId: next.studentId, date: d.date } : null;
}
