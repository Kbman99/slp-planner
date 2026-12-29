// Counting school days: weekdays inside the school year that aren't marked as no school. Pure functions.
// 19 TAC §89.1011(i): a school day is never after the last instructional day of one year and before the first of the next.
import { addDays, addDaysISO, diffDays, fmtDate, mondayOf, parseISO, toISO, weekdayMon0 } from './dates';
import { WEEKDAYS, type TrackerSettings, type Weekday } from './types';

/** 52 weeks keeps the same weekday, so next year can be projected from this one. */
const YEAR = 364;

/** A first day further than this from First Monday belongs to another school year (e.g. left from last year). */
const FIRST_DAY_REACH = 60;

/**
 * First instructional day of the entered school year. Uses `firstDay` when it fits the year; otherwise First
 * Monday, which can be a few days too late, so `entered` is false.
 */
export function firstSchoolDay(t: TrackerSettings): { date: string; entered: boolean } {
  const first = parseISO(t.firstDay);
  const last = parseISO(t.lastDay);
  if (first && last && first < last) {
    const monday = parseISO(t.firstMonday);
    if (monday ? Math.abs(diffDays(first, monday)) <= FIRST_DAY_REACH : diffDays(first, last) < YEAR) {
      return { date: t.firstDay!, entered: true };
    }
  }
  return { date: t.firstMonday, entered: false };
}

/** Weekdays off every week. A pattern that leaves no school days is ignored. */
export function weeklyDaysOff(t: TrackerSettings): Weekday[] {
  const off = WEEKDAYS.filter((d) => t.weeklyDaysOff?.includes(d));
  return off.length < WEEKDAYS.length ? off : [];
}

/** True when `iso` falls on a weekday the school never meets. */
export function isWeeklyDayOff(t: TrackerSettings, iso: string): boolean {
  const d = parseISO(iso);
  const wd = d && WEEKDAYS[weekdayMon0(d)];
  return Boolean(wd && weeklyDaysOff(t).includes(wd));
}

/** First day of the next school year: the one entered, else this year's first day projected ahead. */
export function nextYearStart(t: TrackerSettings): { date: string; estimated: boolean } {
  if (parseISO(t.nextFirstDay) && t.nextFirstDay! > t.lastDay) return { date: t.nextFirstDay!, estimated: false };
  return { date: addDaysISO(firstSchoolDay(t).date, YEAR), estimated: true };
}

/** The school year is entered and runs forward; otherwise every weekday counts. */
export function hasSchoolYear(t: TrackerSettings): boolean {
  const start = firstSchoolDay(t).date;
  return Boolean(parseISO(start) && parseISO(t.lastDay) && t.lastDay > start);
}

/** True when `iso` falls in a projected future school year (either next year without `nextFirstDay`, or beyond next year). */
export function isEstimatedSchoolDate(t: TrackerSettings, iso: string): boolean {
  if (!hasSchoolYear(t) || !parseISO(iso)) return false;
  if (iso > addDaysISO(t.lastDay, YEAR)) return true;
  if (iso > t.lastDay) return nextYearStart(t).estimated;
  return false;
}

/** The school year that `iso` falls in, or the next one when it falls in summer; other years are projected. */
function yearAround(t: TrackerSettings, iso: string): { start: string; last: string } {
  let last = t.lastDay;
  let start = firstSchoolDay(t).date;
  while (last < iso) [start, last] = [addDaysISO(start, YEAR), addDaysISO(last, YEAR)];
  while (addDaysISO(last, -YEAR) >= iso) [start, last] = [addDaysISO(start, -YEAR), addDaysISO(last, -YEAR)];
  return { start: last === addDaysISO(t.lastDay, YEAR) ? nextYearStart(t).date : start, last };
}

/** Last instructional day of the school year that `iso` falls in or leads up to ('' without a calendar). */
export const lastDayFor = (t: TrackerSettings, iso: string) =>
  hasSchoolYear(t) && parseISO(iso) ? yearAround(t, iso).last : '';

/** For a date in summer, the first day of the school year after it; '' when school is in session. */
export function summerEnds(t: TrackerSettings, iso: string): string {
  if (!hasSchoolYear(t) || !parseISO(iso)) return '';
  const { start } = yearAround(t, iso);
  return iso < start ? start : '';
}

export function isSchoolDay(t: TrackerSettings, iso: string): boolean {
  const d = parseISO(iso);
  if (!d) return false;
  const wd = d.getDay();
  if (wd === 0 || wd === 6) return false;
  if (t.noSchoolDays.includes(iso) || t.noSchoolWeeks.includes(toISO(mondayOf(d))) || isWeeklyDayOff(t, iso)) return false;
  return !summerEnds(t, iso);
}

/** Stops a walk that can't finish, e.g. a calendar with every week marked off. */
const MAX_WALK = 1500;

/** The nth school day after `iso` (n > 0) or before it (n < 0); '' when there is no such day. */
export function addSchoolDays(t: TrackerSettings, iso: string, n: number): string {
  let d = parseISO(iso);
  if (!d || !n) return d ? iso : '';
  const step = Math.sign(n);
  let left = Math.abs(Math.round(n));
  for (let i = 0; i < MAX_WALK; i++) {
    d = addDays(d, step);
    if (isSchoolDay(t, toISO(d)) && --left === 0) return toISO(d);
  }
  return '';
}

