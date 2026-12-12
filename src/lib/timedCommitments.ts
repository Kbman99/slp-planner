// Optional clock times on IEP meetings and eval assessments, and the timed commitments they put on the clinician's day.
// A record is timed only when it has a date AND a valid start/duration pair; times are never inferred for old records.
// Times are local wall-clock minutes after midnight on the record's own date (no time zone is stored).
//
// Imports stay below schedule.ts (types, dates, evals) so schedule.ts, calendarEvents.ts and the move engines can all
// share this module without an import cycle.

import { parseISO } from './dates';
import { evalDone } from './evals';
import type { AppData, CaseloadEval, IepMeeting, InitialEval, ISODate, Student } from './types';

const MINUTES_PER_DAY = 24 * 60;

/** Length the forms offer when someone first gives a meeting or assessment a start time. */
export const DEFAULT_APPOINTMENT_MINUTES = 60;

/** A local start time and length, always stored together. */
export interface AppointmentTime {
  /** Local start in minutes after midnight (0–1439). */
  startMinute: number;
  /** Length in whole minutes; the appointment ends by midnight. */
  durationMinutes: number;
}

/** The optional pair as it sits on a record (either key may be missing or malformed in older or hand-edited files). */
export interface TimedFields {
  startMinute?: unknown;
  durationMinutes?: unknown;
}

/** A valid start/length pair, or null when either half is missing or out of range (the record then stays untimed). */
export function normalizeAppointmentTime(start: unknown, duration: unknown): AppointmentTime | null {
  if (typeof start !== 'number' || !Number.isFinite(start)) return null;
  if (typeof duration !== 'number' || !Number.isFinite(duration)) return null;
  const startMinute = Math.round(start);
  const durationMinutes = Math.round(duration);
  if (startMinute < 0 || startMinute >= MINUTES_PER_DAY) return null;
  if (durationMinutes <= 0 || startMinute + durationMinutes > MINUTES_PER_DAY) return null;
  return { startMinute, durationMinutes };
}

/** A record's own time, or null when it is untimed. Ignores the date: see `scheduledTime` for "is it on the calendar". */
export function appointmentTime(rec: TimedFields | null | undefined): AppointmentTime | null {
  if (!rec) return null;
  return normalizeAppointmentTime(rec.startMinute, rec.durationMinutes);
}

/** The record's time only when it also has a real date to sit on. */
export function scheduledTime(date: string | null | undefined, rec: TimedFields | null | undefined): AppointmentTime | null {
  if (!date || !parseISO(date)) return null;
  return appointmentTime(rec);
}

/** A copy of `rec` holding exactly `time` (or neither key when null). Returns `rec` itself when nothing changes. */
export function withAppointmentTime<T extends object>(rec: T, time: AppointmentTime | null): T {
  const cur = rec as T & TimedFields;
  const hasStart = 'startMinute' in cur;
  const hasDuration = 'durationMinutes' in cur;
  if (!time) {
    if (!hasStart && !hasDuration) return rec;
    const { startMinute: _s, durationMinutes: _d, ...rest } = cur;
    return rest as T;
  }
  if (cur.startMinute === time.startMinute && cur.durationMinutes === time.durationMinutes) return rec;
  return { ...rec, startMinute: time.startMinute, durationMinutes: time.durationMinutes };
}

/**
 * Saving from a form: keep the pair only when it is valid and `date` is set (an undated record can't hold a time),
 * otherwise remove both keys. A record that never had a time comes back unchanged.
 */
export function finalizeAppointmentTime<T extends object>(rec: T, date: string): T {
  return withAppointmentTime(rec, scheduledTime(date, rec as TimedFields));
}

/**
 * Loading a saved file or backup: keep a valid pair (rounded to whole minutes), drop a broken or half pair.
 * Records that never had either key are returned unchanged (same reference), so old backups import untouched.
 */
export function normalizeTimedRecord<T extends object>(rec: T): T {
  if (!rec || typeof rec !== 'object') return rec;
  if (!('startMinute' in rec) && !('durationMinutes' in rec)) return rec;
  return withAppointmentTime(rec, appointmentTime(rec as TimedFields));
}

