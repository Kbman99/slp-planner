// The layered weekly schedule behind Availability and planned sessions:
// grade schedule (every day, with day changes) → a student's own exceptions → planned sessions on top.

import { addDays, addDaysISO, diffDays, fmtMD, mondayOf, parseISO, todayISO, toISO, validISO, weekdayMon0 } from './dates';
import { canHaveSessions, fullName, listName, listShortName } from './people';
import { hasSchoolYear, isSchoolDay } from './schoolDays';
import { overlappingCommitments, timedCommitmentLabel, type TimedCommitment } from './timedCommitments';
import { WEEKDAYS, type AppData, type AvailabilityRow, type PlannedSession, type Student, type Weekday } from './types';

/** The stored availability grid: 5-minute slots from 7:00 to 4:00. The school day shown is a window of it (settings.schoolDay). */
export const SCHEDULE_START = 7 * 60;
export const GRID_MIN = 5;
export const SCHEDULE_SLOTS = 108;
/** The calendar's step: where sessions snap when dragged, and how far apart suggested start times are. */
export const SLOT_MIN = 15;
/** Grids saved before 5-minute slots: 36 slots of 15 minutes. */
const LEGACY_GRID_MIN = 15;
const LEGACY_SLOTS = 36;
/** The furthest a repeating plan's preview checks bookings and availability. */
export const PLAN_CHECK_DAYS = 56;
/** A slot marked free on purpose, over a busy layer below. */
export const FREE_SLOT = 'free';
/** The planner sheet's grid: 27 slots from 8:00. */
export const SHEET_START = 8 * 60;
export const SHEET_SLOT_COUNT = 27;

export const DEFAULT_SCHOOL_DAY = { start: 8 * 60, end: 14 * 60 + 45 };

export const WEEKDAY_LABEL: Record<Weekday, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };

/** Which layer a slot's value came from. */
export type Layer = 'student' | 'studentDay' | 'grade' | 'gradeDay' | '';

export const blankSlots = () => Array<string>(SCHEDULE_SLOTS).fill('');

/** Slot index holding minute `min` (may be outside 0..SCHEDULE_SLOTS-1). */
export const slotOf = (min: number) => Math.floor((min - SCHEDULE_START) / GRID_MIN);
export const minOf = (slot: number) => SCHEDULE_START + slot * GRID_MIN;

/** "10:15", "1:30": the school-day clock, no am/pm (as on the sheet). */
export function fmtClock(min: number): string {
  const h = Math.floor(min / 60);
  return `${h > 12 ? h - 12 : h}:${String(min % 60).padStart(2, '0')}`;
}

