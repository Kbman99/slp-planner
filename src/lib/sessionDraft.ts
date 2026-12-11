import { emptyGoalScore, normalizePlannedOccurrence, normalizeStartMinute } from './defaults';
import { todayISO } from './dates';
import { plansOn } from './schedule';
import { effectivePlannedSetting } from './sessionSetting';
import type {
  AppData,
  Goal,
  GoalScore,
  ObjectiveScore,
  PlannedOccurrenceRef,
  PlannedSession,
  SessionDraft,
  SessionDraftBody as Draft,
  SessionDraftEntry as Entry,
  SessionLog,
} from './types';

export { normalizePlannedOccurrence, normalizeStartMinute };

/** How a session being logged starts: what was asked for, the unfinished session it would duplicate, and its first contents. */

export interface OpenRequest {
  /** Students to start a new session with. */
  studentIds?: string[];
  /** Attendance for those students (default Present), e.g. 'Makeup'. */
  attendance?: string;
  /** Edit an existing session (and the rest of its group). */
  logId?: string;
  /** Date for a new session (ISO); default today. */
  date?: string;
  /** Optional local start time in minutes after midnight (0–1439) for a new session. */
  startMinute?: number | null;
  /** Default setting for a new session (e.g. from a planned row). */
  setting?: string;
  /** Default minutes for a new session (e.g. from a planned row). */
  minutes?: number | null;
  /** Explicit planned occurrence ref (plan ID + original scheduled date + optional start snapshot). */
  plannedOccurrence?: PlannedOccurrenceRef | null;
  /** Pick up this unfinished session. */
  draftId?: string;
}

/** Stable lookup key for a planned occurrence: plan ID + original occurrence date. */
export const plannedOccurrenceKey = (ref: Pick<PlannedOccurrenceRef, 'planId' | 'date'>): string =>
  `${ref.planId}\0${ref.date}`;

/** True when two refs identify the same planned occurrence (same plan ID and original occurrence date). */
export function samePlannedOccurrence(
  a: PlannedOccurrenceRef | null | undefined,
  b: PlannedOccurrenceRef | null | undefined,
): boolean {
  const na = normalizePlannedOccurrence(a);
  const nb = normalizePlannedOccurrence(b);
  return Boolean(na && nb && na.planId === nb.planId && na.date === nb.date);
}

/** Build an explicit PlannedOccurrenceRef for a scheduled plan on `date`. */
export function plannedOccurrenceRef(
  plan: Pick<PlannedSession, 'id'> & Partial<Pick<PlannedSession, 'start'>>,
  date: string,
): PlannedOccurrenceRef | null {
  return normalizePlannedOccurrence({ planId: plan.id, date, start: plan.start });
}

/** Default setting and minutes derived from a planned session (plan notes are intentionally excluded). */
export function plannedSessionDefaults(
  plan: Pick<PlannedSession, 'setting' | 'minutes'>,
  studentCount: number,
  fallbackMinutes: number | null,
): { setting: string; minutes: number | null } {
  const setting = effectivePlannedSetting(plan.setting, studentCount);
  const minutes =
    typeof plan.minutes === 'number' && Number.isFinite(plan.minutes) && plan.minutes > 0
      ? plan.minutes
      : fallbackMinutes;
  return { setting, minutes };
}

/** Students with a session logged on `date`, whatever their attendance. */
export const loggedOn = (data: Pick<AppData, 'sessionLogs'>, date: string): Set<string> =>
  new Set(data.sessionLogs.filter((l) => l.date === date).map((l) => l.studentId));

/** Explicit planned occurrence keys already fulfilled by saved session logs (regardless of edited actual service date). */
export function loggedPlannedOccurrenceKeys(data: Pick<AppData, 'sessionLogs'>): Set<string> {
  const keys = new Set<string>();
  for (const l of data.sessionLogs) {
    const ref = normalizePlannedOccurrence(l.plannedOccurrence);
    if (ref) keys.add(plannedOccurrenceKey(ref));
  }
  return keys;
}

/** Students with an unlinked (legacy/ad-hoc) non-makeup log on `date`. */
export function unlinkedNonMakeupLoggedOn(data: Pick<AppData, 'sessionLogs'>, date: string): Set<string> {
  const ids = new Set<string>();
  for (const l of data.sessionLogs) {
    if (l.date === date && l.attendance !== 'Makeup' && !normalizePlannedOccurrence(l.plannedOccurrence)) {
      ids.add(l.studentId);
    }
  }
  return ids;
}

/**
 * True when a specific planned occurrence `(plan, date)` is already logged:
 * - Always true when a saved log explicitly references `(plan.id, date)` (even if its actual service date was edited).
 * - For legacy/unlinked logs (no `plannedOccurrence`): only non-makeup logs on `date` for a student who belongs
 *   exclusively to this plan on `date`, so same-day makeups and multiple same-day plans never conflate completion.
 */
