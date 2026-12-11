import { parseISO, today } from './dates';
import { plansOn } from './schedule';
import {
  liveDrafts,
  loggedPlannedOccurrenceKeys,
  normalizePlannedOccurrence,
  plannedOccurrenceKey,
  plannedOpenRequest,
  unlinkedNonMakeupLoggedOn,
  type OpenRequest,
} from './sessionDraft';
import { computeTracker, type ToSee } from './tracker';
import type { AppData, PlannedSession, SessionDraftBody } from './types';

/** Students still to see in the week of a session's date (this week when it has no date). */
export const stillToSee = (data: AppData, date: string): ToSee[] => computeTracker(data, parseISO(date) ?? today()).toSee;

type NextDraftInput = Pick<SessionDraftBody, 'date' | 'plannedOccurrence'> & {
  entries: { studentId: string; attendance?: string }[];
};

/**
 * Who is next when nothing is left on the day's schedule: the next student still to see after the ones in this session, wrapping round.
 * Keeps the session's date, so catching up on Monday's sessions doesn't log the second one as today.
 */
export function nextSession(toSee: ToSee[], d: Pick<NextDraftInput, 'date' | 'entries'>): { studentId: string; date: string } | null {
  const here = new Set(d.entries.map((e) => e.studentId));
  const last = toSee.reduce((at, t, i) => (here.has(t.studentId) ? i : at), -1);
  const next = [...toSee.slice(last + 1), ...toSee.slice(0, last + 1)].find((t) => !here.has(t.studentId));
  return next ? { studentId: next.studentId, date: d.date } : null;
}

const endOf = (p: PlannedSession) => p.start + Math.max(p.minutes, 1);

/**
 * What "Save & next" opens: the day's next planned session still to log (by time, wrapping round), else the next
 * student still to see that week.
 * - Explicit planned occurrences (`planId` + original occurrence date) are tracked individually so two same-day plans
 *   for the same student/time, edited service dates, or partial/mixed groups never conflate completion or skip plans.
 * - Same-day makeups never mark a planned occurrence complete or block it from being offered.
 * - Unfinished sessions for the exact same planned occurrence (or unambiguous legacy draft) can be resumed;
 *   other clashing open plans are left for the user to pick.
 * `draftId` is this session's own draft.
 */
export function nextUp(
  data: AppData,
  toSee: ToSee[],
  d: NextDraftInput,
  draftId?: string,
): { req: OpenRequest; plan: PlannedSession | null } | null {
  if (!d.date) return null;
  const plans = plansOn(data, d.date);
  const planCountByStudent = new Map<string, number>();
  for (const p of plans) {
    for (const id of p.studentIds) planCountByStudent.set(id, (planCountByStudent.get(id) ?? 0) + 1);
  }

  const currentRef = normalizePlannedOccurrence(d.plannedOccurrence);
  const currentKey = currentRef ? plannedOccurrenceKey(currentRef) : '';
  const loggedKeys = loggedPlannedOccurrenceKeys(data);
  const unlinkedLogged = unlinkedNonMakeupLoggedOn(data, d.date);
  const hereAll = new Set(d.entries.map((e) => e.studentId));
  const hereNonMakeup = new Set(d.entries.filter((e) => e.attendance !== 'Makeup').map((e) => e.studentId));

  const otherDrafts = liveDrafts(data).filter((x) => x.id !== draftId && !x.draft.originalIds.length);

  /** Whether planned occurrence `(p, d.date)` is still open to offer next. */
  const planFree = (p: PlannedSession): boolean => {
    const pRef = { planId: p.id, date: d.date };
    const pKey = plannedOccurrenceKey(pRef);
    if (currentKey && currentKey === pKey) return false;
    if (loggedKeys.has(pKey)) return false;

    for (const id of p.studentIds) {
      if (planCountByStudent.get(id) === 1) {
        if (unlinkedLogged.has(id)) return false;
        if (!currentRef && hereNonMakeup.has(id)) return false;
      }
    }

    for (const x of otherDrafts) {
      const xRef = normalizePlannedOccurrence(x.draft.plannedOccurrence);
      if (xRef) {
        // Explicit planned drafts never block a different planned occurrence, and this plan's own draft is resumable.
        continue;
      }
      if (x.draft.date !== d.date) continue;
      const xNonMakeup = x.draft.entries.filter((e) => e.attendance !== 'Makeup').map((e) => e.studentId);
      if (!xNonMakeup.length) continue;
      const exactLegacyMatch =
        x.draft.entries.length === p.studentIds.length &&
        xNonMakeup.length === p.studentIds.length &&
        p.studentIds.every((id) => xNonMakeup.includes(id)) &&
        p.studentIds.every((id) => planCountByStudent.get(id) === 1);
      if (exactLegacyMatch) continue;
      if (p.studentIds.some((id) => planCountByStudent.get(id) === 1 && xNonMakeup.includes(id))) return false;
    }

    return true;
  };

  const open = plans.filter(planFree);
  const clear = new Set(open.filter((p) => !open.some((o) => o !== p && o.start < endOf(p) && p.start < endOf(o))));
  const byPlan = currentRef && currentRef.date === d.date ? plans.findIndex((p) => p.id === currentRef.planId) : -1;
  const exact =
    byPlan >= 0
      ? byPlan
      : plans.findIndex((p) => p.studentIds.length === hereNonMakeup.size && p.studentIds.every((id) => hereNonMakeup.has(id)));
  const at = exact >= 0 ? exact : plans.findIndex((p) => p.studentIds.some((id) => hereNonMakeup.has(id)));
  const plan = [...plans.slice(at + 1), ...plans.slice(0, at + 1)].find((p) => clear.has(p));
  if (plan) return { req: plannedOpenRequest(plan, d.date), plan };

  const loggedNonMakeup = new Set(
    data.sessionLogs.filter((l) => l.date === d.date && l.attendance !== 'Makeup').map((l) => l.studentId),
  );
  const otherUnlinkedDraftStudents = otherDrafts
    .filter((x) => !normalizePlannedOccurrence(x.draft.plannedOccurrence) && x.draft.date === d.date)
    .map((x) => x.draft.entries.filter((e) => e.attendance !== 'Makeup').map((e) => e.studentId))
    .filter((ids) => ids.length > 0);
  const studentFree = (id: string) =>
    !hereAll.has(id) &&
    !loggedNonMakeup.has(id) &&
    otherUnlinkedDraftStudents.every((x) => !x.includes(id) || (x.length === 1 && x[0] === id));

  const next = nextSession(toSee.filter((t) => hereAll.has(t.studentId) || studentFree(t.studentId)), d);
  return next && { req: { studentIds: [next.studentId], date: next.date }, plan: null };
}
