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
import { addDays, addDaysISO, parseISO, toISO, todayISO } from './dates';
import { findPerson } from './people';
import {
  evalReportDue,
  iepCopyDue,
  initialArdRule,
  nextAnnualDue,
  noticeDue,
  reportCopyDue,
  threeYearsAfter,
  transferIepLimit,
  type EvalReportRule,
  type InitialArdRule,
} from './texasRules';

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

/**
 * The date to work toward when there is both a district target and a hard limit: the target while it is
 * ahead, then the limit, so a missed target isn't reported as a missed deadline.
 */
function activeDue(target: string, limit: string, today: string): string {
  if (!target || !limit) return target || limit;
  return target < limit && target >= today ? target : limit;
}

/** The legal date for an initial eval's written report (Texas), worked out from consent. */
export const initialEvalLimit = (ev: InitialEval, settings: Settings): EvalReportRule =>
  evalReportDue(settings.tracker, ev.consentDate, ev.absences ?? 0, ev.notEnrolled);

/** District target for an initial eval: consent + settings.initialEvalDays. */
export const initialEvalTarget = (ev: InitialEval, settings: Settings) => addDaysISO(ev.consentDate, settings.initialEvalDays);

/** Initial eval due date: the typed override, else the district target, then the legal limit once that has passed. */
export function initialEvalDue(ev: InitialEval, settings: Settings, today = todayISO()): string {
  return ev.evalDue || activeDue(initialEvalTarget(ev, settings), initialEvalLimit(ev, settings).date, today);
}

/** The eval is being held to the legal limit because the district target has passed. */
export function pastInitialTarget(ev: InitialEval, settings: Settings, today = todayISO()): boolean {
  if (ev.evalDue) return false;
  const target = initialEvalTarget(ev, settings);
  const limit = initialEvalLimit(ev, settings).date;
  return Boolean(target && limit && target < limit && target < today && limit >= today);
}

/** The written report is finished (ticked) and dated. */
export const reportFinished = (ev: InitialEval | CaseloadEval) => (ev.checklist.report && ev.reportDate) || '';

/** Statutory legal deadline for an initial ARD (19 TAC §89.1011(d) & (e)(1)). */
export function initialArdLegal(ev: InitialEval, settings: Settings, today = todayISO()): InitialArdRule {
  const reportRule = initialEvalLimit(ev, settings);
  const from = reportFinished(ev) || initialEvalDue(ev, settings, today);
  const rule = initialArdRule(settings.tracker, from, reportRule);
  if (rule.afterSummer && ev.summerEsy) {
    return {
      ...rule,
      date: '',
      estimated: false,
      summerEsy: true,
      rule: 'Summer ESY exception: meet as expeditiously as possible (15th-school-day summer deferral does not apply)',
    };
  }
  return rule;
}

/**
 * District target for an initial ARD when `settings.initialIepDays` is shorter than the 30-day statutory rule.
 * Never triggers the summer 15th-school-day fallback; '' when no shorter district target is configured.
 */
export function initialArdTarget(ev: InitialEval, settings: Settings, today = todayISO()): string {
  const days = settings.initialIepDays;
  if (!(days > 0 && days < 30)) return '';
  const from = reportFinished(ev) || initialEvalDue(ev, settings, today);
  return from ? addDaysISO(from, days) : '';
}

/**
 * Initial ARD due date: '' when the summer ESY exception overrides the summer deferral (schedule urgently; no fixed
 * statutory deadline), else the shorter district target while ahead, then the statutory legal deadline.
 */
export function initialArdDue(ev: InitialEval, settings: Settings, today = todayISO()): string {
  const legal = initialArdLegal(ev, settings, today);
  if (legal.summerEsy) return '';
  const target = initialArdTarget(ev, settings, today);
  return activeDue(target, legal.date, today);
}

/** True when the initial ARD is being held to the statutory legal deadline because a shorter district target passed. */
export function pastInitialArdTarget(ev: InitialEval, settings: Settings, today = todayISO()): boolean {
  const legal = initialArdLegal(ev, settings, today);
  if (legal.summerEsy || !legal.date) return false;
  const target = initialArdTarget(ev, settings, today);
  return Boolean(target && target < legal.date && target < today && legal.date >= today);
}

/** When the parent's copy of an initial report is due; needs the ARD date except in the June 30 case. */
export function initialReportCopyDue(data: AppData, ev: InitialEval): string {
  const ard = data.iepMeetings.find(
    (m) => !m.done && m.date && m.meetingType === 'Initial' && (m.person === ev.id || (!!ev.addedStudentId && m.person === ev.addedStudentId)),
  );
  return reportCopyDue(data.settings.tracker, ard?.date ?? '', initialEvalLimit(ev, data.settings));
}