export function isPlannedOccurrenceLogged(
  data: AppData,
  plan: Pick<PlannedSession, 'id' | 'studentIds'>,
  date: string,
  plansOnDate?: readonly PlannedSession[],
): boolean {
  if (!date || !plan.id) return false;
  const target = normalizePlannedOccurrence({ planId: plan.id, date });
  if (target && data.sessionLogs.some((l) => samePlannedOccurrence(l.plannedOccurrence, target))) {
    return true;
  }
  const unlinked = unlinkedNonMakeupLoggedOn(data, date);
  if (!unlinked.size) return false;
  const plans = plansOnDate ?? plansOn(data, date);
  const counts = new Map<string, number>();
  for (const p of plans) {
    for (const id of p.studentIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const hasSelf = plans.some((p) => p.id === plan.id);
  const uniqueCount = hasSelf ? 1 : 0;
  return plan.studentIds.some((id) => (counts.get(id) ?? 0) === uniqueCount && unlinked.has(id));
}

/**
 * The one plan on `date` that is clearly this session: exactly these students, none of them in another plan or
 * already logged for that occurrence. Anything less certain returns null, so nothing is filled in on a guess.
 */
export function planFor(data: AppData, studentIds: string[], date: string): PlannedSession | null {
  if (!studentIds.length || !date) return null;
  const ids = new Set(studentIds);
  const plans = plansOn(data, date);
  const theirs = plans.filter((p) => p.studentIds.some((id) => ids.has(id)));
  if (theirs.length !== 1) return null;
  const planned = new Set(theirs[0].studentIds);
  if (planned.size !== ids.size || studentIds.some((id) => !planned.has(id))) return null;
  return isPlannedOccurrenceLogged(data, theirs[0], date, plans) ? null : theirs[0];
}

/** Setting and minutes a new session starts with: its plan's, else Group for a group and the first student's usual minutes. */
export function startingDefaults(
  data: AppData,
  studentIds: string[],
  plan: PlannedSession | null,
): { setting: string; minutes: number | null } {
  const usual = data.students.find((s) => s.id === studentIds[0])?.serviceMinutes ?? null;
  return plan ? plannedSessionDefaults(plan, studentIds.length, usual) : { setting: studentIds.length > 1 ? 'Group' : '', minutes: usual };
}

/** The setting of a student's latest one-on-one session up to `date`, to offer (never fill in) when nothing is planned. */
export function lastSetting(
  data: Pick<AppData, 'sessionLogs'>,
  studentId: string,
  date: string,
): { setting: string; date: string } | null {
  let last: SessionLog | null = null;
  for (const l of data.sessionLogs) {
    if (l.studentId !== studentId || l.groupId || !l.setting || !l.date || l.date > date) continue;
    if (!last || l.date > last.date || (l.date === last.date && l.id > last.id)) last = l;
  }
  return last && { setting: last.setting, date: last.date };
}

export interface PlannedOpenRequestOptions {
  /** Subset of students to open in the logger (e.g., remaining unlogged students in a partial group). Defaults to `plan.studentIds`. */
  studentIds?: readonly string[];
  /** Effective full occurrence participant count used for the prefilled setting. Defaults to `plan.studentIds.length`. */
  occurrenceParticipantCount?: number;
}

/**
 * Build an OpenRequest for starting a session from a specific dated planned row.
 * Uses the effective full occurrence roster count for setting defaults even when `options.studentIds`
 * opens only a partial remaining subset (so a student logging later from a group stays Group).
 */
export function plannedOpenRequest(
  plan: Pick<PlannedSession, 'studentIds' | 'setting' | 'minutes'> & Partial<Pick<PlannedSession, 'id' | 'start'>>,
  date: string,
  options?: PlannedOpenRequestOptions,
): OpenRequest {
  const openStudentIds = options?.studentIds ? [...options.studentIds] : [...plan.studentIds];
  const settingParticipantCount = options?.occurrenceParticipantCount ?? plan.studentIds.length;
  const { setting, minutes } = plannedSessionDefaults(plan, settingParticipantCount, null);
  const startMinute = normalizeStartMinute(plan.start);
  const plannedOccurrence = plan.id ? plannedOccurrenceRef({ id: plan.id, start: plan.start }, date) : null;
  return {
    studentIds: openStudentIds,
    date,
    ...(startMinute !== null ? { startMinute } : {}),
    setting,
    ...(minutes !== null ? { minutes } : {}),
    ...(plannedOccurrence ? { plannedOccurrence } : {}),
  };
}

/** Raw ids are retained so an evaluation session stays associated with the original referral. */
function draftPersonIds(data: AppData) {
  return new Set([...data.students.map((s) => s.id), ...data.initialEvals.map((e) => e.id)]);
}

/** Unfinished sessions that still have a person in the planner. */
export function liveDrafts(data: AppData): SessionDraft[] {
  const ids = draftPersonIds(data);
  return data.sessionDrafts.filter((x) => x.draft.entries.some((e) => ids.has(e.studentId)));
}

/**
 * The unfinished session a request would otherwise duplicate:
 * - Same saved log being edited (`logId`).
 * - Exact planned occurrence (`plannedOccurrence`: planId + original occurrence date), with a safe legacy fallback
 *   only when provably unambiguous (single plan for these students on that day, single matching non-makeup legacy draft).
 * - For ad-hoc / makeup requests (no `plannedOccurrence`): same students, date, attendance compatibility, and time,
 *   never conflating with an explicit planned-occurrence draft or a same-day makeup.
 */
export function matchingDraft(data: AppData, r: OpenRequest): SessionDraft | undefined {
  const drafts = liveDrafts(data);
  if (r.logId) return drafts.find((x) => x.draft.originalIds.includes(r.logId!));

  const reqRef = normalizePlannedOccurrence(r.plannedOccurrence);
  const reqStart = normalizeStartMinute(r.startMinute ?? reqRef?.start);

  if (reqRef) {
    const exact = drafts.find(
      (x) => !x.draft.originalIds.length && samePlannedOccurrence(x.draft.plannedOccurrence, reqRef),
    );
    if (exact) return exact;

    // Safe legacy draft resume: only when provably unambiguous on that occurrence date.
    if (!r.studentIds?.length || r.attendance === 'Makeup') return undefined;
    const reqIds = new Set(r.studentIds);
    const overlappingPlans = plansOn(data, reqRef.date).filter((p) => p.studentIds.some((id) => reqIds.has(id)));
    if (overlappingPlans.length > 1) return undefined;

    const key = [...r.studentIds].sort().join();
    const legacyMatches = drafts.filter((x) => {
      if (x.draft.originalIds.length || normalizePlannedOccurrence(x.draft.plannedOccurrence)) return false;
      if (x.draft.date !== reqRef.date) return false;
      if (x.draft.entries.some((e) => e.attendance === 'Makeup')) return false;
      if (r.attendance && !x.draft.entries.every((e) => e.attendance === r.attendance)) return false;
      if (x.draft.entries.map((e) => e.studentId).sort().join() !== key) return false;
      const draftStart = normalizeStartMinute(x.draft.startMinute);
      if (draftStart !== null && reqStart !== null && draftStart !== reqStart) return false;
      return true;
    });
    return legacyMatches.length === 1 ? legacyMatches[0] : undefined;
  }

  if (!r.studentIds?.length) return undefined;
  const targetDate = r.date ?? todayISO();
  const key = [...r.studentIds].sort().join();
  const wantMakeup = r.attendance === 'Makeup';
  const matches = drafts.filter((x) => {
    if (x.draft.originalIds.length || normalizePlannedOccurrence(x.draft.plannedOccurrence)) return false;
    if (x.draft.date !== targetDate) return false;
    if (x.draft.entries.map((e) => e.studentId).sort().join() !== key) return false;
    if (wantMakeup) {
      if (!x.draft.entries.every((e) => e.attendance === 'Makeup')) return false;
    } else if (r.attendance) {
      if (!x.draft.entries.every((e) => e.attendance === r.attendance)) return false;
    } else if (x.draft.entries.some((e) => e.attendance === 'Makeup')) {
      return false;
    }
    const draftStart = normalizeStartMinute(x.draft.startMinute);
    if (reqStart !== null && draftStart !== reqStart) return false;
    return true;
  });
  if (reqStart === null && matches.length > 1) return undefined;
  return matches[0];
}

/** An objective row with anything entered. */
export const hasObjectiveData = (o: ObjectiveScore) => Boolean(o.score.trim() || o.notes.trim());

/** A goal row with anything entered, on the goal itself or any of its objectives. */
export const hasData = (g: GoalScore) =>
  Boolean(
    g.score.trim() ||
      g.level ||
      g.rating ||
      g.support ||
      g.notes?.trim() ||
      g.objectives?.some(hasObjectiveData),
  );

const goalOrder = (a: Goal, b: Goal) => a.goal.localeCompare(b.goal) || a.start.localeCompare(b.start);

/** Goals offered for a student on a date: not mastered/discontinued and active that day. */
export function activeGoals(data: AppData, studentId: string, date: string): Goal[] {
  return data.goals
    .filter(
      (g) =>
        g.studentId === studentId &&
        g.status !== 'Mastered' &&
        g.status !== 'Discontinued' &&
        g.start <= date &&
        (g.end === '' || g.end >= date),
    )
    .sort(goalOrder);
}

/** Keep entered goal rows, add a blank row for every active goal not listed, drop blank rows for goals no longer active. */
export function syncGoals(data: AppData, goals: GoalScore[], studentId: string, date: string): GoalScore[] {
  const active = activeGoals(data, studentId, date);
  const activeIds = new Set(active.map((g) => g.id));
  const kept = goals.filter((g) => hasData(g) || activeIds.has(g.goalId));
  const have = new Set(kept.map((g) => g.goalId));
  return [...kept, ...active.filter((g) => !have.has(g.id)).map((g) => emptyGoalScore(g.id))];
}

/** A student's blank row in a session, with a blank score for each goal active that day. */
export function newEntry(data: AppData, studentId: string, date: string, attendance = 'Present'): Entry {
  return { logId: null, billed: false, studentId, attendance, goals: syncGoals(data, [], studentId, date), notes: '' };
}

/** First contents of the logger: the saved draft brought up to date, else the saved session (and its group) to edit, else a new one. */
export function draftFor(data: AppData, req: OpenRequest, saved: SessionDraft | undefined): Draft {
  if (saved) {
    const d = saved.draft;
    const ids = draftPersonIds(data);
    const startMinute = normalizeStartMinute(d.startMinute);
    const plannedOccurrence = normalizePlannedOccurrence(d.plannedOccurrence);
    const out: Draft = {
      groupId: d.groupId,
      date: d.date,
      setting: d.setting,
      minutes: d.minutes,
      groupNotes: d.groupNotes,
      originalIds: d.originalIds.filter((id) => data.sessionLogs.some((l) => l.id === id)),
      // Goals, objectives or the student may have changed since the draft was left.
      entries: d.entries
        .filter((e) => ids.has(e.studentId))
        .map((e) => ({ ...e, goals: syncGoals(data, e.goals, e.studentId, d.date) })),
    };
    if (startMinute !== null) out.startMinute = startMinute;
    if (plannedOccurrence) out.plannedOccurrence = plannedOccurrence;
    return out;
  }
  const existing = req.logId ? data.sessionLogs.find((l) => l.id === req.logId) : undefined;
  if (existing) {
    const logs = existing.groupId ? data.sessionLogs.filter((l) => l.groupId === existing.groupId) : [existing];
    const startMinute =
      normalizeStartMinute(existing.startMinute) ??
      logs.map((l) => normalizeStartMinute(l.startMinute)).find((m): m is number => m !== null) ??
      null;
    const plannedOccurrence =
      normalizePlannedOccurrence(existing.plannedOccurrence) ??
      logs.map((l) => normalizePlannedOccurrence(l.plannedOccurrence)).find((p): p is PlannedOccurrenceRef => p !== null) ??
      null;
    const out: Draft = {
      groupId: existing.groupId,
      date: existing.date,
      setting: existing.setting,
      minutes: existing.minutes,
      groupNotes: logs[0].groupNotes,
      originalIds: logs.map((l) => l.id),
      entries: logs.map((l) => ({
        logId: l.id,
        billed: l.billed,
        studentId: l.studentId,
        attendance: l.attendance,
        goals: syncGoals(data, l.goals, l.studentId, l.date),
        notes: l.notes,
      })),
    };
    if (startMinute !== null) out.startMinute = startMinute;
    if (plannedOccurrence) out.plannedOccurrence = plannedOccurrence;
    return out;
  }
  const date = req.date ?? todayISO();
  const ids = req.studentIds ?? [];
  const plannedOccurrence = normalizePlannedOccurrence(req.plannedOccurrence);
  const startMinute = normalizeStartMinute(req.startMinute);
  // A makeup stands in for a session missed another day, not for this day's plan.
  // Heuristic planFor defaults stay strictly distinct from an explicit plannedOccurrence.
  const plan =
    !plannedOccurrence && req.setting === undefined && (req.attendance ?? 'Present') === 'Present'
      ? planFor(data, ids, date)
      : null;
  const start = startingDefaults(data, ids, plan);
  const plannedMinutes =
    typeof req.minutes === 'number' && Number.isFinite(req.minutes) && req.minutes > 0 ? req.minutes : null;
  const out: Draft = {
    groupId: '',
    date,
    setting: req.setting ?? start.setting,
    minutes: plannedMinutes ?? start.minutes,
    groupNotes: '',
    originalIds: [],
    entries: ids.map((id) => newEntry(data, id, date, req.attendance)),
  };
  if (startMinute !== null) out.startMinute = startMinute;
  if (plannedOccurrence) out.plannedOccurrence = plannedOccurrence;
  return out;
}
