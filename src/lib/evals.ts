// Due dates, checklist progress and alert counts for the IEP Meetings, Caseload Evals,
// Initial Evals and Progress Reports tabs. Pure functions of AppData + `today`.
import type {
  AppData,
  CaseloadEval,
  CaseloadEvalChecklist,
  IepChecklist,
  IepMeeting,
  InitialEval,
  Quarter,
  Settings,
  Student,
} from './types';
import { addDays, addDaysISO, parseISO, toISO } from './dates';
import { findPerson } from './people';

/** IEP MEETING CHECKLIST items in sheet order. */
export const IEP_CHECKLIST_ITEMS: [keyof IepChecklist, string][] = [
  ['sentNotice', 'Sent notice'],
  ['sendCaregiverInput', 'Send caregiver input form'],
  ['sendTeacherInput', 'Send teacher input form'],
  ['caregiverInput', 'Caregiver input'],
  ['teacherInput', 'Teacher input'],
  ['draftIep', 'Draft IEP done'],
];

/** CASELOAD EVALS checklist items in sheet order. */
export const CASELOAD_EVAL_CHECKLIST_ITEMS: [keyof CaseloadEvalChecklist, string][] = [
  ['consent', 'Consent to eval'],
  ['sendCaregiverInput', 'Send caregiver input'],
  ['sendTeacherInput', 'Send teacher input'],
  ['caregiverInput', 'Caregiver input'],
  ['teacherInput', 'Teacher input'],
  ['observation', 'Classroom observation'],
  ['testing', 'Complete testing'],
  ['report', 'Write report'],
  ['draftIep', 'Write draft IEP'],
];

/** Initial eval due date: the typed override, else consent + settings.initialEvalDays ('' if neither). */
export function initialEvalDue(ev: InitialEval, settings: Settings): string {
  return ev.evalDue || addDaysISO(ev.consentDate, settings.initialEvalDays);
}

/** Caseload eval IEP due date: consent + settings.caseloadEvalDays. */
export function caseloadEvalIepDue(ev: CaseloadEval, settings: Settings): string {
  return addDaysISO(ev.consentDate, settings.caseloadEvalDays);
}

/**
 * IEP MEETINGS "IEP due date": Initial → initial eval due + initialIepDays; Triennial → the
 * student's triennial due; otherwise the student's annual due. Works for people added to the
 * caseload from an initial eval (the eval is still found through addedStudentId).
 */
export function iepMeetingDue(data: AppData, m: IepMeeting): string {
  if (!m.person) return '';
  const p = findPerson(data, m.person);
  if (!p) return '';
  if (m.meetingType === 'Initial') {
    const ev =
      p.kind === 'initialEval'
        ? p.rec
        : data.initialEvals.find((e) => e.id === m.person || e.addedStudentId === p.rec.id);
    return ev ? addDaysISO(initialEvalDue(ev, data.settings), data.settings.initialIepDays) : '';
  }
  if (p.kind !== 'student') return '';
  return m.meetingType === 'Triennial' ? p.rec.triennialDue : p.rec.annualDue;
}

/** True when `date` is set and on or before today + n days (the sheet's "<= TODAY()+n" rules). */
export function dueWithin(date: string, today: Date, n: number): boolean {
  return date !== '' && date <= toISO(addDays(today, n));
}

/** Sheet COUNTIFS(peerReview, ">0", peerReview, "<="&TODAY()+60, status, "<>Completed"). */
export function peerReviewDueCount(evals: { peerReviewBy: string; status: string }[], today: Date, days = 60): number {
  return evals.filter((e) => e.status !== 'Completed' && dueWithin(e.peerReviewBy, today, days)).length;
}

export function statusCounts(evals: { status: string }[]) {
  let completed = 0;
  let inProgress = 0;
  let notStarted = 0;
  for (const e of evals) {
    if (e.status === 'Completed') completed++;
    else if (e.status === 'In Progress') inProgress++;
    else if (e.status === 'Not Started') notStarted++;
  }
  return { completed, inProgress, notStarted };
}

/** Progress-bar value: full when "I'm ready!" is checked, else checked items / total. */
export function checklistProgress(checklist: object, ready: boolean): { value: number; max: number } {
  const vals = Object.values(checklist) as boolean[];
  return ready ? { value: 1, max: 1 } : { value: vals.filter(Boolean).length, max: vals.length };
}

export function iepMeetingStats(meetings: IepMeeting[], today: Date) {
  const monthStart = toISO(new Date(today.getFullYear(), today.getMonth(), 1));
  const monthEnd = toISO(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  let completed = 0;
  let remaining = 0;
  let thisMonth = 0;
  for (const m of meetings) {
    if (m.done) completed++;
    else if (m.date) {
      remaining++;
      if (m.date >= monthStart && m.date <= monthEnd) thisMonth++;
    }
  }
  return { completed, remaining, thisMonth };
}

// ---------- progress reports ----------

export const QUARTER_SEASON: Record<Quarter, 'fall' | 'winter' | 'spring' | 'summer'> = {
  q1: 'fall',
  q2: 'winter',
  q3: 'spring',
  q4: 'summer',
};

/** Student is expected to get a report for the quarter: active and on caseload by the due date. */
export function reportExpected(s: Student, due: string): boolean {
  return !s.dismissed && (!s.dateAdded || !due || s.dateAdded <= due);
}

/** Quarter cells are shaded blue ("not expected") when the student joined after the due date. */
export function reportNotExpected(s: Student, due: string): boolean {
  return s.dateAdded !== '' && due !== '' && s.dateAdded > due;
}

export interface QuarterSummary {
  due: string;
  expected: number;
  written: number;
  sent: number;
  /** 0..1 written / expected (0 when nobody is expected) */
  pct: number;
  /** image stage 0..5 */
  stage: number;
  image: string;
}

export function progressStage(pct: number): number {
  if (pct <= 0) return 0;
  if (pct <= 0.25) return 1;
  if (pct <= 0.5) return 2;
  if (pct <= 0.75) return 3;
  return pct < 1 ? 4 : 5;
}

export function quarterSummary(data: AppData, q: Quarter): QuarterSummary {
  const due = data.settings.progressDue[q];
  let expected = 0;
  let written = 0;
  let sent = 0;
  for (const s of data.students) {
    if (!(s.firstName || s.lastName) || !reportExpected(s, due)) continue;
    expected++;
    const mark = data.progressReports[s.id]?.[q];
    if (mark?.written) written++;
    if (mark?.sent) sent++;
  }
  const pct = expected ? written / expected : 0;
  const stage = progressStage(pct);
  return { due, expected, written, sent, pct, stage, image: `./img/${QUARTER_SEASON[q]}-${stage}.png` };
}

/** Month name for an ISO date ('' when unset). */
export function monthOf(date: string, names: readonly string[]): string {
  const d = parseISO(date);
  return d ? names[d.getMonth()] : '';
}