/** Form check for the pair; '' when it can be saved. `start`/`duration` are null when that field is blank. */
export function appointmentTimeProblem(start: number | null, duration: number | null): string {
  if (start === null && duration === null) return '';
  if (start === null) return 'Add a start time, or clear the length.';
  if (duration === null || !Number.isFinite(duration) || duration <= 0) return 'Add a length in minutes, or clear the start time.';
  if (!Number.isInteger(duration)) return 'Use whole minutes for the length.';
  if (start + duration > MINUTES_PER_DAY) return 'The time has to end by midnight.';
  return '';
}

// ----- timed commitments -----

export type TimedCommitmentKind = 'meeting' | 'assessment';
export type TimedCommitmentSource = 'iepMeeting' | 'caseloadEval' | 'initialEval';

/** One meeting or assessment that holds a time on the clinician's day. */
export interface TimedCommitment {
  /** Same stable id the calendar uses for this record's event (`iep-…`, `celassess-…`, `iniassess-…`). */
  uid: string;
  source: TimedCommitmentSource;
  /** ID of the IEP meeting, caseload eval or initial eval that owns the time. */
  recordId: string;
  kind: TimedCommitmentKind;
  date: ISODate;
  /** Local start, minutes after midnight. */
  start: number;
  minutes: number;
  /** IEP meetings whose status is Tentative: warn, never treat as settled. */
  tentative: boolean;
  /** Who the record is about: a student id or an initial-eval id ('' when unknown). */
  personId: string;
  /** Caseload students the record is about ([] for an initial eval not on the caseload yet). */
  studentIds: string[];
}

/** Short, name-free label: "ARD", "Tentative ARD", "Assessment". */
export function timedCommitmentLabel(c: Pick<TimedCommitment, 'kind' | 'tentative'>): string {
  const base = c.kind === 'meeting' ? 'ARD' : 'Assessment';
  return c.tentative ? `Tentative ${base}` : base;
}

/** True when [start, start+minutes) overlaps the commitment. */
export function overlapsCommitment(c: Pick<TimedCommitment, 'start' | 'minutes'>, start: number, minutes: number): boolean {
  return c.start < start + minutes && start < c.start + c.minutes;
}

/** Resolve a meeting's `person` the way the calendar does: an initial eval that became a student counts as that student. */
function meetingStudent(
  personId: string,
  studentsById: ReadonlyMap<string, Student>,
  initialEvalsById: ReadonlyMap<string, InitialEval>,
): { student: Student | null; known: boolean } {
  const s = studentsById.get(personId);
  if (s) return { student: s, known: true };
  const e = initialEvalsById.get(personId);
  if (!e) return { student: null, known: false };
  const added = e.addedStudentId ? studentsById.get(e.addedStudentId) : undefined;
  return { student: added ?? null, known: true };
}

/**
 * Scheduled, still-open meeting with a time, as the calendar shows it (not done, dated, not for a dismissed student).
 * Shared with calendarEvents so the calendar and conflict checks always agree on which records hold time.
 */
export function iepMeetingCommitment(
  m: IepMeeting,
  studentsById: ReadonlyMap<string, Student>,
  initialEvalsById: ReadonlyMap<string, InitialEval>,
): TimedCommitment | null {
  if (m.done) return null;
  const time = scheduledTime(m.date, m);
  if (!time) return null;
  const { student } = m.person ? meetingStudent(m.person, studentsById, initialEvalsById) : { student: null };
  if (student?.dismissed) return null;
  return {
    uid: `iep-${m.id}`,
    source: 'iepMeeting',
    recordId: m.id,
    kind: 'meeting',
    date: m.date,
    start: time.startMinute,
    minutes: time.durationMinutes,
    tentative: m.status === 'Tentative',
    personId: m.person,
    studentIds: student ? [student.id] : [],
  };
}