/** The triennial this re-eval is for: due within a year of consent, or any time when Triennial is the reason. */
export function reevalTriennial(data: AppData, ev: CaseloadEval): string {
  const due = data.students.find((s) => s.id === ev.studentId)?.triennialDue ?? '';
  if (!due) return '';
  // Moved ahead to the next cycle already: not this re-eval's deadline.
  if (due > addDaysISO(ev.consentDate || todayISO(), 365)) return '';
  return ev.reasons.includes('Triennial') || (ev.consentDate && due >= ev.consentDate) ? due : '';
}

/** Caseload eval IEP due date: consent + settings.caseloadEvalDays, held to the triennial date as the real limit. */
export function caseloadEvalIepDue(ev: CaseloadEval, data: AppData, today = todayISO()): string {
  return activeDue(addDaysISO(ev.consentDate, data.settings.caseloadEvalDays), reevalTriennial(data, ev), today);
}

/** Last day to send a meeting's ARD notice; '' when it is sent, done, or another case manager's job. */
export function noticeBy(data: AppData, m: IepMeeting): { date: string; rule: string } {
  if (m.done || !m.date || m.checklist.sentNotice || !slpSendsIepNotice(data, m.person)) return { date: '', rule: '' };
  return noticeDue(data.settings.tracker, m.date);
}

/** The parent still needs the finished IEP and it is this SLP's job. `due` is '' before the 10-day rule starts. */
export function iepCopyOwed(data: AppData, m: IepMeeting): { due: string } | null {
  if (!m.finalizedDate || m.iepSentDate || !slpSendsIepNotice(data, m.person)) return null;
  return { due: iepCopyDue(data.settings.tracker, m.finalizedDate) };
}

type IepDates = Partial<Pick<Student, 'annualDue' | 'triennialDue' | 'transferIepDone'>>;

/**
 * What a finished meeting changes on the student's record: the annual moves to 365 days after it, a triennial
 * to three years after the latest report (or REED, when no new data were needed), and a transfer deadline closes.
 * Null when nothing changes.
 */
export function nextIepDates(data: AppData, m: IepMeeting): { studentId: string; dates: IepDates } | null {
  const p = m.person ? findPerson(data, m.person) : null;
  if (!m.done || !m.date || p?.kind !== 'student') return null;
  const s = p.rec;
  const dates: IepDates = {};
  const annual = nextAnnualDue(m.date);
  if (['Annual', 'Triennial', 'Initial'].includes(m.meetingType) && annual > s.annualDue) dates.annualDue = annual;
  if (m.meetingType === 'Triennial') {
    const from = data.caseloadEvals
      .filter((e) => e.studentId === s.id)
      .map((e) => reportFinished(e) || e.reedDate || '')
      .filter((d) => d && d <= m.date && d > addDaysISO(m.date, -365))
      .sort()
      .pop();
    const next = threeYearsAfter(from || m.date);
    if (next > s.triennialDue) dates.triennialDue = next;
  }
  if (isTransfer(s) && s.transferVerified && !s.transferIepDone && m.date >= s.transferVerified) dates.transferIepDone = m.date;
  return Object.keys(dates).length ? { studentId: s.id, dates } : null;
}

export const isTransfer = (s: Student) => s.howAdded.startsWith('Transfer');

/** A transfer student's IEP deadline while it is still open ('' otherwise). */
export const transferIepDue = (s: Student, settings: Settings) =>
  isTransfer(s) && !s.transferIepDone ? transferIepLimit(settings.tracker, s.transferVerified ?? '', s.transferAbsences ?? 0) : '';

/**
 * IEP MEETINGS "IEP due date": Initial → initialArdDue; Triennial → the
 * student's triennial due; otherwise the student's annual due. Works for people added to the
 * caseload from an initial eval (the eval is still found through addedStudentId).
 */
export function iepMeetingDue(data: AppData, m: IepMeeting, today = todayISO()): string {
  if (!m.person) return '';
  const p = findPerson(data, m.person);
  if (!p) return '';
  if (m.meetingType === 'Initial') {
    const ev =
      p.kind === 'initialEval'
        ? p.rec
        : data.initialEvals.find((e) => e.id === m.person || e.addedStudentId === p.rec.id);
    return ev ? initialArdDue(ev, data.settings, today) : '';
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

/** Student is expected to get a report for the quarter: active, enrolled and on caseload by the due date. */
export function reportExpected(s: Student, due: string): boolean {
  return !s.dismissed && !reportNotExpected(s, due);
}

/** Quarter cells are shaded blue ("not expected") when the student joined or enrolled after the due date, or hasn't enrolled yet. */
export function reportNotExpected(s: Student, due: string): boolean {
  return s.enrolled === false || (due !== '' && (s.dateAdded > due || (s.enrolledDate ?? '') > due));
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
