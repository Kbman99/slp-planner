// Texas special-education deadlines (19 TAC §89.1011, §89.1050 and §89.1055). Pure functions.
// Each district may aim for earlier dates; those targets live in Settings and are combined in evals.ts.
import { addDaysISO, parseISO, toISO } from './dates';
import { addSchoolDays, calendarNote, isEstimatedCount, lastDayFor, schoolDaysBetween, summerEnds } from './schoolDays';
import type { TrackerSettings } from './types';

/** Rule changes adopted in 2026 that start with this date. */
export const RULES_2027 = '2027-07-01';

/** Absences extend a deadline only from this many school days. */
const ABSENCES_COUNT_FROM = 3;
export const absenceExtensionDays = (absences: number | undefined) => ((absences ?? 0) >= ABSENCES_COUNT_FROM ? absences! : 0);

/** Last day to send the ARD notice: 5 school days before, or 10 calendar days from July 1, 2027. */
export function noticeDue(t: TrackerSettings, meeting: string): { date: string; rule: string } {
  if (!parseISO(meeting)) return { date: '', rule: '' };
  return meeting >= RULES_2027
    ? { date: addDaysISO(meeting, -10), rule: '10 calendar days before the meeting' }
    : { date: addSchoolDays(t, meeting, -5), rule: '5 school days before the meeting' };
}

export interface EvalReportRule {
  date: string;
  /** The rule the date comes from, in words. */
  rule: string;
  /** Consent came 35 to 44 school days before the last day, so the report is due June 30. */
  june30: boolean;
  /** The date rests on calendar details that haven't been entered yet. */
  estimated: boolean;
  /** Which calendar details are missing, in words; '' when none. */
  note: string;
}

/** When the written report of an initial evaluation is legally due. */
export function evalReportDue(
  t: TrackerSettings,
  consent: string,
  absences?: number,
  /** Private school, homeschool, or under 5 and not enrolled: absences don't move the date. */
  notEnrolled?: boolean,
): EvalReportRule {
  if (!parseISO(consent)) return { date: '', rule: '', june30: false, estimated: false, note: '' };
  const extra = notEnrolled ? 0 : absenceExtensionDays(absences);
  const last = lastDayFor(t, consent);
  const left = last ? schoolDaysBetween(t, consent, last) : Infinity;
  if (left >= 35 && left < 45 && !extra) {
    // A last day other than the one entered is a projection.
    const projected = last !== t.lastDay;
    return {
      date: `${last.slice(0, 4)}-06-30`,
      rule: `The June 30 rule applies because consent came ${left} school days before school ended`,
      june30: true,
      estimated: projected || isEstimatedCount(t, consent, last),
      note: [projected && "That school year's last day isn't entered, so it is estimated.", calendarNote(t, consent, last)].filter(Boolean).join(' '),
    };
  }
  const date = addSchoolDays(t, consent, 45 + extra);
  return {
    date,
    rule: extra ? `45 school days after consent, plus ${extra} absences` : '45 school days after consent',
    june30: false,
    estimated: isEstimatedCount(t, consent, date),
    note: calendarNote(t, consent, date),
  };
}

export interface InitialArdRule {
  date: string;
  /** The statutory rule the date comes from, in words. */
  rule: string;
  /** True when the 15th-school-day-of-following-year rule applies (June 30 special case or 30th day in summer). */
  afterSummer: boolean;
  /** True when triggered by the 19 TAC §89.1011(e)(1) 35-44 school-day June 30 special case. */
  june30: boolean;
  /** True when summer ESY need overrides the 15th-school-day deferral (no fixed statutory deadline). */
  summerEsy: boolean;
  /** The date rests on calendar details that haven't been entered yet. */
  estimated: boolean;
  /** Which calendar details are missing, in words; '' when none. */
  note: string;
}

/**
 * Statutory deadline for the initial ARD (19 TAC §89.1011(e)(1) and (g)):
 * - In the 35-44 school-day June 30 special case, the 15th school day of the following school year,
 *   even if the written report is completed early (TEA Evaluation FAQ).
 * - Otherwise, 30 calendar days after the written report; if that 30th calendar day falls in summer
 *   when school is not in session, the 15th school day of the following school year.
 */
export function initialArdRule(
  t: TrackerSettings,
  reportDate: string,
  reportRule?: Pick<EvalReportRule, 'date' | 'june30'>,
): InitialArdRule {
  if (reportRule?.june30 && parseISO(reportRule.date)) {
    const start = summerEnds(t, reportRule.date);
    if (start) {
      // Count from the day before the first day, so that day is number one.
      const date = addSchoolDays(t, addDaysISO(start, -1), 15);
      return {
        date,
        rule: '15th school day of next year. The June 30 rule applies even if the report is ready early',
        afterSummer: true,
        june30: true,
        summerEsy: false,
        estimated: isEstimatedCount(t, reportRule.date, date),
        note: calendarNote(t, reportRule.date, date),
      };
    }
  }
  if (!parseISO(reportDate)) {
    return { date: '', rule: '', afterSummer: false, june30: false, summerEsy: false, estimated: false, note: '' };
  }
  const legal30 = addDaysISO(reportDate, 30);
  const start = summerEnds(t, legal30);
  if (start) {
    const date = addSchoolDays(t, addDaysISO(start, -1), 15);
    return {
      date,
      rule: '15th school day of next year, because the 30th calendar day falls in summer',
      afterSummer: true,
      june30: false,
      summerEsy: false,
      estimated: isEstimatedCount(t, legal30, date),
      note: calendarNote(t, legal30, date),
    };
  }
  return {
    date: legal30,
    rule: '30 calendar days after the written report',
    afterSummer: false,
    june30: false,
    summerEsy: false,
    estimated: false,
    note: '',
  };
}

