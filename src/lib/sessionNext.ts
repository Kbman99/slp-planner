import { parseISO, today } from './dates';
import { plansOn } from './schedule';
import { liveDrafts, loggedOn, plannedOpenRequest, type OpenRequest } from './sessionDraft';
import { computeTracker, type ToSee } from './tracker';
import type { AppData, PlannedSession, SessionDraftBody } from './types';

/** Students still to see in the week of a session's date (this week when it has no date). */
export const stillToSee = (data: AppData, date: string): ToSee[] => computeTracker(data, parseISO(date) ?? today()).toSee;

/**
 * Who is next when nothing is left on the day's schedule: the next student still to see after the ones in this session, wrapping round.
 * Keeps the session's date, so catching up on Monday's sessions doesn't log the second one as today.
 */
export function nextSession(toSee: ToSee[], d: Pick<SessionDraftBody, 'date' | 'entries'>): { studentId: string; date: string } | null {
  const here = new Set(d.entries.map((e) => e.studentId));
  const last = toSee.reduce((at, t, i) => (here.has(t.studentId) ? i : at), -1);
  const next = [...toSee.slice(last + 1), ...toSee.slice(0, last + 1)].find((t) => !here.has(t.studentId));
  return next ? { studentId: next.studentId, date: d.date } : null;
}

const endOf = (p: PlannedSession) => p.start + Math.max(p.minutes, 1);

/**
 * What "Save & next" opens: the day's next planned session still to log (by time, wrapping round), else the next
 * student still to see that week. Nobody already logged that day, in this session, or in another unfinished session
 * is opened again, and plans that clash with each other are left for the user to pick.
 * `draftId` is this session's own draft.
 */
export function nextUp(
  data: AppData,
  toSee: ToSee[],
  d: Pick<SessionDraftBody, 'date' | 'entries'>,
  draftId?: string,
): { req: OpenRequest; plan: PlannedSession | null } | null {
  if (!d.date) return null;
  const here = new Set(d.entries.map((e) => e.studentId));
  const logged = loggedOn(data, d.date);
  const drafts = liveDrafts(data)
    .filter((x) => x.id !== draftId && !x.draft.originalIds.length && x.draft.date === d.date)
    .map((x) => x.draft.entries.map((e) => e.studentId));
  /** Free to open: an unfinished session with exactly these students is fine, since opening them resumes it. */
  const free = (ids: string[]) =>
    ids.every((id) => !here.has(id) && !logged.has(id)) &&
    drafts.every((x) => !x.some((id) => ids.includes(id)) || (x.length === ids.length && x.every((id) => ids.includes(id))));

  const plans = plansOn(data, d.date);
  const open = plans.filter((p) => free(p.studentIds));
  const clear = new Set(open.filter((p) => !open.some((o) => o !== p && o.start < endOf(p) && p.start < endOf(o))));
  const exact = plans.findIndex((p) => p.studentIds.length === here.size && p.studentIds.every((id) => here.has(id)));
  const at = exact >= 0 ? exact : plans.findIndex((p) => p.studentIds.some((id) => here.has(id)));
  const plan = [...plans.slice(at + 1), ...plans.slice(0, at + 1)].find((p) => clear.has(p));
  if (plan) return { req: plannedOpenRequest(plan, d.date), plan };

  const next = nextSession(toSee.filter((t) => here.has(t.studentId) || free([t.studentId])), d);
  return next && { req: { studentIds: [next.studentId], date: next.date }, plan: null };
}
