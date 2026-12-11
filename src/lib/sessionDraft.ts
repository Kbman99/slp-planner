import { emptyGoalScore } from './defaults';
import { todayISO } from './dates';
import { plansOn } from './schedule';
import type {
  AppData,
  Goal,
  GoalScore,
  ObjectiveScore,
  PlannedSession,
  SessionDraft,
  SessionDraftBody as Draft,
  SessionDraftEntry as Entry,
  SessionLog,
} from './types';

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
  /** Default setting for a new session (e.g. from a planned row). */
  setting?: string;
  /** Default minutes for a new session (e.g. from a planned row). */
  minutes?: number | null;
  /** Pick up this unfinished session. */
  draftId?: string;
}

/** Default setting and minutes derived from a planned session (plan notes are intentionally excluded). */
export function plannedSessionDefaults(
  plan: Pick<PlannedSession, 'setting' | 'minutes'>,
  studentCount: number,
  fallbackMinutes: number | null,
): { setting: string; minutes: number | null } {
  const savedSetting = typeof plan.setting === 'string' ? plan.setting.trim() : '';
  const setting = savedSetting || (studentCount > 1 ? 'Group' : 'Individual');
  const minutes =
    typeof plan.minutes === 'number' && Number.isFinite(plan.minutes) && plan.minutes > 0
      ? plan.minutes
      : fallbackMinutes;
  return { setting, minutes };
}

/** Students with a session logged on `date`, whatever their attendance. */
export const loggedOn = (data: Pick<AppData, 'sessionLogs'>, date: string): Set<string> =>
  new Set(data.sessionLogs.filter((l) => l.date === date).map((l) => l.studentId));

/**
 * The one plan on `date` that is clearly this session: exactly these students, none of them in another plan or
 * already logged that day. Anything less certain returns null, so nothing is filled in on a guess.
 */
export function planFor(data: AppData, studentIds: string[], date: string): PlannedSession | null {
  if (!studentIds.length || !date) return null;
  const ids = new Set(studentIds);
  const theirs = plansOn(data, date).filter((p) => p.studentIds.some((id) => ids.has(id)));
  if (theirs.length !== 1) return null;
  const planned = new Set(theirs[0].studentIds);
  if (planned.size !== ids.size || studentIds.some((id) => !planned.has(id))) return null;
  const logged = loggedOn(data, date);
  return studentIds.some((id) => logged.has(id)) ? null : theirs[0];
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

/** Build an OpenRequest for starting a session from a specific dated planned row (honoring its effective participant list). */
export function plannedOpenRequest(
  plan: Pick<PlannedSession, 'studentIds' | 'setting' | 'minutes'>,
  date: string,
): OpenRequest {
  const { setting, minutes } = plannedSessionDefaults(plan, plan.studentIds.length, null);
  return {
    studentIds: [...plan.studentIds],
    date,
    setting,
    ...(minutes !== null ? { minutes } : {}),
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

/** The unfinished session a request would otherwise duplicate: same saved log, or same students on the same day. */
export function matchingDraft(data: AppData, r: OpenRequest): SessionDraft | undefined {
  const drafts = liveDrafts(data);
  if (r.logId) return drafts.find((x) => x.draft.originalIds.includes(r.logId!));
  if (!r.studentIds?.length) return undefined;
  const key = [...r.studentIds].sort().join();
  return drafts.find(
    (x) =>
      !x.draft.originalIds.length &&
      x.draft.date === (r.date ?? todayISO()) &&
      (!r.attendance || x.draft.entries.every((e) => e.attendance === r.attendance)) &&
      x.draft.entries.map((e) => e.studentId).sort().join() === key,
  );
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
    return {
      ...d,
      originalIds: d.originalIds.filter((id) => data.sessionLogs.some((l) => l.id === id)),
      // Goals, objectives or the student may have changed since the draft was left.
      entries: d.entries
        .filter((e) => ids.has(e.studentId))
        .map((e) => ({ ...e, goals: syncGoals(data, e.goals, e.studentId, d.date) })),
    };
  }
  const existing = req.logId ? data.sessionLogs.find((l) => l.id === req.logId) : undefined;
  if (existing) {
    const logs = existing.groupId ? data.sessionLogs.filter((l) => l.groupId === existing.groupId) : [existing];
    return {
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
  }
  const date = req.date ?? todayISO();
  const ids = req.studentIds ?? [];
  // A makeup stands in for a session missed another day, not for this day's plan.
  const plan = req.setting === undefined && (req.attendance ?? 'Present') === 'Present' ? planFor(data, ids, date) : null;
  const start = startingDefaults(data, ids, plan);
  const plannedMinutes =
    typeof req.minutes === 'number' && Number.isFinite(req.minutes) && req.minutes > 0 ? req.minutes : null;
  return {
    groupId: '',
    date,
    setting: req.setting ?? start.setting,
    minutes: plannedMinutes ?? start.minutes,
    groupNotes: '',
    originalIds: [],
    entries: ids.map((id) => newEntry(data, id, date, req.attendance)),
  };
}