/** Open re-eval with a timed assessment date for a current (not dismissed) caseload student. */
export function caseloadEvalCommitment(ev: CaseloadEval, studentsById: ReadonlyMap<string, Student>): TimedCommitment | null {
  if (evalDone(ev)) return null;
  const s = studentsById.get(ev.studentId);
  if (!s || s.dismissed) return null;
  const time = scheduledTime(ev.assessmentDate, ev);
  if (!time) return null;
  return {
    uid: `celassess-${ev.id}`,
    source: 'caseloadEval',
    recordId: ev.id,
    kind: 'assessment',
    date: ev.assessmentDate,
    start: time.startMinute,
    minutes: time.durationMinutes,
    tentative: false,
    personId: s.id,
    studentIds: [s.id],
  };
}

/** Open initial eval (not yet added to the caseload) with a timed assessment date. */
export function initialEvalCommitment(ev: InitialEval): TimedCommitment | null {
  if (evalDone(ev) || ev.addedStudentId) return null;
  const time = scheduledTime(ev.assessmentDate, ev);
  if (!time) return null;
  return {
    uid: `iniassess-${ev.id}`,
    source: 'initialEval',
    recordId: ev.id,
    kind: 'assessment',
    date: ev.assessmentDate,
    start: time.startMinute,
    minutes: time.durationMinutes,
    tentative: false,
    personId: ev.id,
    studentIds: [],
  };
}

interface CommitmentCache {
  iepMeetings: AppData['iepMeetings'];
  caseloadEvals: AppData['caseloadEvals'];
  initialEvals: AppData['initialEvals'];
  students: AppData['students'];
  byDate: Map<ISODate, TimedCommitment[]>;
}

// Move previews evaluate hundreds of candidates against copies of `data` that share these arrays; index once per set.
const cache = new WeakMap<object, CommitmentCache>();

function commitmentIndex(data: Pick<AppData, 'iepMeetings' | 'caseloadEvals' | 'initialEvals' | 'students'>): Map<ISODate, TimedCommitment[]> {
  const iepMeetings = data.iepMeetings ?? [];
  const caseloadEvals = data.caseloadEvals ?? [];
  const initialEvals = data.initialEvals ?? [];
  const students = data.students ?? [];
  const hit = cache.get(iepMeetings);
  if (
    hit &&
    hit.caseloadEvals === caseloadEvals &&
    hit.initialEvals === initialEvals &&
    hit.students === students
  ) return hit.byDate;

  const studentsById = new Map(students.map((s) => [s.id, s]));
  const initialEvalsById = new Map(initialEvals.map((e) => [e.id, e]));
  const byDate = new Map<ISODate, TimedCommitment[]>();
  const add = (c: TimedCommitment | null) => {
    if (!c) return;
    const list = byDate.get(c.date);
    if (list) list.push(c);
    else byDate.set(c.date, [c]);
  };
  for (const m of iepMeetings) add(iepMeetingCommitment(m, studentsById, initialEvalsById));
  for (const ev of caseloadEvals) add(caseloadEvalCommitment(ev, studentsById));
  for (const ev of initialEvals) add(initialEvalCommitment(ev));
  for (const list of byDate.values()) list.sort((a, b) => a.start - b.start || a.uid.localeCompare(b.uid));

  cache.set(iepMeetings, { iepMeetings, caseloadEvals, initialEvals, students, byDate });
  return byDate;
}

const NONE: readonly TimedCommitment[] = Object.freeze([]);

/** Timed meetings and assessments on `iso`, by start time. Untimed and undated records never appear. */
export function timedCommitmentsOn(
  data: Pick<AppData, 'iepMeetings' | 'caseloadEvals' | 'initialEvals' | 'students'>,
  iso: ISODate,
): readonly TimedCommitment[] {
  if (!iso) return NONE;
  return commitmentIndex(data).get(iso) ?? NONE;
}

/** Timed commitments on `iso` overlapping [start, start+minutes). */
export function overlappingCommitments(
  data: Pick<AppData, 'iepMeetings' | 'caseloadEvals' | 'initialEvals' | 'students'>,
  iso: ISODate,
  start: number,
  minutes: number,
): TimedCommitment[] {
  if (!(minutes > 0)) return [];
  return timedCommitmentsOn(data, iso).filter((c) => overlapsCommitment(c, start, minutes));
}
