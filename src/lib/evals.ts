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
import { addDaysISO, parseISO, toISO, todayISO, validISO } from './dates';
import { findPerson } from './people';
import { isEstimatedCount } from './schoolDays';
import {
  evalReportDue,
  iepCopyDue,
  initialArdRule,
  internalReportDue,
  noticeDue,
  peerRequestBy,
  reportCopyDue,
  threeYearsAfter,
  transferIepLimit,
  triennialPlanningTarget,
  type EvalReportRule,
  type EvalRole,
  type InitialArdRule,
} from './texasRules';

/** IEP MEETING CHECKLIST items in sheet order. */
export const IEP_CHECKLIST_ITEMS: [keyof IepChecklist, string][] = [
  ['sentNotice', 'Send ARD notice'],
  ['sendCaregiverInput', 'Send caregiver form'],
  ['sendTeacherInput', 'Send teacher form'],
  ['caregiverInput', 'Receive caregiver input'],
  ['teacherInput', 'Receive teacher input'],
  ['draftIep', 'Draft the IEP'],
];

/** CASELOAD EVALS checklist items in sheet order. */
export const CASELOAD_EVAL_CHECKLIST_ITEMS: [keyof CaseloadEvalChecklist, string][] = [
  ['consent', 'Consent received'],
  ['sendCaregiverInput', 'Send caregiver form'],
  ['sendTeacherInput', 'Send teacher form'],
  ['caregiverInput', 'Receive caregiver input'],
  ['teacherInput', 'Receive teacher input'],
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

/** The REED decided the SLP has no re-evaluation to do: no testing at all, or only other disciplines test. */
export const noSpeechTesting = (ev: Pick<CaseloadEval, 'reedOutcome'>) => ev.reedOutcome === 'noTesting' || ev.reedOutcome === 'otherTesting';

export function caseloadEvalStage(ev: CaseloadEval): EvalStage {
  // Her part ends with the REED when she does no testing.
  if (noSpeechTesting(ev)) return validISO(ev.reedDate ?? '') ? 'done' : 'active';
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


export type DueTone = 'overdue' | 'soon' | '';

/** How urgent a deadline is: overdue (before today), soon (within `soonDays`), or ''. */
export function dueTone(date: string, todayISO: string, soonDays = 14): DueTone {
  if (!parseISO(date) || !parseISO(todayISO)) return '';
  if (date < todayISO) return 'overdue';
  return date <= addDaysISO(todayISO, soonDays) ? 'soon' : '';
}

export const toneClass = (tone: DueTone) =>
  tone === 'overdue' ? 'tone-danger' : tone === 'soon' ? 'tone-warning' : '';

/**
 * The date to work toward when there is both a district target and a hard limit: the target while it is
 * ahead, then the limit, so a missed target isn't reported as a missed deadline.
 */
function activeDue(target: string, limit: string, today: string): string {
  if (!target || !limit) return target || limit;
  return target < limit && target >= today ? target : limit;
}

// The report, peer request and ARD all consult the same school-day count. Keep only
// the last result per evaluation and include calendar edits in the cache key.
const reportLimits = new WeakMap<InitialEval, { key: string; result: EvalReportRule }>();

/** The legal date for an initial eval's written report (Texas), worked out from consent. */
export function initialEvalLimit(ev: InitialEval, settings: Settings): EvalReportRule {
  const key = JSON.stringify([settings.tracker, ev.consentDate, ev.absences, ev.notEnrolled]);
  const cached = reportLimits.get(ev);
  if (cached?.key === key) return { ...cached.result };
  const result = evalReportDue(settings.tracker, ev.consentDate, ev.absences ?? 0, ev.notEnrolled);
  reportLimits.set(ev, { key, result });
  return { ...result };
}

/** The SLP's role on an initial eval: report manager when it's speech only, else support evaluator. */
export const initialEvalRole = (ev: Pick<InitialEval, 'speechOnly'>): EvalRole => (ev.speechOnly ? 'reportManager' : 'supportEvaluator');

/** Internal due date for an initial eval: 5 or 7 school days (by role) before the legal report date. */
export const initialEvalTarget = (ev: InitialEval, settings: Settings) =>
  internalReportDue(settings.tracker, initialEvalLimit(ev, settings).date, initialEvalRole(ev));

/** Day to ask for the peer review: the date typed on the eval, else 2 school days before the internal due date. */
export const initialEvalPeerBy = (ev: InitialEval, settings: Settings) =>
  validISO(ev.peerReviewBy) || peerRequestBy(settings.tracker, initialEvalTarget(ev, settings));

/**
 * The report date the SLP typed, when it differs from the rule's own target. A typed date on the target is the
 * target, so it behaves (and is labeled) exactly as if nothing were typed.
 */
export function initialEvalTypedDue(ev: InitialEval, settings: Settings): string {
  const typed = validISO(ev.evalDue);
  return typed && typed !== initialEvalTarget(ev, settings) ? typed : '';
}

/**
 * Initial eval due date for lists and alerts: the typed target, else the district target until it passes.
 * Never later than the legal limit, so a later target can't hide a missed deadline.
 */
export function initialEvalDue(ev: InitialEval, settings: Settings, today = todayISO()): string {
  const typed = initialEvalTypedDue(ev, settings);
  const limit = initialEvalLimit(ev, settings).date;
  if (typed) return limit && limit < typed ? limit : typed;
  return activeDue(initialEvalTarget(ev, settings), limit, today);
}

/** The eval is being held to the legal limit because the district target has passed. */
export function pastInitialTarget(ev: InitialEval, settings: Settings, today = todayISO()): boolean {
  if (initialEvalTypedDue(ev, settings)) return false;
  const target = initialEvalTarget(ev, settings);
  const limit = initialEvalLimit(ev, settings).date;
  return Boolean(target && limit && target < limit && target < today && limit >= today);
}

/** The written report is finished (ticked) and dated. */
export const reportFinished = (ev: InitialEval | CaseloadEval) => (ev.checklist.report && validISO(ev.reportDate)) || '';

/** Where the ARD would land if the report is finished on its current due date. Planning only until the report is dated. */
export const initialArdPlan = (ev: InitialEval, settings: Settings, today = todayISO()): InitialArdRule =>
  initialArdRule(settings.tracker, reportFinished(ev) || initialEvalDue(ev, settings, today), initialEvalLimit(ev, settings));

/**
 * Statutory deadline for an initial ARD (19 TAC §89.1011(e)(1) and (g)). Counts from the finished report, or
 * before that from the report's own legal limit; planning targets never move it. No date without either.
 */
export function initialArdLegal(ev: InitialEval, settings: Settings, today = todayISO()): InitialArdRule {
  const reportRule = initialEvalLimit(ev, settings);
  const finished = reportFinished(ev);
  let rule = initialArdRule(settings.tracker, finished || reportRule.date, reportRule);
  // Projected from an estimated report date, so it is an estimate too.
  if (!finished && reportRule.estimated) rule = { ...rule, estimated: true };
  if (ev.summerEsy && (rule.afterSummer || initialArdPlan(ev, settings, today).afterSummer)) {
    return {
      ...rule,
      date: '',
      afterSummer: true,
      estimated: false,
      note: '',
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
 * statutory deadline), else the shorter district target while ahead, then (until the report is finished) the date
 * planned from the eval's due date, then the statutory legal deadline.
 */
export function initialArdDue(ev: InitialEval, settings: Settings, today = todayISO()): string {
  const legal = initialArdLegal(ev, settings, today);
  if (legal.summerEsy) return '';
  const target = initialArdTarget(ev, settings, today);
  return activeDue(target, activeDue(initialArdPlan(ev, settings, today).date, legal.date, today), today);
}

/** When the parent's copy of an initial report is due; needs the ARD date except in the June 30 case. */
export function initialReportCopyDue(data: AppData, ev: InitialEval): string {
  const ard = data.iepMeetings.find(
    (m) => !m.done && m.date && m.meetingType === 'Initial' && (m.person === ev.id || (!!ev.addedStudentId && m.person === ev.addedStudentId)),
  );
  return reportCopyDue(data.settings.tracker, ard?.date ?? '', initialEvalLimit(ev, data.settings));
}

/**
 * Statutory annual review limit for a student: uses `annualStatutoryDue` when it pairs with the
 * 1-day-earlier planner target in `annualDue`, otherwise falls back to `annualDue`.
 */
export function annualStatutoryLimit(s: Pick<Student, 'annualDue' | 'annualStatutoryDue'>): string {
  const target = validISO(s.annualDue);
  if (!target) return '';
  const limit = validISO(s.annualStatutoryDue);
  return limit && limit === addDaysISO(target, 1) ? limit : target;
}

/**
 * Statutory three-year reevaluation limit for a student: uses `triennialStatutoryDue` when it pairs with the
 * 1-day-earlier planner target in `triennialDue`, otherwise falls back to `triennialDue`.
 */
export function triennialStatutoryLimit(s: Pick<Student, 'triennialDue' | 'triennialStatutoryDue'>): string {
  const target = validISO(s.triennialDue);
  if (!target) return '';
  const limit = validISO(s.triennialStatutoryDue);
  return limit && limit === addDaysISO(target, 1) ? limit : target;
}

/** Active annual due date: planner target while ahead, then the 365-day statutory limit so a target is not called statutory overdue. */
export function effectiveAnnualDue(s: Pick<Student, 'annualDue' | 'annualStatutoryDue'>, today = todayISO()): string {
  return activeDue(validISO(s.annualDue), annualStatutoryLimit(s), today);
}

/** Active triennial due date: planner target while ahead, then the 3-year statutory limit so a target is not called statutory overdue. */
export function effectiveTriennialDue(s: Pick<Student, 'triennialDue' | 'triennialStatutoryDue'>, today = todayISO()): string {
  return activeDue(validISO(s.triennialDue), triennialStatutoryLimit(s), today);
}

/** The triennial this re-eval is for: due within a year of consent, or any time when Triennial is the reason. */
export function reevalTriennial(data: AppData, ev: CaseloadEval, asOf = todayISO()): string {
  const student = data.students.find((s) => s.id === ev.studentId);
  const due = student ? triennialStatutoryLimit(student) : '';
  if (!due) return '';
  const consent = validISO(ev.consentDate);
  // Moved ahead to the next cycle already: not this re-eval's deadline.
  if (due > addDaysISO(consent || asOf, 365)) return '';
  return ev.reasons.includes('Triennial') || (consent && due >= consent) ? due : '';
}

/**
 * The SLP's role on a re-eval: report manager when only speech is tested, support evaluator when other disciplines
 * test too. Before the REED decides, the student's Speech only flag stands in.
 */
export function caseloadEvalRole(ev: CaseloadEval, data: AppData): EvalRole {
  if (ev.reedOutcome === 'speechOnlyTesting') return 'reportManager';
  if (ev.reedOutcome === 'speechTesting') return 'supportEvaluator';
  return data.students.find((s) => s.id === ev.studentId)?.speechOnly ? 'reportManager' : 'supportEvaluator';
}

/** Federal due date for a re-eval report: consent + settings.caseloadEvalDays (60), never after the triennial. */
export function reevalFederalDue(ev: CaseloadEval, data: AppData, today = todayISO()): string {
  const fromConsent = validISO(ev.consentDate) ? addDaysISO(ev.consentDate, data.settings.caseloadEvalDays) : '';
  const triennial = reevalTriennial(data, ev, today);
  return fromConsent && triennial ? (triennial < fromConsent ? triennial : fromConsent) : fromConsent || triennial;
}

/** Internal due date for a re-eval: 5 or 7 school days (by role) before the federal due date. */
export const caseloadEvalInternalDue = (ev: CaseloadEval, data: AppData, today = todayISO()) =>
  internalReportDue(data.settings.tracker, reevalFederalDue(ev, data, today), caseloadEvalRole(ev, data));

/** Day to ask for the peer review: the date typed on the re-eval, else 2 school days before the internal due date. */
export const caseloadEvalPeerBy = (ev: CaseloadEval, data: AppData, today = todayISO()) =>
  noSpeechTesting(ev) ? '' : validISO(ev.peerReviewBy) || peerRequestBy(data.settings.tracker, caseloadEvalInternalDue(ev, data, today));

/**
 * Re-eval report due date (shown as "Report due"; the ARD follows it): the internal due date while it's ahead, then
 * the federal due date, so a missed internal date doesn't hide the real deadline.
 */
export function caseloadEvalIepDue(ev: CaseloadEval, data: AppData, today = todayISO()): string {
  if (noSpeechTesting(ev)) return '';
  return activeDue(caseloadEvalInternalDue(ev, data, today), reevalFederalDue(ev, data, today), today);
}

/**
 * Day a re-evaluation was locked (finalized); '' until then, and never a day still ahead.
 * No testing: the REED date. Other disciplines testing: the team's lock date, once entered. Speech testing: the
 * finished report.
 */
export function reevalLockDate(ev: CaseloadEval, today = todayISO()): string {
  const d =
    ev.reedOutcome === 'noTesting'
      ? validISO(ev.reedDate ?? '')
      : ev.reedOutcome === 'otherTesting'
        ? validISO(ev.reportDate ?? '')
        : reportFinished(ev);
  return d && d <= today ? d : '';
}

/**
 * Student fields that reset the triennial from a locked evaluation: the planner target 3 years − 1 day after the
 * lock, and the 3-year legal limit. null when the student's triennial is already that new or newer.
 */
export function triennialFromLock(student: Pick<Student, 'triennialDue' | 'triennialStatutoryDue'>, lock: string): Pick<Student, 'triennialDue' | 'triennialStatutoryDue'> | null {
  if (!validISO(lock)) return null;
  const legal = threeYearsAfter(lock);
  const current = triennialStatutoryLimit(student as Student);
  if (current && current >= legal) return null;
  return { triennialDue: triennialPlanningTarget(lock), triennialStatutoryDue: legal };
}

/** An ARD an evaluation calls for: counted from the day the evaluation was locked. */
export interface EvalArd {
  kind: 'initial' | 'reeval';
  evalId: string;
  lock: string;
  due: string;
}

/** The revision ARD the latest locked re-evaluation calls for (lock + settings.reevalArdDays); a REED with no testing calls for none. */
export function reevalArd(data: AppData, studentId: string, today = todayISO()): EvalArd | null {
  let best: EvalArd | null = null;
  for (const ev of data.caseloadEvals) {
    if (ev.studentId !== studentId || ev.reedOutcome === 'noTesting') continue;
    const lock = reevalLockDate(ev, today);
    if (lock && (!best || lock > best.lock)) {
      best = { kind: 'reeval', evalId: ev.id, lock, due: addDaysISO(lock, data.settings.reevalArdDays ?? 30) };
    }
  }
  return best;
}

/** The initial eval for a person on the Meetings page: the eval itself, or the one a caseload student was added from. */
function initialEvalFor(data: AppData, personId: string): InitialEval | undefined {
  return data.initialEvals.find((e) => e.id === personId || (!!e.addedStudentId && e.addedStudentId === personId));
}

/**
 * How long after a lock a meeting can still be that evaluation's ARD. The longest real wait (the summer rule: 15th
 * school day of next year) is about four months; the next annual comes about a year on. Without this, files from
 * before ARD tracking, where the evaluation's ARD was never entered, would treat a later annual as a long-overdue ARD.
 */
export const EVAL_ARD_WINDOW_DAYS = 180;

/**
 * The meeting that answers an evaluation's ARD: the first one dated on or after the lock and within
 * EVAL_ARD_WINDOW_DAYS of it. An undated one comes last, and only while the window is still open.
 */
export function ardMeetingFor(data: AppData, personIds: string[], lock: string, today = todayISO()): IepMeeting | undefined {
  const last = addDaysISO(lock, EVAL_ARD_WINDOW_DAYS);
  return data.iepMeetings
    .filter((m) => personIds.includes(m.person) && (m.date ? m.date >= lock && m.date <= last : today <= last))
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))[0];
}

/** A locked re-evaluation's revision ARD that no meeting has been held for yet (and that isn't from an older cycle). */
export function reevalArdOwed(data: AppData, studentId: string, today = todayISO()): EvalArd | null {
  const ard = reevalArd(data, studentId, today);
  if (!ard || today > addDaysISO(ard.lock, EVAL_ARD_WINDOW_DAYS)) return null;
  return data.iepMeetings.some((m) => m.person === studentId && m.done && m.date >= ard.lock) ? null : ard;
}

/** A locked initial evaluation's ARD that no completed meeting has answered yet (and that isn't from an older cycle). */
export function initialArdOwed(data: AppData, ev: InitialEval, today = todayISO()): boolean {
  const lock = reportFinished(ev);
  if (!lock) return false;
  if (ev.qualifies === 'No' || ev.qualifies === 'Yes - not mine') return false;
  if (ev.addedStudentId && data.students.find((s) => s.id === ev.addedStudentId)?.dismissed) return false;
  if (today > addDaysISO(lock, EVAL_ARD_WINDOW_DAYS)) return false;
  const ids = [ev.id, ev.addedStudentId].filter(Boolean);
  return !data.iepMeetings.some((m) => ids.includes(m.person) && m.done && m.date >= lock);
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

export const isTransfer = (s: Student) => s.howAdded.startsWith('Transfer');

/** A transfer student's IEP deadline while it is still open ('' otherwise). */
export const transferIepDue = (s: Student, settings: Settings) =>
  isTransfer(s) && !s.transferIepDone ? transferIepLimit(settings.tracker, s.transferVerified ?? '', s.transferAbsences ?? 0) : '';

/** The transfer deadline rests on calendar details that haven't been entered. */
export const transferIepEstimated = (s: Student, settings: Settings) =>
  isEstimatedCount(settings.tracker, s.transferVerified ?? '', transferIepDue(s, settings));

/**
 * The evaluation ARD this meeting answers, whatever its type (Initial, Revision, sometimes Annual): it's the first
 * meeting on or after a locked evaluation. The latest lock wins when there are both.
 */
export function evalArdFor(data: AppData, m: IepMeeting, today = todayISO()): EvalArd | null {
  const found: EvalArd[] = [];
  const ie = initialEvalFor(data, m.person);
  const ieLock = ie ? reportFinished(ie) : '';
  if (ie && ieLock && ieLock <= today) {
    const ids = [ie.id, ie.addedStudentId].filter(Boolean);
    if (ardMeetingFor(data, ids, ieLock, today)?.id === m.id) found.push({ kind: 'initial', evalId: ie.id, lock: ieLock, due: '' });
  }
  const studentId = ie?.addedStudentId || m.person;
  const re = reevalArd(data, studentId, today);
  if (re && ardMeetingFor(data, [studentId], re.lock, today)?.id === m.id) found.push(re);
  return found.sort((a, b) => b.lock.localeCompare(a.lock))[0] ?? null;
}

function earlierISO(a: string, b: string): string {
  if (!a || !b) return a || b;
  return a < b ? a : b;
}

/**
 * MEETINGS due date: the ARD a locked evaluation calls for when this is the meeting after it (taking the earlier
 * of that date and the student's cycle date for Annual/Triennial meetings so an earlier legal deadline stays visible);
 * otherwise Initial → initialArdDue; Triennial → the student's active triennial date; otherwise the student's active
 * annual date. Works for people added to the caseload from an initial eval (the eval is still found through addedStudentId).
 */
export function iepMeetingDue(data: AppData, m: IepMeeting, today = todayISO()): string {
  if (!m.person) return '';
  const p = findPerson(data, m.person);
  if (!p) return '';
  const cycleDue =
    p.kind === 'student' && (m.meetingType === 'Annual' || m.meetingType === 'Triennial')
      ? m.meetingType === 'Triennial'
        ? effectiveTriennialDue(p.rec, today)
        : effectiveAnnualDue(p.rec, today)
      : '';
  const fromEval = evalArdFor(data, m, today);
  if (fromEval) {
    const evalDue = fromEval.kind === 'initial' ? initialArdDue(initialEvalFor(data, m.person)!, data.settings, today) : fromEval.due;
    return earlierISO(evalDue, cycleDue);
  }
  if (m.meetingType === 'Initial') {
    const ev = initialEvalFor(data, m.person);
    return ev ? initialArdDue(ev, data.settings, today) : '';
  }
  if (p.kind !== 'student') return '';
  return m.meetingType === 'Triennial' ? effectiveTriennialDue(p.rec, today) : effectiveAnnualDue(p.rec, today);
}

/**
 * Statutory deadline for an IEP meeting (used for late-meeting checks so scheduling on the 365th day
 * or 3-year anniversary is not flagged as past the legal deadline when a 1-day-earlier planner target is stored).
 * For Annual/Triennial meetings that also answer a locked evaluation's ARD, takes the earlier of the two limits.
 */
export function iepMeetingStatutoryDue(data: AppData, m: IepMeeting, today = todayISO()): string {
  if (!m.person) return '';
  const p = findPerson(data, m.person);
  if (!p) return '';
  const cycleLimit =
    p.kind === 'student' && (m.meetingType === 'Annual' || m.meetingType === 'Triennial')
      ? m.meetingType === 'Triennial'
        ? triennialStatutoryLimit(p.rec)
        : annualStatutoryLimit(p.rec)
      : '';
  const fromEval = evalArdFor(data, m, today);
  if (fromEval) {
    const evalLimit = fromEval.kind === 'initial' ? initialArdLegal(initialEvalFor(data, m.person)!, data.settings, today).date : fromEval.due;
    return earlierISO(evalLimit, cycleLimit);
  }
  if (m.meetingType === 'Initial') {
    const ev = initialEvalFor(data, m.person);
    return ev ? initialArdLegal(ev, data.settings, today).date : '';
  }
  if (p.kind !== 'student') return '';
  return m.meetingType === 'Triennial' ? triennialStatutoryLimit(p.rec) : annualStatutoryLimit(p.rec);
}

/** Evals by derived stage. */
export function stageCounts(evals: (CaseloadEval | InitialEval)[]): Record<EvalStage, number> {
  const out: Record<EvalStage, number> = { consent: 0, active: 0, decision: 0, done: 0 };
  for (const e of evals) out['qualifies' in e ? initialEvalStage(e) : caseloadEvalStage(e)]++;
  return out;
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

/** IEP checklist progress respecting case-manager responsibility and items marked "Not needed". */
export function iepChecklistProgress(data: AppData, m: IepMeeting): { value: number; max: number } {
  const skipped = new Set<string>(m.checklistSkipped ?? []);
  if (!slpSendsIepNotice(data, m.person)) skipped.add('sentNotice');
  let done = 0;
  let total = 0;
  for (const [k, v] of Object.entries(m.checklist)) {
    if (skipped.has(k)) continue;
    total++;
    if (v) done++;
  }
  return { value: done, max: total };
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
  entered: number;
  /** Expected students the SLP case-manages (speech-only), who also need the report sent to caregivers. */
  sendExpected: number;
  sent: number;
}

export function quarterSummary(data: AppData, q: Quarter): QuarterSummary {
  const due = data.settings.progressDue[q];
  let expected = 0;
  let written = 0;
  let entered = 0;
  let sendExpected = 0;
  let sent = 0;
  for (const s of data.students) {
    if (!(s.firstName || s.lastName) || !reportExpected(s, due)) continue;
    expected++;
    const mark = data.progressReports[s.id]?.[q];
    if (mark?.written) written++;
    if (mark?.entered ?? mark?.sent) entered++;
    if (s.speechOnly) {
      sendExpected++;
      if (mark?.sent) sent++;
    }
  }
  return { due, expected, written, entered, sendExpected, sent };
}

/** Month name for an ISO date ('' when unset). */
export function monthOf(date: string, names: readonly string[]): string {
  const d = parseISO(date);
  return d ? names[d.getMonth()] : '';
}
