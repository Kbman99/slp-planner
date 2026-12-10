// The layered weekly schedule behind Availability and planned sessions:
// grade schedule (every day, with day changes) → a student's own exceptions → planned sessions on top.

import { addDays, diffDays, mondayOf, parseISO, toISO, weekdayMon0 } from './dates';
import { canHaveSessions, fullName, listShortName } from './people';
import { WEEKDAYS, type AppData, type AvailabilityRow, type PlannedSession, type Student, type Weekday } from './types';

/** The stored grid: 15-minute slots from 7:00 to 4:00. The school day shown is a window of it (settings.schoolDay). */
export const SCHEDULE_START = 7 * 60;
export const SLOT_MIN = 15;
export const SCHEDULE_SLOTS = 36;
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
export const slotOf = (min: number) => Math.floor((min - SCHEDULE_START) / SLOT_MIN);
export const minOf = (slot: number) => SCHEDULE_START + slot * SLOT_MIN;

/** "10:15", "1:30": the school-day clock, no am/pm (as on the sheet). */
export function fmtClock(min: number): string {
  const h = Math.floor(min / 60);
  return `${h > 12 ? h - 12 : h}:${String(min % 60).padStart(2, '0')}`;
}

/** "10:15–10:45" */
export const fmtRange = (start: number, minutes: number) => `${fmtClock(start)}–${fmtClock(start + minutes)}`;

/** The school day's slot range [from, to) within the stored grid. */
export function daySlots(data: AppData): { from: number; to: number } {
  const { start, end } = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const from = Math.max(0, slotOf(start));
  const to = Math.min(SCHEDULE_SLOTS, Math.max(from + 1, Math.ceil((end - SCHEDULE_START) / SLOT_MIN)));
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
  if (p.everyWeeks === 0) return iso === p.date;
  const end = p.until || lastDay;
  if (end && iso > end) return false;
  const wd = weekdayOf(iso);
  if (!wd || !planDays(p).includes(wd)) return false;
  const d = parseISO(iso)!;
  const monday = toISO(mondayOf(d));
  if (noSchoolWeeks.includes(monday) || noSchoolDays.includes(iso)) return false;
  const weeks = Math.round(diffDays(mondayOf(parseISO(p.date)!), mondayOf(d)) / 7);
  return weeks % p.everyWeeks === 0;
}

/**
 * Plans with a session on `iso`, by start time, listing only the students who are enrolled by then.
 * A plan whose students all start later isn't included.
 */
export function plansOn(data: AppData, iso: string): PlannedSession[] {
  const t = data.settings.tracker;
  const waiting = new Set(data.students.filter((s) => !canHaveSessions(s, iso)).map((s) => s.id));
  return data.plannedSessions
    .filter((p) => occursOn(p, iso, t.noSchoolWeeks, t.lastDay, t.noSchoolDays))
    .flatMap((p) => {
      const studentIds = p.studentIds.filter((id) => !waiting.has(id));
      if (studentIds.length === p.studentIds.length) return [p];
      return studentIds.length ? [{ ...p, studentIds }] : [];
    })
    .sort((a, b) => a.start - b.start);
}

/** Plans that can fall on `day` (one-offs only when `iso` is their date). */
export function plansForWeekday(data: AppData, day: Weekday, iso = ''): PlannedSession[] {
  return data.plannedSessions
    .filter((p) => (p.everyWeeks === 0 ? !!iso && p.date === iso : planDays(p).includes(day)))
    .sort((a, b) => a.start - b.start);
}

export interface Conflict {
  studentId: string;
  /** A busy category on the student's schedule … */
  categoryId?: string;
  /** … or another planned session for the same student. */
  planId?: string;
  start: number;
  end: number;
}

/**
 * Where a plan runs into a student's schedule or another plan, on `day`.
 * With `iso`, other plans are matched by their exact dates; without it, by weekday (they may only overlap some weeks).
 * Warnings only: nothing here blocks saving.
 */
export function planConflicts(data: AppData, plan: PlannedSession, day: Weekday, iso = ''): Conflict[] {
  const out: Conflict[] = [];
  const from = slotOf(plan.start);
  const to = slotOf(plan.start + plan.minutes - 1) + 1;
  const t = data.settings.tracker;
  const others = data.plannedSessions.filter(
    (o) =>
      o.id !== plan.id &&
      (iso ? occursOn(o, iso, t.noSchoolWeeks, t.lastDay, t.noSchoolDays) : planDays(o).includes(day)) &&
      o.start < plan.start + plan.minutes &&
      plan.start < o.start + o.minutes,
  );
  for (const id of plan.studentIds) {
    const s = data.students.find((x) => x.id === id);
    if (!s) continue;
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
  return out;
}

/** "Theo N.: Lunch 11:00–11:30" lines for a plan's conflicts. */
export function conflictLines(data: AppData, conflicts: Conflict[]): string[] {
  const cats = new Map(data.availabilityCategories.map((c) => [c.id, c.name]));
  const short = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? listShortName(data, s) : 'Unknown student';
  };
  return conflicts.map((c) => {
    const what = c.categoryId ? cats.get(c.categoryId) || 'Busy' : 'Another planned session';
    return `${short(c.studentId)}: ${what} ${fmtClock(c.start)}–${fmtClock(c.end)}`;
  });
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

/** Sheet-shaped slots (from 8:00) placed on the stored 7:00 grid. */
export function fromSheetSlots(slots: string[]): string[] {
  const out = blankSlots();
  const at = slotOf(SHEET_START);
  slots.slice(0, SHEET_SLOT_COUNT).forEach((v, i) => (out[at + i] = v ?? ''));
  return out;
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
