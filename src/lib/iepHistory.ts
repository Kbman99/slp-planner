import { speechOnlyFields } from './caseManager';
import { fmtDate, todayISO, validISO } from './dates';
import { activeGoals } from './sessionDraft';
import { annualPlanningTarget } from './texasRules';
import type { AppData, IepMeeting, IepServices, IepSnapshot, Student } from './types';

export type IepDraft = IepServices & { start: string; end: string };

export function iepDraft(student: Student, meeting?: IepMeeting, today = todayISO()): IepDraft {
  const { serviceMinutes, sessionsPerPeriod, perPeriod, primaryEligibility, secondaryEligibility, speechOnly } = student;
  const start = validISO(meeting?.date) || today;
  const annual = meeting?.meetingType === 'Annual';
  const planned = validISO(student.annualDue);
  const previousEnd = student.ieps?.[0]?.end ?? '';
  const end = annual ? annualPlanningTarget(start)
    : planned > start ? planned : previousEnd > start ? previousEnd : annualPlanningTarget(start);
  return { start, end, serviceMinutes, sessionsPerPeriod, perPeriod, primaryEligibility,
    secondaryEligibility, speechOnly, iepSetting: student.iepSetting ?? '' };
}

export function iepError(student: Student, draft: IepDraft, today = todayISO()) {
  if (!validISO(draft.start) || !validISO(draft.end)) return 'Enter the ARD and end dates.';
  if (draft.start > today) return 'The ARD date can’t be in the future.';
  const current = student.ieps?.[0];
  if (current && draft.start <= current.start) return `Choose an ARD date after ${fmtDate(current.start)}.`;
  if (draft.end <= draft.start) return 'The end date must follow the ARD date.';
  if ([draft.serviceMinutes, draft.sessionsPerPeriod].some(n => n !== null && (!Number.isFinite(n) || n < 0)))
    return 'Use zero or more for minutes and sessions.';
  return '';
}

export function snapshotGoals(data: AppData, student: Student, start: string) {
  return {
    goalAreas: [...student.goalAreas],
    goals: activeGoals(data, student.id, start).map(({ id, goal, nickname, fullGoal, objectives }) => ({
      id, goal, nickname, fullGoal, targets: (objectives ?? []).map(o => o.text),
    })),
  };
}

// The new ARD is the handoff date. Keep an earlier end if there was a gap.
export function saveIep(data: AppData, studentId: string, draft: IepDraft, today = todayISO(), mode: 'new' | 'record' = 'new'): AppData {
  const student = data.students.find(s => s.id === studentId);
  if (!student || iepError(student, draft, today)) return data;
  const { start, end, ...services } = draft;
  const next: IepSnapshot = { ...services, start, end, ...snapshotGoals(data, student, start) };
  const [current, ...past] = student.ieps ?? [];
  // Recording the original IEP is only offered before the first snapshot.
  if (mode === 'record' && current) return data;
  const profile = mode === 'record' ? student
    : { ...student, ...services, ...speechOnlyFields(student, services.speechOnly, data.settings.userName) };
  const ieps = [next];
  if (current) ieps.push({ ...current, end: current.end < start ? current.end : start }, ...past);
  return { ...data, students: data.students.map(s => s === student ? { ...profile, ieps } : s) };
}
