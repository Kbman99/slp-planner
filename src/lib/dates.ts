// Local-date helpers. All stored dates are 'YYYY-MM-DD' strings in local time.

const DAY_MS = 86_400_000;
export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function today(): Date {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Parse 'YYYY-MM-DD' into a local Date at midnight; null for '' or invalid calendar dates (no rollover). */
export function parseISO(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = +m[1];
  const mo = +m[2] - 1;
  const day = +m[3];
  const d = new Date(y, mo, day);
  return d.getFullYear() === y && d.getMonth() === mo && d.getDate() === day ? d : null;
}

/** Return a stored ISO date only when it represents a real calendar day. */
export const validISO = (s: string | null | undefined): string => s && parseISO(s) ? s : '';

export function toISO(d: Date | null): string {
  if (!d) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const todayISO = () => toISO(today());

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

export function addDaysISO(s: string, n: number): string {
  const d = parseISO(s);
  return d ? toISO(addDays(d, n)) : '';
}

/** Whole days from a to b (b - a), DST-safe. */
export function diffDays(a: Date, b: Date): number {
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS);
}

/** Days from today until s (negative = past); null when unset. */
export function daysUntil(s: string): number | null {
  const d = parseISO(s);
  return d ? diffDays(today(), d) : null;
}

/** Monday = 0 … Sunday = 6 (Sheets WEEKDAY(d, 3)). */
export function weekdayMon0(d: Date): number {
  return (d.getDay() + 6) % 7;
}

export function mondayOf(d: Date): Date {
  return addDays(d, -weekdayMon0(d));
}

/** School year starts July 1 (as in the sheet's billing/quarter math). */
export function schoolYearStart(d: Date): Date {
  return new Date(d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1, 6, 1);
}

/** 'm/d' */
export function fmtMD(s: string | Date): string {
  const d = typeof s === 'string' ? parseISO(s) : s;
  return d ? `${d.getMonth() + 1}/${d.getDate()}` : '';
}

/** 'ddd m/d' */
export function fmtDowMD(s: string | Date): string {
  const d = typeof s === 'string' ? parseISO(s) : s;
  return d ? `${DOW[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}` : '';
}

/** 'm/d/yyyy' */
export function fmtDate(s: string | Date): string {
  const d = typeof s === 'string' ? parseISO(s) : s;
  return d ? `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}` : '';
}

/** 'm/d/yy' */
export function fmtShort(s: string | Date): string {
  const d = typeof s === 'string' ? parseISO(s) : s;
  return d ? `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}` : '';
}

/** Sheets DATEDIF(start, end, "Y"/"YM"/"MD") as {y, m, d}; null if end < start. */
export function dateDiff(start: Date, end: Date): { y: number; m: number; d: number } | null {
  if (end < start) return null;
  let y = end.getFullYear() - start.getFullYear();
  let m = end.getMonth() - start.getMonth();
  let d = end.getDate() - start.getDate();
  if (d < 0) {
    m -= 1;
    // Clamp start's day to the borrowed month's length so month-end DOBs never yield negative days.
    const daysInPrev = new Date(end.getFullYear(), end.getMonth(), 0).getDate();
    d = Math.max(0, daysInPrev - start.getDate()) + end.getDate();
  }
  if (m < 0) {
    y -= 1;
    m += 12;
  }
  return { y, m, d };
}

/** "6y, 2m, 14d" — the sheet's age-at-assessment format; '' if either date missing. */
export function ageString(dob: string, at: string): string {
  const a = parseISO(dob);
  const b = parseISO(at);
  if (!a || !b) return '';
  const r = dateDiff(a, b);
  return r ? `${r.y}y, ${r.m}m, ${r.d}d` : '';
}

/** "6 yrs 2 mos" as of today. */
export function ageNow(dob: string): string {
  const a = parseISO(dob);
  if (!a) return '';
  const r = dateDiff(a, today());
  return r ? `${r.y} yrs ${r.m} mos` : '';
}

/** "in 5 days" / "3 days ago" / "today" */
export function relDays(s: string): string {
  const n = daysUntil(s);
  if (n === null) return '';
  if (n === 0) return 'today';
  return n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`;
}

export const WEEKDAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' } as const;

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const isLeapYear = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

/**
 * True when `iso` is a birthday of someone born on `dob` (both 'YYYY-MM-DD'; the day of birth counts too).
 * Feb 29 birthdays fall on Feb 28 in years without a Feb 29.
 */
export function isBirthday(dob: string, iso: string): boolean {
  if (!parseISO(dob) || !parseISO(iso) || iso < dob) return false;
  const md = dob.slice(4);
  const day = iso.slice(4);
  return day === md || (md === '-02-29' && day === '-02-28' && !isLeapYear(+iso.slice(0, 4)));
}