/** School days after `from`, up to and including `to`. */
export function schoolDaysBetween(t: TrackerSettings, from: string, to: string): number {
  const end = parseISO(to);
  let d = parseISO(from);
  let n = 0;
  if (!d || !end) return 0;
  for (d = addDays(d, 1); d <= end; d = addDays(d, 1)) if (isSchoolDay(t, toISO(d))) n++;
  return n;
}

/** What a school-day count needs from the calendar and doesn't have. */
export type CalendarGap = 'no-calendar' | 'past-year' | 'first-day' | 'no-days-off' | 'next-start' | 'next-days-off';

/** Calendar details missing for a count between two dates, in either order. */
export function calendarGaps(t: TrackerSettings, a: string, b: string): CalendarGap[] {
  if (!parseISO(a) || !parseISO(b)) return [];
  if (!hasSchoolYear(t)) return ['no-calendar'];
  const [from, to] = a <= b ? [a, b] : [b, a];
  const first = firstSchoolDay(t);
  const next = nextYearStart(t);
  const off = [...t.noSchoolDays, ...t.noSchoolWeeks];
  const gaps: CalendarGap[] = [];
  if (from < addDaysISO(t.lastDay, -YEAR)) gaps.push('past-year');
  if (from <= t.lastDay && to >= first.date) {
    if (!first.entered && from < first.date) gaps.push('first-day');
    if (!off.some((d) => d >= toISO(mondayOf(parseISO(first.date)!)) && d <= t.lastDay)) gaps.push('no-days-off');
  }
  if (isEstimatedSchoolDate(t, to)) gaps.push('next-start');
  else if (to > next.date && !off.some((d) => d >= next.date)) gaps.push('next-days-off');
  return gaps;
}

/** The date could move once the calendar is filled in. Next year's days off alone only add a note. */
export const isEstimatedCount = (t: TrackerSettings, a: string, b: string) =>
  calendarGaps(t, a, b).some((g) => g !== 'next-days-off');

/** Plain-language note on what the calendar is missing for a count between two dates; '' when nothing is. */
export function calendarNote(t: TrackerSettings, a: string, b: string): string {
  const text: Record<CalendarGap, string> = {
    'no-calendar': 'No school calendar is entered yet, so only weekends are skipped.',
    'past-year': 'Part of this count is in an earlier school year, which is estimated.',
    'first-day': `The first day of school isn't entered, so counting starts on First Monday (${fmtDate(t.firstMonday)}). The real date may be earlier.`,
    'no-days-off': 'Estimated until this year’s holidays are entered.',
    'next-start': "Next year's first day isn't entered, so it is estimated.",
    'next-days-off': "Next year's holidays and breaks aren't entered.",
  };
  const gaps = calendarGaps(t, a, b);
  if (gaps.includes('no-days-off') && gaps.includes('next-start')) {
    text['no-days-off'] = 'Estimated until this year’s holidays and next year’s first day are entered.';
    text['next-start'] = '';
  }
  return gaps.map((g) => text[g]).filter(Boolean).join(' ');
}

export interface SchoolDayBreakdown {
  schoolDays: number;
  breakWeeks: number;
  singleDaysOff: number;
  weeklyDaysOff: number;
  summerDays: number;
}

/**
 * Breakdown of school days and skipped non-weekend days after `from` through `to` (inclusive).
 * Used to explain why a calculated legal deadline landed on a given date.
 */
export function schoolDayBreakdown(t: TrackerSettings, from: string, to: string): SchoolDayBreakdown {
  const start = parseISO(from);
  const end = parseISO(to);
  const out: SchoolDayBreakdown = { schoolDays: 0, breakWeeks: 0, singleDaysOff: 0, weeklyDaysOff: 0, summerDays: 0 };
  if (!start || !end || end <= start) return out;
  const breakWeekMondays = new Set<string>();
  for (let d = addDays(start, 1); d <= end; d = addDays(d, 1)) {
    const wd = d.getDay();
    if (wd === 0 || wd === 6) continue;
    const iso = toISO(d);
    if (summerEnds(t, iso)) {
      out.summerDays++;
    } else if (t.noSchoolWeeks.includes(toISO(mondayOf(d)))) {
      breakWeekMondays.add(toISO(mondayOf(d)));
    } else if (isWeeklyDayOff(t, iso)) {
      out.weeklyDaysOff++;
    } else if (t.noSchoolDays.includes(iso)) {
      out.singleDaysOff++;
    } else {
      out.schoolDays++;
    }
  }
  out.breakWeeks = breakWeekMondays.size;
  return out;
}

/** Concise human-readable summary of non-weekend days skipped between `from` and `to`, or '' when none were skipped. */
export function schoolDayBreakdownText(t: TrackerSettings, from: string, to: string): string {
  const b = schoolDayBreakdown(t, from, to);
  const parts: string[] = [];
  if (b.breakWeeks) parts.push(`${b.breakWeeks} break ${b.breakWeeks === 1 ? 'week' : 'weeks'}`);
  if (b.singleDaysOff) parts.push(`${b.singleDaysOff} ${b.singleDaysOff === 1 ? 'day off' : 'days off'}`);
  if (b.weeklyDaysOff) parts.push(`${b.weeklyDaysOff} weekly ${b.weeklyDaysOff === 1 ? 'day off' : 'days off'}`);
  if (b.summerDays) parts.push(`summer break`);
  return parts.length ? `Skipped ${parts.join(', ')}.` : '';
}
