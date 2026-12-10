// Texas special-education deadlines (19 TAC §89.1011, §89.1050 and §89.1055). Pure functions.
// Each district may aim for earlier dates; those targets live in Settings and are combined in evals.ts.
import { addDaysISO, parseISO, toISO } from './dates';
import { addSchoolDays, hasSchoolYear, lastDayFor, nextYearStart, schoolDaysBetween, summerEnds } from './schoolDays';
import type { TrackerSettings } from './types';

/** Rule changes adopted in 2026 that start with this date. */
export const RULES_2027 = '2027-07-01';

/** Absences extend a deadline only from this many school days. */
const ABSENCES_COUNT_FROM = 3;
const extraDays = (absences: number | undefined) => ((absences ?? 0) >= ABSENCES_COUNT_FROM ? absences! : 0);

/** Last day to send the ARD notice: 5 school days before, or 10 calendar days from July 1, 2027. */
export function noticeDue(t: TrackerSettings, meeting: string): { date: string; rule: string } {
  if (!parseISO(meeting)) return { date: '', rule: '' };
  return meeting >= RULES_2027
    ? { date: addDaysISO(meeting, -10), rule: '10 calendar days before' }
    : { date: addSchoolDays(t, meeting, -5), rule: '5 school days before' };
}

export interface EvalReportRule {
  date: string;
  /** The rule the date comes from, in words. */
  rule: string;
  /** Consent came 35 to 44 school days before the last day, so the report is due June 30. */
  june30: boolean;
  /** The date rests on next year's calendar, which hasn't been entered yet. */
  estimated: boolean;
}

/** When the written report of an initial evaluation is legally due. */
export function evalReportDue(
  t: TrackerSettings,
  consent: string,
  absences?: number,
  /** Private school, homeschool, or under 5 and not enrolled: absences don't move the date. */
  notEnrolled?: boolean,
): EvalReportRule {
  if (!parseISO(consent)) return { date: '', rule: '', june30: false, estimated: false };
  const extra = notEnrolled ? 0 : extraDays(absences);
  const last = lastDayFor(t, consent);
  const left = last ? schoolDaysBetween(t, consent, last) : Infinity;
  if (left >= 35 && left < 45 && !extra) {
    return { date: `${last.slice(0, 4)}-06-30`, rule: `Consent came ${left} school days before the last day, so it is due June 30`, june30: true, estimated: false };
  }
  const date = addSchoolDays(t, consent, 45 + extra);
  return {
    date,
    rule: extra ? `45 school days after consent, plus ${extra} absences` : '45 school days after consent',
    june30: false,
    estimated: hasSchoolYear(t) && date > t.lastDay && nextYearStart(t).estimated,
  };
}

/** The initial ARD: `days` (30 by law) calendar days after the written report; summer moves it to the 15th school day. */
export function initialArdLimit(t: TrackerSettings, reportDate: string, days = 30): string {
  const date = addDaysISO(reportDate, Math.min(days, 30));
  const start = date && summerEnds(t, date);
  // Count from the day before the first day, so that day is number one.
  return start ? addSchoolDays(t, addDaysISO(start, -1), 15) : date;
}

/** The parent's copy of an initial report: 5 school days before the initial ARD, or June 30 in the end-of-year case. */
export function reportCopyDue(t: TrackerSettings, meeting: string, rule: EvalReportRule): string {
  if (rule.june30) return rule.date;
  return parseISO(meeting) ? addSchoolDays(t, meeting, -5) : '';
}

/** TEA's advice: finish the review of existing data 45 school days before the three-year date. */
export const reedBy = (t: TrackerSettings, triennial: string) => (parseISO(triennial) ? addSchoolDays(t, triennial, -45) : '');

/** A transfer student's IEP: 20 school days from the day eligibility was verified. */
export function transferIepLimit(t: TrackerSettings, verified: string, absences?: number): string {
  return parseISO(verified) ? addSchoolDays(t, verified, 20 + extraDays(absences)) : '';
}

/** The finished IEP to parents: 10 school days from July 1, 2027; before that only "as soon as possible" (''). */
export const iepCopyDue = (t: TrackerSettings, finalized: string) =>
  finalized >= RULES_2027 && parseISO(finalized) ? addSchoolDays(t, finalized, 10) : '';

/** The annual review is due no later than 365 days after the last one. */
export const nextAnnualDue = (review: string) => addDaysISO(review, 365);

/** Same day three years later ('' when unset). */
export function threeYearsAfter(iso: string): string {
  const d = parseISO(iso);
  if (!d) return '';
  d.setFullYear(d.getFullYear() + 3);
  return toISO(d);
}
