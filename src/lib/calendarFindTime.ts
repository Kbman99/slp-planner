// Pure "Find a time" model for Calendar: pick a scheduled therapy occurrence from the displayed week and
// list shared openings for its actual roster, length and setting. Candidates come from the existing
// schedule suggestions (availability, enrollment, booked sessions, timed commitments, school hours) and
// are then re-checked with the whole-occurrence move rules, so a listed opening is one the move dialog
// will accept. Nothing here changes AppData.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { addDaysISO, fmtDowMD, toISO } from './dates';
import { listName, listShortName } from './people';
import { effectivePlanStudentIds, fmtRange, suggestSessionStarts } from './schedule';
import { isSchoolDay } from './schoolDays';
import {
  checkSourceOccurrenceReadiness,
  evaluateOccurrenceMove,
  type OccurrenceMoveDestination,
  type OccurrenceMoveSource,
} from './sessionOccurrenceMove';
import { effectivePlannedSetting } from './sessionSetting';
import type { ProjectedWeekEvent } from './sessionWeekProjection';
import type { AppData, ISODate, PlannedSession } from './types';

/** A scheduled therapy occurrence in the displayed week that Find a time can work from. */
export interface FindTimeSource {
  /** Projected week event id (the first event seen for this exact occurrence). */
  eventId: string;
  source: OccurrenceMoveSource;
  date: ISODate;
  start: number;
  minutes: number;
  setting: string;
  participantIds: string[];
  /** Short names in roster order ("Maya L."). */
  names: string[];
  /** Full list names in roster order, for accessible labels. */
  fullNames: string[];
  isRepeating: boolean;
  /** False when the occurrence cannot be moved as a whole (saved log, active draft, nobody eligible). */
  movable: boolean;
  /** Why the occurrence cannot be moved, when `movable` is false. */
  reason?: string;
}

export interface FindTimeOpening {
  date: ISODate;
  start: number;
  minutes: number;
  /** Destination to hand to the existing move confirmation. Setting and notes are preserved by omission. */
  destination: OccurrenceMoveDestination;
  /** 'needs-confirmation' when a tentative meeting overlaps; the move dialog asks before committing. */
  status: 'ready' | 'needs-confirmation';
  /** Tentative meeting lines ("Tentative ARD (Maya L.): 10:00–10:30"). */
  warnings: string[];
}

export interface FindTimeDay {
  date: ISODate;
  label: string;
  isSourceDay: boolean;
  openings: FindTimeOpening[];
  /** Plain reason when the day has no openings ("No school", "Summer break", "Past", "No shared opening"). */
  note?: string;
}

export interface FindTimeResult {
  kind: 'openings' | 'none' | 'blocked';
  /** One-line summary suitable for a polite live region. */
  message: string;
  /** Secondary explanation (what was checked, or how to resolve a block). */
  detail?: string;
  days: FindTimeDay[];
  total: number;
  missingAvailability: { studentId: string; name: string }[];
}

export interface FindTimeOptions {
  /** Current time; openings before it are skipped. Defaults to new Date(). */
  now?: Date;
  /** Reference date for dismissal cutoffs. Defaults to `now`'s date. */
  asOf?: ISODate;
  /** Openings kept per day, nearest to the current start first. Default 3. */
  perDay?: number;
}

const WEEKDAY_COUNT = 5;

export function weekDates(monday: ISODate): ISODate[] {
  return Array.from({ length: WEEKDAY_COUNT }, (_, i) => addDaysISO(monday, i));
}

const occurrenceKey = (planId: string, date: string) => `${planId}|${date}`;

/**
 * Scheduled therapy occurrences in the displayed Mon–Fri week, in time order, one per exact (plan, date).
 * Meetings, assessments, unlinked logs and weekend strays are left out. Occurrences that cannot be moved
 * stay in the list with a reason so the panel can explain them instead of hiding them.
 */
