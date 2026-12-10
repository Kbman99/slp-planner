// Due dates, checklist progress and alert counts for the IEP Meetings, Caseload Evals,
// Initial Evals and Progress Reports tabs. Pure functions of AppData + `today`.
import type {
  AppData,
  CaseloadEval,
  CaseloadEvalChecklist,
  InitialEvalChecklist,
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

/** INITIAL EVALS checklist: the caseload items with the case history after consent. */
export const INITIAL_EVAL_CHECKLIST_ITEMS: [keyof InitialEvalChecklist, string][] = [
  CASELOAD_EVAL_CHECKLIST_ITEMS[0]!,
  ['caseHistory', 'Case history'],
  ...CASELOAD_EVAL_CHECKLIST_ITEMS.slice(1),
];

/**
 * Where an eval is, worked out from its record (there is no separate status to keep in step):
 * consent = waiting on consent; active = consent in, checklist under way;
 * decision = an initial eval whose checklist is done (or marked ready) without an outcome, or that
 * qualified for this caseload but isn't on it yet; done = finished.
 */
export type EvalStage = 'consent' | 'active' | 'decision' | 'done';

export const EVAL_STAGE_LABEL: Record<EvalStage, string> = {
  consent: 'Waiting on consent',
  active: 'In progress',
  decision: 'Decision needed',
  done: 'Done',
};

/** Consent is in when its date is set or its checklist box is ticked. */
export const hasConsent = (ev: { consentDate: string; checklist: { consent: boolean } }) => !!ev.consentDate || ev.checklist.consent;

/** Checked items and total of a checklist (the "ready" flag is separate and never counts as items). */
export function checklistCount(checklist: object): { done: number; total: number } {
  const vals = Object.values(checklist) as boolean[];
  return { done: vals.filter(Boolean).length, total: vals.length };
}

/** Label of the first unticked item, in the order given; '' when all are ticked. */
export function nextChecklistItem<C extends object>(checklist: C, items: [keyof C, string][]): string {
  return items.find(([k]) => !checklist[k])?.[1] ?? '';
}

const allTicked = (checklist: object) => (Object.values(checklist) as boolean[]).every(Boolean);

export function caseloadEvalStage(ev: CaseloadEval): EvalStage {
  if (allTicked(ev.checklist)) return 'done';
  return hasConsent(ev) ? 'active' : 'consent';
}

export function initialEvalStage(ev: InitialEval): EvalStage {
  if (ev.qualifies === 'No' || ev.qualifies === 'Yes - not mine' || (ev.qualifies === 'Yes - my caseload' && ev.addedStudentId)) return 'done';
  if (ev.qualifies || ev.ready || allTicked(ev.checklist)) return 'decision';
  return hasConsent(ev) ? 'active' : 'consent';
}

/** True when the eval needs nothing more (it leaves alerts, calendars and counts of open work). */
export const evalDone = (ev: CaseloadEval | InitialEval) =>
  ('qualifies' in ev ? initialEvalStage(ev) : caseloadEvalStage(ev)) === 'done';

/** How urgent a deadline is: overdue (before today), soon (within `soonDays`), or ''. */
export function dueTone(date: string, todayISO: string, soonDays = 14): 'overdue' | 'soon' | '' {
  if (!date) return '';
  if (date < todayISO) return 'overdue';
  return date <= addDaysISO(todayISO, soonDays) ? 'soon' : '';
}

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

/** Open evals (not done) with a peer-review date on or before today + `days`. */
export function peerReviewDueCount(evals: (CaseloadEval | InitialEval)[], today: Date, days = 60): number {
  return evals.filter((e) => !evalDone(e) && dueWithin(e.peerReviewBy, today, days)).length;
}

/** Evals by derived stage. */
export function stageCounts(evals: (CaseloadEval | InitialEval)[]): Record<EvalStage, number> {
  const out: Record<EvalStage, number> = { consent: 0, active: 0, decision: 0, done: 0 };
  for (const e of evals) out['qualifies' in e ? initialEvalStage(e) : caseloadEvalStage(e)]++;
  return out;
}

/** Progress-bar value: checked items / total ("ready" never fills the bar). */
export function checklistProgress(checklist: object): { value: number; max: number } {
  const { done, total } = checklistCount(checklist);
  return { value: done, max: total };
}

/**
 * True when the SLP is responsible for sending the ARD/IEP meeting notice:
 * Speech-only students (SLP is case manager) and initial evals.
 * For non-speech-only caseload students, their case manager sends notice.
 */
export function slpSendsIepNotice(data: AppData, personId: string): boolean {
  const student = data.students.find((s) => s.id === personId);
  if (!student) return true;
  return student.speechOnly;
}

/** IEP checklist progress respecting case-manager responsibility (omits `sentNotice` when another staff member is case manager). */
export function iepChecklistProgress(data: AppData, m: IepMeeting): { value: number; max: number } {
  if (slpSendsIepNotice(data, m.person)) return checklistProgress(m.checklist);
  const { sentNotice: _ignored, ...rest } = m.checklist;
  return checklistProgress(rest);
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