/** Minutes after midnight as "HH:MM" for a time input. */
export const toTimeInput = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** "HH:MM" from a time input as minutes after midnight; null when cleared or invalid. */
export function fromTimeInput(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "10:15–10:45" */
export const fmtRange = (start: number, minutes: number) => `${fmtClock(start)}–${fmtClock(start + minutes)}`;

/** The school day's slot range [from, to) within the stored grid. */
export function daySlots(data: AppData): { from: number; to: number } {
  const { start, end } = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const from = Math.max(0, slotOf(start));
  const to = Math.min(SCHEDULE_SLOTS, Math.max(from + 1, Math.ceil((end - SCHEDULE_START) / GRID_MIN)));
  return { from, to };
}

/** 'mon'…'fri' for a date; null on a weekend. */
export function weekdayOf(iso: string): Weekday | null {
  const d = parseISO(iso);
  if (!d) return null;
  return WEEKDAYS[weekdayMon0(d)] ?? null;
}

const GRADE_ALIASES: Record<string, string> = {
  k: 'k',
  kg: 'k',
  kinder: 'k',
  kindergarten: 'k',
  pk: 'pk',
  prek: 'pk',
  preschool: 'pk',
  prekindergarten: 'pk',
};

/** Loose grade key so a student's "K" finds the "KG" row and "1" finds "1st". */
export function gradeKey(g: string): string {
  const s = g.toLowerCase().replace(/[^a-z0-9]/g, '');
  const n = /^(\d+)(st|nd|rd|th)?$/.exec(s);
  if (n) return String(Number(n[1]));
  return GRADE_ALIASES[s] ?? s;
}

export function gradeRowFor(rows: AvailabilityRow[], grade: string): AvailabilityRow | undefined {
  if (!grade) return undefined;
  const key = gradeKey(grade);
  return rows.find((r) => r.kind === 'grade' && r.grade && gradeKey(r.grade) === key);
}

export const studentRowFor = (rows: AvailabilityRow[], studentId: string) =>
  rows.find((r) => r.kind === 'student' && r.studentId === studentId);

/** One row's own value at slot i on `day` ('all' = the every-day layer only). */
function own(row: AvailabilityRow | undefined, day: Weekday | 'all', i: number): { v: string; layer: 'day' | 'all' | '' } {
  if (!row) return { v: '', layer: '' };
  const d = day === 'all' ? '' : (row.days[day]?.[i] ?? '');
  if (d) return { v: d, layer: 'day' };
  const a = row.slots[i] ?? '';
  return a ? { v: a, layer: 'all' } : { v: '', layer: '' };
}

/** A grade row's schedule on `day`: category ids, '' = free. */
export function gradeDay(row: AvailabilityRow | undefined, day: Weekday | 'all'): string[] {
  return Array.from({ length: SCHEDULE_SLOTS }, (_, i) => {
    const v = own(row, day, i).v;
    return v === FREE_SLOT ? '' : v;
  });
}

/** A student's effective schedule on `day`, layer by layer: category ids ('' = free) and where each came from. */
export function studentDay(
  data: AppData,
  student: Pick<Student, 'id' | 'grade'>,
  day: Weekday | 'all',
): { slots: string[]; from: Layer[] } {
  const mine = studentRowFor(data.availability, student.id);
  const grade = gradeRowFor(data.availability, student.grade);
  const slots: string[] = [];
  const from: Layer[] = [];
  for (let i = 0; i < SCHEDULE_SLOTS; i++) {
    const s = own(mine, day, i);
    const g = s.v ? { v: '', layer: '' as const } : own(grade, day, i);
    const v = s.v || g.v;
    slots.push(v === FREE_SLOT ? '' : v);
    from.push(s.v ? (s.layer === 'day' ? 'studentDay' : 'student') : g.v ? (g.layer === 'day' ? 'gradeDay' : 'grade') : '');
  }
  return { slots, from };
}

/** The weekdays a plan falls on. */
export function planDays(p: PlannedSession): Weekday[] {
  const first = weekdayOf(p.date);
  if (p.everyWeeks === 0) return first ? [first] : [];
  return p.weekdays.length ? p.weekdays : first ? [first] : [];
}

/** True when the plan has a session on date `iso` (No School weeks and days skipped; `lastDay` ends open-ended plans). */
export function occursOn(p: PlannedSession, iso: string, noSchoolWeeks: string[] = [], lastDay = '', noSchoolDays: string[] = []): boolean {
  if (!p.date || !iso || iso < p.date) return false;
  if (p.everyWeeks === 0) return iso === p.date && !!parseISO(iso);
  const end = validISO(p.until) || validISO(lastDay);
  if (end && iso > end) return false;
  const start = parseISO(p.date);
  const d = parseISO(iso);
  if (!start || !d) return false;
  const wd = WEEKDAYS[weekdayMon0(d)];
  if (!wd || !planDays(p).includes(wd)) return false;
  const monday = mondayOf(d);
  if (noSchoolWeeks.includes(toISO(monday)) || noSchoolDays.includes(iso)) return false;
  const weeks = Math.round(diffDays(mondayOf(start), monday) / 7);
  return weeks % p.everyWeeks === 0;
}

/**
 * Effective dismissal cutoff date ('YYYY-MM-DD') for a currently dismissed student's plan participation:
 * the latest valid recorded dismissal date if one exists, otherwise `asOf` (defaults to today).
 * Returns '' for active (non-dismissed) students, ignoring any stale dismissal records.
 */
export function dismissalCutoff(
  data: Pick<AppData, 'dismissals'>,
  student: Pick<Student, 'id' | 'dismissed'>,
  asOf = todayISO(),
): string {
  if (!student.dismissed) return '';
  let latest = '';
  for (const d of data.dismissals) {
    if (d.studentId !== student.id || !parseISO(d.date)) continue;
    if (!latest || d.date > latest) latest = d.date;
  }
  return latest || asOf;
}

/**
 * True when `student` can participate in planned sessions on `iso`:
 * enrolled by `iso`, and before their effective dismissal cutoff when currently marked dismissed.
 */
export function canParticipateInPlans(
  data: Pick<AppData, 'dismissals'>,
  student: Pick<Student, 'id' | 'dismissed' | 'enrolled' | 'enrolledDate'>,
  iso: string,
  asOf = todayISO(),
): boolean {
  if (!canHaveSessions(student, iso)) return false;
  const cutoff = dismissalCutoff(data, student, asOf);
  return !cutoff || iso < cutoff;
}

/**
 * Raw participant IDs on `plan` for occurrence date `iso`, applying any single-date `participantExceptions[iso]`
 * without checking student existence or enrollment/dismissal eligibility.
 * Preserves template order, removes any IDs in `remove`, then appends unique IDs from `add`.
 */
export function occurrenceStudentIds(plan: PlannedSession, iso: string): string[] {
  const ex = iso ? plan.participantExceptions?.[iso] : undefined;
  if (!ex) return plan.studentIds;
  const remove = ex.remove?.length ? new Set(ex.remove) : null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of plan.studentIds) {
    if (!id || seen.has(id) || remove?.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  if (ex.add?.length) {
    for (const id of ex.add) {
      if (!id || seen.has(id) || remove?.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Effective eligible student IDs for `plan` on occurrence date `iso`:
 * applies any single-date participant exception and filters to known students eligible to participate on `iso`.
 */
export function effectivePlanStudentIds(
  data: Pick<AppData, 'students' | 'dismissals'>,
  plan: PlannedSession,
  iso: string,
  asOf = todayISO(),
): string[] {
  const rawIds = occurrenceStudentIds(plan, iso);
  if (!rawIds.length) return [];
  const studentsById = new Map(data.students.map((s) => [s.id, s]));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of rawIds) {
    if (seen.has(id)) continue;
    const s = studentsById.get(id);
    if (!s || !canParticipateInPlans(data, s, iso, asOf)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Plans with a session on `iso`, by start time, listing only known students eligible to participate by then
 * (applying single-date participant exceptions, enrollment, and any effective dismissal cutoff).
 * A plan with no eligible students on `iso` (moved out, unenrolled, dismissed, or dangling IDs) isn't included.
 */
export function plansOn(data: AppData, iso: string, asOf = todayISO()): PlannedSession[] {
  const t = data.settings.tracker;
  const eligible = new Set(data.students.filter((s) => canParticipateInPlans(data, s, iso, asOf)).map((s) => s.id));
  const schoolOpen = isSchoolDay(t, iso);
  return data.plannedSessions
    .filter((p) => (schoolOpen || p.everyWeeks === 0) && occursOn(p, iso, t.noSchoolWeeks, t.lastDay, t.noSchoolDays))
    .flatMap((p) => {
      const seen = new Set<string>();
      const studentIds: string[] = [];
      for (const id of occurrenceStudentIds(p, iso)) {
        if (seen.has(id) || !eligible.has(id)) continue;
        seen.add(id);
        studentIds.push(id);
      }
      if (!studentIds.length) return [];
      const same = studentIds.length === p.studentIds.length && studentIds.every((id, i) => id === p.studentIds[i]);
      return [same ? p : { ...p, studentIds }];
    })
    .sort((a, b) => a.start - b.start);
}

export interface Conflict {
  studentId: string;
  /** A busy category on the student's schedule … */
  categoryId?: string;
  /** … or another planned session (same student, or clinician booked with another group). */
  planId?: string;
  /** True when another planned session overlaps the clinician's time with a disjoint set of students. */
  clinician?: boolean;
  /** Participants actually eligible for the overlapping booking on this date. */
  clinicianStudentIds?: string[];
  /**
   * … or a timed IEP meeting or eval assessment holding the clinician's time (`studentId` is ''; `clinician` is unset).
   * `commitment.tentative` marks a Tentative ARD: still a warning, worded as tentative.
   */
  commitment?: TimedCommitment;
  start: number;
  end: number;
}

/**
 * Timed meetings and assessments on `iso` that overlap [start, start+minutes), as clinician-time conflicts.
 * Shared by planConflicts and the move engines' weekend/closure paths so every check sees the same commitments.
 */
export function commitmentConflicts(
  data: Pick<AppData, 'iepMeetings' | 'caseloadEvals' | 'initialEvals' | 'students'>,
  iso: string,
  start: number,
  minutes: number,
): Conflict[] {
  return overlappingCommitments(data, iso, start, minutes).map((c) => ({
    studentId: '',
    commitment: c,
    start: Math.max(c.start, start),
    end: Math.min(c.start + c.minutes, start + minutes),
  }));
}

/**
 * Where a plan runs into a student's schedule, another plan (including disjoint groups booking the clinician), or a timed
 * IEP meeting / eval assessment on `day`. Other plans are matched by the exact date, single-date participant exceptions,
 * and enrollment; commitments by their own date and local time. Warnings only: nothing here blocks saving.
 */
export function planConflicts(data: AppData, plan: PlannedSession, day: Weekday, iso: string, asOf = todayISO()): Conflict[] {
  const out: Conflict[] = [];
  const seen = new Set<string>();
  const participants: Student[] = [];
  for (const id of occurrenceStudentIds(plan, iso)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const s = data.students.find((x) => x.id === id);
    if (s && canParticipateInPlans(data, s, iso, asOf)) participants.push(s);
  }
  if (!participants.length) return out;
  const from = slotOf(plan.start);
  const to = slotOf(plan.start + plan.minutes - 1) + 1;
  const others = plansOn(data, iso, asOf).filter(
    (o) =>
      o.id !== plan.id &&
      o.start < plan.start + plan.minutes &&
      plan.start < o.start + o.minutes,
  );
  const planSet = new Set(participants.map((s) => s.id));
  for (const s of participants) {
    const id = s.id;
    const { slots } = studentDay(data, s, day);
    let run: Conflict | null = null;
    for (let i = from; i < to; i++) {
      const cat = i >= 0 && i < SCHEDULE_SLOTS ? slots[i] : '';
      if (cat && run && run.categoryId === cat) run.end = minOf(i + 1);
      else if (cat) out.push((run = { studentId: id, categoryId: cat, start: minOf(i), end: minOf(i + 1) }));
      else run = null;
    }
    for (const o of others) {
      if (o.studentIds.includes(id))
        out.push({ studentId: id, planId: o.id, start: Math.max(o.start, plan.start), end: Math.min(o.start + o.minutes, plan.start + plan.minutes) });
    }
  }
  for (const o of others) {
    if (!o.studentIds.some((sid) => planSet.has(sid))) {
      out.push({
        studentId: '',
        clinician: true,
        clinicianStudentIds: o.studentIds,
        planId: o.id,
        start: Math.max(o.start, plan.start),
        end: Math.min(o.start + o.minutes, plan.start + plan.minutes),
      });
    }
  }
  out.push(...commitmentConflicts(data, iso, plan.start, plan.minutes));
  return out;
}

/**
 * "Theo N.: Lunch 11:00–11:30", "Clinician booked (Maya L.): 10:15–10:30" or "Tentative ARD (Maya L.): 10:00–10:30"
 * lines for a plan's conflicts.
 */
export function conflictLines(data: AppData, conflicts: Conflict[]): string[] {
  const cats = new Map(data.availabilityCategories.map((c) => [c.id, c.name]));
  const short = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? listShortName(data, s) : 'Unknown student';
  };
  const personShort = (id: string) => {
    if (!id) return '';
    const s = data.students.find((x) => x.id === id);
    if (s) return listShortName(data, s);
    const e = data.initialEvals.find((x) => x.id === id);
    if (!e) return '';
    const added = e.addedStudentId ? data.students.find((x) => x.id === e.addedStudentId) : undefined;
    return listShortName(data, added ?? e);
  };
  return conflicts.map((c) => {
    if (c.commitment) {
      const who = personShort(c.commitment.personId);
      return `${timedCommitmentLabel(c.commitment)}${who ? ` (${who})` : ''}: ${fmtClock(c.start)}–${fmtClock(c.end)}`;
    }
    if (c.clinician) {
      const who = c.clinicianStudentIds?.map(short).join(', ') ?? '';
      return `Clinician booked${who ? ` (${who})` : ''}: ${fmtClock(c.start)}–${fmtClock(c.end)}`;
    }
    const what = c.categoryId ? cats.get(c.categoryId) || 'Busy' : 'Another planned session';
    return `${short(c.studentId)}: ${what} ${fmtClock(c.start)}–${fmtClock(c.end)}`;
  });
}

/** First date of each distinct conflict within a repeating plan's dated preview. */
export function recurringPlanWarnings(data: AppData, plan: PlannedSession, from: string, asOf = todayISO()): string[] {
  const start = plan.date > from ? plan.date : from;
  const end = addDaysISO(start, PLAN_CHECK_DAYS);
  const studentsById = new Map(data.students.map((s) => [s.id, s]));
  const firstOccurrence = new Map<string, string>();
  for (const date of occurrences(data, plan, start, end)) {
    const weekday = weekdayOf(date);
    if (!weekday || !isSchoolDay(data.settings.tracker, date)) continue;
    const studentIds = occurrenceStudentIds(plan, date).filter((id) => {
      const s = studentsById.get(id);
      return !!s && canParticipateInPlans(data, s, date, asOf);
    });
    if (!studentIds.length) continue;
    for (const line of conflictLines(data, planConflicts(data, { ...plan, studentIds }, weekday, date, asOf))) {
      if (!firstOccurrence.has(line)) firstOccurrence.set(line, date);
    }
  }
  return Array.from(firstOccurrence, ([line, date]) => `${fmtMD(date)} · ${line}`);
}

/** True when a row has any painted slot on its every-day layer or any weekday override. */
export const hasPaint = (r: AvailabilityRow | undefined): boolean =>
  !!r && (r.slots.some(Boolean) || Object.values(r.days).some((s) => s?.some(Boolean)));

/** True when a student has at least some availability painted on their own row or their matching grade row. */
export function hasAvailabilityInfo(data: AppData, student: Pick<Student, 'id' | 'grade'>): boolean {
  return hasPaint(studentRowFor(data.availability, student.id)) || hasPaint(gradeRowFor(data.availability, student.grade));
}

export interface SessionSuggestion {
  date: string;
  start: number;
  minutes: number;
  weekday: Weekday;
  /** Exact occurrence dates checked free in the finite window. */
  checkedDates: string[];
  repeating: boolean;
  /**
   * Tentative ARDs this start would overlap, one line per checked date and meeting, prefixed with the date like
   * recurringPlanWarnings ("<date> · Tentative ARD (Maya L.): 10:00–10:30"). Present only when non-empty: tentative
   * meetings warn, while confirmed meetings and assessments rule a start out.
   */
  warnings?: string[];
}

export interface SuggestionOptions {
  /** Ignore times that had already passed when the planner checked availability. */
  notBefore?: Date;
  /** Reference date ('YYYY-MM-DD') for undated dismissal cutoffs (defaults to `notBefore`'s date or today). */
  asOf?: string;
  /** Max suggestions to return (default 5). */
  limit?: number;
  /** Calendar days on/after draft.date to search for candidate starts (default 14). */
  maxSearchDays?: number;
  /** Max occurrences to verify for a repeating plan within a finite 56-day window (default 4). */
  repeatOccurrences?: number;
  /** Minute increment between candidate starts (default 15). */
  stepMinutes?: number;
  /** Max suggestions taken from any single day so multiple days can appear (default 3). */
  maxPerDay?: number;
}

export interface SuggestionResult {
  suggestions: SessionSuggestion[];
  scope: string;
  missingAvailability: { studentId: string; name: string }[];
  unenrolled: { studentId: string; name: string; enrolledDate?: string }[];
  blockedReason?: string;
}

/**
 * Suggest a small list of actionable start dates & times on/after `draft.date` using exact-date clinician-wide
 * booked sessions (including disjoint groups), timed meetings and assessments, student + grade day-override
 * availability, enrollment, and school hours. Confirmed timed commitments rule a start out; a Tentative ARD leaves it in
 * with `warnings`. Excludes `draft.id`, refuses to guess when availability info is missing, and checks only a finite
 * bounded window.
 */
export function suggestSessionStarts(data: AppData, draft: PlannedSession, opts: SuggestionOptions = {}): SuggestionResult {
  const limit = opts.limit ?? 5;
  const maxSearchDays = opts.maxSearchDays ?? 14;
  const repeatOccurrences = opts.repeatOccurrences ?? 4;
  const stepMinutes = opts.stepMinutes ?? SLOT_MIN;
  const maxPerDay = opts.maxPerDay ?? 3;

  const empty = (scope: string, blockedReason?: string, extra?: Partial<SuggestionResult>): SuggestionResult => ({
    suggestions: [],
    scope,
    missingAvailability: [],
    unenrolled: [],
    blockedReason,
    ...extra,
  });

  if (!draft.studentIds.length) return empty('Pick at least one student to see open times.');
  if (!draft.date || !parseISO(draft.date)) return empty('Pick a start date to check open times.', 'Pick a valid start date first.');
  if (!draft.minutes || draft.minutes <= 0) return empty('Enter a session length to check open times.', 'Enter a session length in minutes.');

  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const earliestStart = Math.max(schoolDay.start, SCHEDULE_START);
  const latestEnd = Math.min(schoolDay.end, SCHEDULE_START + SCHEDULE_SLOTS * GRID_MIN);
  if (draft.minutes > latestEnd - earliestStart) {
    return empty(
      `School day is ${fmtClock(earliestStart)}–${fmtClock(latestEnd)}.`,
      `Shorten the session to fit the school day, ${fmtClock(earliestStart)}–${fmtClock(latestEnd)}.`,
    );
  }

  const students: Student[] = [];
  for (const id of draft.studentIds) {
    const s = data.students.find((x) => x.id === id);
    if (s) students.push(s);
  }
  if (!students.length) return empty('Pick at least one student to see open times.');

  const tracker = data.settings.tracker;
  const repeating = draft.everyWeeks > 0;
  const earliestDate = opts.notBefore ? toISO(opts.notBefore) : '';
  const asOf = opts.asOf ?? (earliestDate || todayISO());
  const earliestMinute = opts.notBefore ? opts.notBefore.getHours() * 60 + opts.notBefore.getMinutes() + opts.notBefore.getSeconds() / 60 : 0;
  const searchStart = draft.date > earliestDate ? draft.date : earliestDate;
  let searchEnd = addDaysISO(searchStart, maxSearchDays);
  const capEnd = (() => {
    let c = '';
    if (repeating) c = validISO(draft.until);
    if (hasSchoolYear(tracker) && searchStart <= tracker.lastDay) {
      c = c && c < tracker.lastDay ? c : tracker.lastDay;
    }
    return c;
  })();
  if (capEnd && capEnd < searchEnd) searchEnd = capEnd;
  if (!searchEnd || searchEnd < searchStart) {
    return empty(
      `Checked from ${fmtMD(searchStart)}.`,
      'The selected date is after the plan end date or the end of the school year.',
    );
  }

  const cutoffs = new Map(students.map((s) => [s.id, dismissalCutoff(data, s, asOf)]));
  const eligibleStudents = students.filter((s) => {
    const cutoff = cutoffs.get(s.id);
    return !cutoff || searchStart < cutoff;
  });
  if (!eligibleStudents.length) {
    const who = students.map((s) => listName(data, s)).join(', ');
    return empty(
      `Checked from ${fmtMD(searchStart)}.`,
      `No active students to schedule: ${who} ${students.length === 1 ? 'is' : 'are'} dismissed.`,
    );
  }

  const missingAvailability = eligibleStudents
    .filter((s) => !hasAvailabilityInfo(data, s))
    .map((s) => ({ studentId: s.id, name: listName(data, s) }));
  if (missingAvailability.length > 0) {
    const who = missingAvailability.map((m) => m.name).join(', ');
    return empty(
      'Add availability for each student to see suggested times.',
      `In Availability, add a schedule for ${who} or their grade.`,
      { missingAvailability },
    );
  }

  const unenrolled = eligibleStudents
    .filter((s) => {
      const cutoff = cutoffs.get(s.id);
      const lastEligibleDate = cutoff && cutoff <= searchEnd ? addDaysISO(cutoff, -1) : searchEnd;
      return !canHaveSessions(s, lastEligibleDate);
    })
    .map((s) => ({ studentId: s.id, name: listName(data, s), enrolledDate: s.enrolledDate || undefined }));
  if (unenrolled.length > 0) {
    const who = unenrolled.map((u) => (u.enrolledDate ? `${u.name} (enrolls ${fmtMD(u.enrolledDate)})` : `${u.name} (pending enrollment)`)).join(', ');
    return empty(
      `Checked school days ${fmtMD(searchStart)}–${fmtMD(searchEnd)}.`,
      `Not enrolled during ${fmtMD(searchStart)}–${fmtMD(searchEnd)}: ${who}.`,
      { unenrolled },
    );
  }

  const repeatLabel = draft.everyWeeks === 1 ? 'weekly' : `every-${draft.everyWeeks}-week`;
  const scope = repeating
    ? `Start times checked for ${fmtMD(searchStart)}–${fmtMD(searchEnd)}, ${fmtClock(earliestStart)}–${fmtClock(latestEnd)}. We checked availability, enrollment, sessions and meetings for up to ${repeatOccurrences} ${draft.everyWeeks === 1 ? 'weeks' : `${repeatLabel} dates`}.`
    : `Checked open school days ${fmtMD(searchStart)}–${fmtMD(searchEnd)} (${fmtClock(earliestStart)}–${fmtClock(latestEnd)}) against student availability, enrollment, your booked sessions, and timed meetings.`;

  const activeOn = (iso: string): Student[] =>
    eligibleStudents.filter((s) => {
      const cutoff = cutoffs.get(s.id);
      return !cutoff || iso < cutoff;
    });

  // Cache exact-date booked plans (excluding draft.id) and per-student weekday slots for speed.
  const bookedCache = new Map<string, PlannedSession[]>();
  const bookedOn = (iso: string): PlannedSession[] => {
    let list = bookedCache.get(iso);
    if (!list) {
      list = plansOn(data, iso, asOf).filter((o) => o.id !== draft.id);
      bookedCache.set(iso, list);
    }
    return list;
  };
  const slotCache = new Map<string, string[]>();
  const studentSlotsOn = (s: Student, wd: Weekday): string[] => {
    const key = `${s.id}:${wd}`;
    let slots = slotCache.get(key);
    if (!slots) {
      slots = studentDay(data, s, wd).slots;
      slotCache.set(key, slots);
    }
    return slots;
  };

  // Timed commitments overlapping a candidate: confirmed ones rule it out, tentative ones are collected as warnings.
  const tentativeOn = (iso: string, start: number): Conflict[] | null => {
    const hits = commitmentConflicts(data, iso, start, draft.minutes);
    if (hits.some((c) => !c.commitment!.tentative)) return null;
    return hits;
  };

  const fitsOnDate = (iso: string, start: number): boolean => {
    const wd = weekdayOf(iso);
    if (!wd || !isSchoolDay(tracker, iso)) return false;
    const active = activeOn(iso);
    if (!active.length) return false;
    const end = start + draft.minutes;
    const fromSlot = slotOf(start);
    const toSlot = slotOf(end - 1);
    if (fromSlot < 0 || toSlot >= SCHEDULE_SLOTS) return false;
    for (const s of active) {
      if (!canHaveSessions(s, iso)) return false;
      const slots = studentSlotsOn(s, wd);
      for (let i = fromSlot; i <= toSlot; i++) {
        if (slots[i]) return false;
      }
    }
    for (const o of bookedOn(iso)) {
      if (o.start < end && start < o.start + o.minutes) return false;
    }
    return tentativeOn(iso, start) !== null;
  };

  const suggestions: SessionSuggestion[] = [];
  const startDate = parseISO(searchStart)!;
  const endDate = parseISO(searchEnd)!;

  for (let d = startDate; d <= endDate && suggestions.length < limit; d = addDays(d, 1)) {
    const iso = toISO(d);
    const wd = weekdayOf(iso);
    if (!wd || !isSchoolDay(tracker, iso)) continue;
    if (repeating && draft.weekdays.length > 0 && !draft.weekdays.includes(wd)) continue;
    const activeToday = activeOn(iso);
    if (!activeToday.length || !activeToday.every((s) => canHaveSessions(s, iso))) continue;

    let checkedDates: string[];
    if (!repeating) {
      checkedDates = [iso];
    } else {
      const candPlan: PlannedSession = {
        ...draft,
        date: iso,
        weekdays: draft.weekdays.length ? draft.weekdays : [wd],
      };
      const repeatHorizon = addDaysISO(iso, PLAN_CHECK_DAYS);
      const occEnd = capEnd && capEnd < repeatHorizon ? capEnd : repeatHorizon;
      checkedDates = [];
      for (const occ of occurrences(data, candPlan, iso, occEnd)) {
        if (!isSchoolDay(tracker, occ)) continue;
        checkedDates.push(occ);
        if (checkedDates.length >= repeatOccurrences) break;
      }
      if (
        !checkedDates.length ||
        !checkedDates.every((occ) => {
          const active = activeOn(occ);
          return active.length > 0 && active.every((s) => canHaveSessions(s, occ));
        })
      ) continue;
    }

    let dayCount = 0;
    for (let start = earliestStart; start + draft.minutes <= latestEnd && suggestions.length < limit && dayCount < maxPerDay; start += stepMinutes) {
      if (iso === earliestDate && start < earliestMinute) continue;
      if (checkedDates.every((occ) => fitsOnDate(occ, start))) {
        const warnings: string[] = [];
        for (const occ of checkedDates) {
          const tentative = tentativeOn(occ, start);
          if (tentative?.length) {
            for (const line of conflictLines(data, tentative)) warnings.push(`${fmtMD(occ)} · ${line}`);
          }
        }
        const suggestion: SessionSuggestion = { date: iso, start, minutes: draft.minutes, weekday: wd, checkedDates, repeating };
        if (warnings.length) suggestion.warnings = warnings;
        suggestions.push(suggestion);
        dayCount++;
      }
    }
  }

  return {
    suggestions,
    scope,
    missingAvailability,
    unenrolled,
  };
}

/** Dates in [from, to] (inclusive) on which the plan has a session. */
export function occurrences(data: AppData, p: PlannedSession, from: string, to: string): string[] {
  const t = data.settings.tracker;
  const out: string[] = [];
  const end = parseISO(to);
  for (let d = parseISO(from); d && end && d <= end; d = addDays(d, 1)) {
    const iso = toISO(d);
    if (occursOn(p, iso, t.noSchoolWeeks, t.lastDay, t.noSchoolDays)) out.push(iso);
  }
  return out;
}

// ----- older saved data -----

/** Availability rows as saved before the layered schedule (sheet-shaped: 27 slots from 8:00, students by name). */
export interface LegacyAvailabilityRow {
  id: string;
  kind: 'grade' | 'student';
  grade: string;
  studentName?: string;
  teacher?: string;
  slots: string[];
}

export const isLegacyAvailability = (rows: unknown[]): boolean =>
  rows.some((r) => !!r && typeof r === 'object' && !('days' in (r as object)));

/** Sheet-shaped slots (15 minutes each, from 8:00) placed on the stored 7:00 grid. */
export function fromSheetSlots(slots: string[]): string[] {
  const out = blankSlots();
  const at = slotOf(SHEET_START);
  const per = LEGACY_GRID_MIN / GRID_MIN;
  slots.slice(0, SHEET_SLOT_COUNT).forEach((v, i) => {
    for (let k = 0; k < per; k++) out[at + i * per + k] = v ?? '';
  });
  return out;
}

/** A layer saved with 15-minute slots, split into 5-minute ones; anything else is returned as it is. */
export function toFineSlots(slots: string[]): string[] {
  if (!Array.isArray(slots) || slots.length !== LEGACY_SLOTS) return slots;
  const per = LEGACY_GRID_MIN / GRID_MIN;
  return slots.flatMap((v) => Array<string>(per).fill(v ?? ''));
}

/** An availability row moved onto the 5-minute grid (unchanged, same object, when it already is). */
export function toFineRow(row: AvailabilityRow): AvailabilityRow {
  const days = row.days ?? {};
  const legacy = row.slots?.length === LEGACY_SLOTS || Object.values(days).some((d) => d?.length === LEGACY_SLOTS);
  if (!legacy) return row;
  return {
    ...row,
    slots: toFineSlots(row.slots),
    days: Object.fromEntries(Object.entries(days).map(([k, d]) => [k, d ? toFineSlots(d) : d])),
  };
}

/**
 * Turn sheet-shaped rows into layers: grade rows move onto the 7:00 grid; student rows are tied to the
 * caseload student with the same name and keep only where they differ from that student's grade.
 * A student row that matches nobody keeps its name and painted times.
 */
export function migrateAvailability(rows: LegacyAvailabilityRow[], students: Student[]): AvailabilityRow[] {
  const grades: AvailabilityRow[] = rows
    .filter((r) => r.kind === 'grade')
    .map((r) => ({ id: r.id, kind: 'grade', grade: r.grade ?? '', studentId: '', slots: fromSheetSlots(r.slots ?? []), days: {} }));
  const byName = new Map<string, Student>();
  for (const s of students) {
    const key = fullName(s).toLowerCase();
    if (!byName.has(key) || (byName.get(key)!.dismissed && !s.dismissed)) byName.set(key, s);
  }
  const taken = new Set<string>();
  const out: AvailabilityRow[] = [...grades];
  for (const r of rows) {
    if (r.kind !== 'student') continue;
    const painted = fromSheetSlots(r.slots ?? []);
    const s = byName.get((r.studentName ?? '').trim().toLowerCase());
    if (!s || taken.has(s.id)) {
      if (painted.some(Boolean) || r.studentName)
        out.push({ id: r.id, kind: 'student', grade: '', studentId: '', studentName: r.studentName ?? '', slots: painted, days: {} });
      continue;
    }
    taken.add(s.id);
    const g = gradeDay(gradeRowFor(grades, s.grade || r.grade), 'all');
    const slots = painted.map((v, i) => (v === g[i] ? '' : v === '' ? FREE_SLOT : v));
    if (slots.some(Boolean)) out.push({ id: r.id, kind: 'student', grade: '', studentId: s.id, slots, days: {} });
  }
  return out;
}

/** Default grade rows for a new planner. */
export const defaultGradeRows = (uid: () => string): AvailabilityRow[] =>
  ['PK', 'KG', '1st', '2nd', '3rd', '4th', '5th'].map((grade) => ({
    id: uid(),
    kind: 'grade',
    grade,
    studentId: '',
    slots: blankSlots(),
    days: {},
  }));