/** The parent's copy of an initial report: 5 school days before the initial ARD, or June 30 in the end-of-year case. */
export function reportCopyDue(t: TrackerSettings, meeting: string, rule: EvalReportRule): string {
  if (rule.june30) return rule.date;
  return parseISO(meeting) ? addSchoolDays(t, meeting, -5) : '';
}

/** TEA's advice: finish the review of existing data 45 school days before the three-year date. */
export const reedBy = (t: TrackerSettings, triennial: string) => (parseISO(triennial) ? addSchoolDays(t, triennial, -45) : '');

/** The SLP's part on an evaluation team (AISD): report manager on a speech-only evaluation, else support evaluator. */
export type EvalRole = 'reportManager' | 'supportEvaluator';
export const EVAL_ROLE_LABEL: Record<EvalRole, string> = { reportManager: 'report manager', supportEvaluator: 'support evaluator' };
/** AISD internal deadlines: school days before the federal (legal) report due date that each role's part is due. */
export const INTERNAL_DUE_SCHOOL_DAYS: Record<EvalRole, number> = { reportManager: 5, supportEvaluator: 7 };
/** Every speech-language evaluation is peer reviewed; the request goes out this many school days before the internal due date. */
export const PEER_REQUEST_SCHOOL_DAYS = 2;

/** `n` school days before `iso`; weekdays only when the school calendar can't answer (not set up yet). */
function schoolDaysBefore(t: TrackerSettings, iso: string, n: number): string {
  const d = parseISO(iso);
  if (!d) return '';
  const counted = addSchoolDays(t, iso, -n);
  if (counted) return counted;
  let left = n;
  while (left > 0) {
    d.setDate(d.getDate() - 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) left--;
  }
  return toISO(d);
}

/** Internal due date for the SLP's part of an evaluation: 5 (report manager) or 7 (support evaluator) school days before the federal due date. */
export const internalReportDue = (t: TrackerSettings, federal: string, role: EvalRole) =>
  schoolDaysBefore(t, federal, INTERNAL_DUE_SCHOOL_DAYS[role]);

/** Last day to ask a colleague for the peer review: 2 school days before the internal due date. */
export const peerRequestBy = (t: TrackerSettings, internal: string) => schoolDaysBefore(t, internal, PEER_REQUEST_SCHOOL_DAYS);

/** A transfer student's IEP: 20 school days from the day eligibility was verified. */
export function transferIepLimit(t: TrackerSettings, verified: string, absences?: number): string {
  return parseISO(verified) ? addSchoolDays(t, verified, 20 + absenceExtensionDays(absences)) : '';
}

/** The finished IEP to parents: 10 school days from July 1, 2027; before that only "as soon as possible" (''). */
export const iepCopyDue = (t: TrackerSettings, finalized: string) =>
  finalized >= RULES_2027 && parseISO(finalized) ? addSchoolDays(t, finalized, 10) : '';

/** Statutory annual review limit (19 TAC §89.1055(b)): no later than 365 days after the last annual review. */
export const nextAnnualDue = (review: string) => addDaysISO(review, 365);

/**
 * Planner target for the next annual review: 364 days after the held annual review (one day before the
 * 365-day statutory limit, e.g. 2026-12-10 → 2027-12-09; across a leap year 2027-12-10 → 2028-12-08).
 */
export const annualPlanningTarget = (review: string) => addDaysISO(review, 364);

/** Statutory three-year reevaluation limit (IDEA 34 CFR §300.303): same day three years later (Feb 29 clamps to Feb 28). */
export function threeYearsAfter(iso: string): string {
  const d = parseISO(iso);
  if (!d) return '';
  const origMonth = d.getMonth();
  d.setFullYear(d.getFullYear() + 3);
  if (d.getMonth() !== origMonth) d.setDate(0);
  return toISO(d);
}

/**
 * Planner target for the next triennial reevaluation: three calendar years minus one day from the
 * qualifying evaluation anchor (e.g. 2026-12-10 → 2029-12-09).
 * Leap-day behavior: anchors on Feb 29 clamp to Feb 28 for the 3-year statutory limit and target Feb 27
 * (2024-02-29 → statutory 2027-02-28 → target 2027-02-27); anchors on Mar 1 before a leap year target Feb 29
 * (2025-03-01 → statutory 2028-03-01 → target 2028-02-29).
 */
export function triennialPlanningTarget(anchor: string): string {
  const statutory = threeYearsAfter(anchor);
  return statutory ? addDaysISO(statutory, -1) : '';
}