export function listFindTimeSources(
  data: AppData,
  events: readonly ProjectedWeekEvent[],
  monday: ISODate,
  asOf: ISODate = toISO(new Date()),
): FindTimeSource[] {
  const days = new Set(weekDates(monday));
  const plans = new Map(data.plannedSessions.map((p) => [p.id, p]));
  const studentsById = new Map(data.students.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: FindTimeSource[] = [];

  for (const ev of events) {
    if (ev.calendarKind || !ev.inWeekdayGrid || !ev.planId || !ev.planDate) continue;
    if (!days.has(ev.planDate)) continue;
    const key = occurrenceKey(ev.planId, ev.planDate);
    if (seen.has(key)) continue;
    seen.add(key);
    const plan = plans.get(ev.planId);
    if (!plan) continue;
    out.push(describeSource(data, plan, ev.planDate, ev.id, studentsById, asOf));
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.eventId.localeCompare(b.eventId));
}

function describeSource(
  data: AppData,
  plan: PlannedSession,
  date: ISODate,
  eventId: string,
  studentsById: Map<string, AppData['students'][number]>,
  asOf: ISODate,
): FindTimeSource {
  const participantIds = effectivePlanStudentIds(data, plan, date, asOf);
  const names: string[] = [];
  const fullNames: string[] = [];
  for (const id of participantIds) {
    const s = studentsById.get(id);
    names.push(s ? listShortName(data, s) : 'Student');
    fullNames.push(s ? listName(data, s) : 'Unknown student');
  }
  const source: OccurrenceMoveSource = { sourcePlanId: plan.id, sourceDate: date };
  const readiness = checkSourceOccurrenceReadiness(data, source);
  let reason: string | undefined;
  if (!participantIds.length) reason = 'No eligible students on this date.';
  else if (readiness.blockers.some((b) => b.code === 'source-occurrence-logged')) reason = 'Already logged. Logged sessions stay where they are.';
  else if (readiness.blockers.some((b) => b.code === 'source-occurrence-draft')) reason = 'A log is in progress. Finish or discard the draft first.';
  else if (!readiness.canMove) reason = readiness.blockers[0]?.message;

  return {
    eventId,
    source,
    date,
    start: plan.start,
    minutes: plan.minutes,
    setting: effectivePlannedSetting(plan.setting, participantIds.length),
    participantIds,
    names,
    fullNames,
    isRepeating: plan.everyWeeks > 0,
    movable: !reason,
    reason,
  };
}

/** "Wed 12/9 · 10:00–10:30 · Maya L., Theo N." */
export function findTimeSourceLabel(src: FindTimeSource): string {
  const who = src.names.length ? src.names.join(', ') : 'No students';
  return `${fmtDowMD(src.date)} · ${fmtRange(src.start, src.minutes)} · ${who}`;
}

/** "Group of 3 · 30 min · Pull-out" or "Individual · 30 min · Push-in". */
export function findTimeSourceFacts(src: FindTimeSource): string {
  const size = src.participantIds.length > 1 ? `Group of ${src.participantIds.length}` : 'Individual';
  const parts = [size, `${src.minutes} min`];
  if (src.setting && src.setting !== 'Group' && src.setting !== 'Individual') parts.push(src.setting);
  return parts.join(' · ');
}

const tentativeOnly = (o: { conflict: { commitment?: { tentative?: boolean } } }) => !!o.conflict.commitment?.tentative;

/**
 * Shared openings for `src` on the displayed week's school days. Missing availability, enrollment gaps and
 * oversized sessions come back as 'blocked' with the suggestion engine's own reason; nothing is guessed.
 */
export function findTimeOpenings(
  data: AppData,
  src: FindTimeSource,
  monday: ISODate,
  opts: FindTimeOptions = {},
): FindTimeResult {
  const now = opts.now ?? new Date();
  const today = toISO(now);
  const asOf = opts.asOf ?? today;
  const perDay = Math.max(1, opts.perDay ?? 3);
  const dates = weekDates(monday);
  const friday = dates[dates.length - 1];
  const blankDays = (): FindTimeDay[] => dates.map((date) => ({ date, label: fmtDowMD(date), isSourceDay: date === src.date, openings: [] }));
  const blocked = (message: string, detail?: string, missingAvailability: FindTimeResult['missingAvailability'] = []): FindTimeResult => ({
    kind: 'blocked',
    message,
    detail,
    days: blankDays(),
    total: 0,
    missingAvailability,
  });

  if (!src.movable) return blocked(src.reason ?? 'This session cannot be moved.');
  const plan = data.plannedSessions.find((p) => p.id === src.source.sourcePlanId);
  if (!plan) return blocked('This session no longer exists.');
  if (friday < today) return blocked('This week is over.', 'Go to this week or a later one to find a new time.');

  // One-off draft at the occurrence's own roster and length; its id matches the source so the source's own
  // booking never counts against it. Other dates of a repeating series are caught by the move check below.
  const draft: PlannedSession = {
    ...plan,
    studentIds: [...src.participantIds],
    minutes: src.minutes,
    date: monday,
    everyWeeks: 0,
    weekdays: [],
    until: '',
  };
  const suggested = suggestSessionStarts(data, draft, {
    notBefore: now,
    asOf,
    maxSearchDays: WEEKDAY_COUNT - 1,
    limit: 1000,
    maxPerDay: 1000,
  });
  if (suggested.blockedReason) {
    const missing = suggested.missingAvailability;
    return blocked(
      missing.length ? `Availability isn’t painted for ${missing.map((m) => m.name).join(', ')}.` : suggested.blockedReason,
      missing.length ? 'Find a time needs every student’s schedule. Paint it in Availability first.' : undefined,
      missing,
    );
  }

  const byDate = new Map<string, FindTimeOpening[]>();
  for (const s of suggested.suggestions) {
    if (s.date > friday) continue;
    const destination: OccurrenceMoveDestination = { date: s.date, start: s.start, minutes: src.minutes };
    const evaluation = evaluateOccurrenceMove(data, { ...src.source, destination }, { asOf });
    if (!evaluation.canApply) continue;
    if (!evaluation.overrides.every(tentativeOnly)) continue;
    const list = byDate.get(s.date) ?? [];
    list.push({
      date: s.date,
      start: s.start,
      minutes: src.minutes,
      destination,
      status: evaluation.requiresConfirmation ? 'needs-confirmation' : 'ready',
      warnings: evaluation.overrides.map((o) => o.message),
    });
    byDate.set(s.date, list);
  }

  const tracker = data.settings.tracker;
  let total = 0;
  const days: FindTimeDay[] = dates.map((date) => {
    const all = byDate.get(date) ?? [];
    const openings = all
      .slice()
      .sort((a, b) => Math.abs(a.start - src.start) - Math.abs(b.start - src.start) || a.start - b.start)
      .slice(0, perDay)
      .sort((a, b) => a.start - b.start);
    total += openings.length;
    const day: FindTimeDay = { date, label: fmtDowMD(date), isSourceDay: date === src.date, openings };
    if (!openings.length) {
      if (!isSchoolDay(tracker, date)) {
        day.note = schoolClosureLabel(schoolClosureReason(tracker, date)) || 'No school';
      } else if (date < today) day.note = 'Past';
      else day.note = 'No shared opening';
    }
    return day;
  });

  const checked = 'Checked each student’s availability, your other sessions and timed meetings.';
  if (!total) {
    return {
      kind: 'none',
      message: 'No shared opening this week.',
      detail: `${checked} Try another week, or move one student on their own.`,
      days,
      total,
      missingAvailability: [],
    };
  }
  const tentative = days.some((d) => d.openings.some((o) => o.warnings.length));
  return {
    kind: 'openings',
    message: `${total} shared opening${total === 1 ? '' : 's'} this week`,
    detail: tentative ? `${checked} Times marked Tentative overlap a tentative meeting.` : checked,
    days,
    total,
    missingAvailability: [],
  };
}

/** Accessible name for an opening button: "Move to Thu 12/10 at 10:15–10:45. Overlaps Tentative ARD (Maya L.): …". */
export function findTimeOpeningLabel(opening: FindTimeOpening): string {
  const base = `Move to ${fmtDowMD(opening.date)} at ${fmtRange(opening.start, opening.minutes)}`;
  return opening.warnings.length ? `${base}. Overlaps ${opening.warnings.join('; ')}` : base;
}
