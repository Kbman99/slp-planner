// Counting school days: weekdays inside the school year that aren't marked as no school. Pure functions.
import { addDays, addDaysISO, mondayOf, parseISO, toISO } from './dates';
import type { TrackerSettings } from './types';

/** 52 weeks keeps the same weekday, so next year can be projected from this one. */
const YEAR = 364;

/** First day of the next school year: the one entered, else this year's first Monday projected ahead. */
export function nextYearStart(t: TrackerSettings): { date: string; estimated: boolean } {
  if (parseISO(t.nextFirstDay) && t.nextFirstDay! > t.lastDay) return { date: t.nextFirstDay!, estimated: false };
  return { date: addDaysISO(t.firstMonday, YEAR), estimated: true };
}

/** The school year is entered and runs forward; otherwise every weekday counts. */
export const hasSchoolYear = (t: TrackerSettings) =>
  Boolean(parseISO(t.firstMonday) && parseISO(t.lastDay) && t.lastDay > t.firstMonday);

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
  let start = t.firstMonday;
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
  if (t.noSchoolDays.includes(iso) || t.noSchoolWeeks.includes(toISO(mondayOf(d)))) return false;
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
