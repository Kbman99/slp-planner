import { ardMark, cycleMark, dueText, initialMark, meetingMark, peerMark, reedMark, reevalMark, revisionMark, transferMark, type DueMark } from './dueMarks';
// Shared dated-event sources for ICS calendar export and the in-app Schedule/Calendar view.
// Compliance deadlines are always untimed (all-day) dates. IEP meetings and eval assessments are untimed unless their
// record has an explicit local start + length pair (never inferred); PlannedSessions carry their own clock times.

import { addDays, mondayOf, parseISO, toISO, validISO } from './dates';
import {
  evalDone,
  reevalArdOwed,
  iepCopyOwed,
  initialEvalLimit,
  initialReportCopyDue,
  noticeBy,
  reportFinished,
  transferIepDue,
  transferIepEstimated,
} from './evals';
import { buildCaseloadEvalAgenda } from './caseloadEvalAgenda';
import type { NavParams, PageId } from './nav';
import { initials, listName, type Person } from './people';
import { canParticipateInPlans, conflictLines, occurrenceStudentIds, occurrences, planConflicts, plansOn, weekdayOf } from './schedule';
import { calendarNote, isSchoolDay, isWeeklyDayOff, summerEnds } from './schoolDays';
import { scheduledTime } from './timedCommitments';
import {
  QUARTERS,
  type AppData,
  type InitialEval,
  type PlannedSession,
  type Quarter,
  type Student,
  type TrackerSettings,
  type Weekday,
} from './types';

export type CalendarEventKind = 'meeting' | 'appointment' | 'milestone';

/** Nav param naming the source record (IEP meeting, caseload eval or initial eval id) behind a calendar event. */
export const CALENDAR_RECORD_PARAM = 'calendarRecordId';

/**
 * One dated calendar event: scheduled ARD, eval assessment, or dated milestone.
 * `timed` is true only for a meeting/assessment whose record has a valid local start + length; it then carries
 * `startMinute`/`durationMinutes` (local minutes after midnight on `date`). Everything else is all-day ("Time unset"
 * for meetings/assessments, "Due" for milestones). `uid` is stable per record, whether or not it is timed.
 */
export interface CalendarEvent {
  uid: string;
  mark?: DueMark;
  date: string;
  summary: string;
  description?: string;
  tentative?: boolean;
  kind: CalendarEventKind;
  timed: boolean;
  /** Local start in minutes after midnight; present only when `timed`. */
  startMinute?: number;
  /** Length in minutes; present only when `timed`. */
  durationMinutes?: number;
  page: PageId;
  /** For meetings and assessments, includes `calendarRecordId` (the source record's id) to open that record. */
  params?: NavParams;
  statusLabel?: string;
}

/** `timed`/`startMinute`/`durationMinutes` for a meeting or assessment: only a dated record's own valid pair. */
function eventTime(date: string, rec: { startMinute?: unknown; durationMinutes?: unknown }): Pick<CalendarEvent, 'timed' | 'startMinute' | 'durationMinutes'> {
  const t = scheduledTime(date, rec);
  return t ? { timed: true, startMinute: t.startMinute, durationMinutes: t.durationMinutes } : { timed: false };
}

export interface CollectCalendarOptions {
  /** Write 'A.G.' instead of full student names (default true for privacy in ICS exports). */
  initialsOnly?: boolean;
  /** Exclude events strictly before this ISO date; default is 30 days before `today`. Pass '' for no cutoff. */
  cutoff?: string | null;
  /** Include scheduled eval assessment dates (used in-app; omitted from ICS to preserve export semantics). */
  includeAssessments?: boolean;
  /** Include initial eval report parent-copy due dates (used in-app; omitted from ICS). */
  includeInitialReportCopy?: boolean;
}

/**
 * Collect untimed dated events (scheduled ARDs and outstanding dated milestones).
 * With default options this produces the exact event set used by ICS export.
 */
export function collectCalendarEvents(data: AppData, today: Date, opts: CollectCalendarOptions = {}): CalendarEvent[] {
  const initialsOnly = opts.initialsOnly ?? true;
  const todayIso = toISO(today);
  const cutoff = opts.cutoff === undefined ? toISO(addDays(today, -30)) : (opts.cutoff ?? '');
  const includeAssessments = opts.includeAssessments ?? false;
  const includeInitialReportCopy = opts.includeInitialReportCopy ?? false;

  const name = (p: Student | InitialEval) => (initialsOnly ? initials(p) : listName(data, p));
  const events: CalendarEvent[] = [];
  const push = (e: CalendarEvent) => {
    if (!parseISO(e.date)) return;
    if (cutoff && e.date < cutoff) return;
    if (e.mark && e.mark.kind !== 'plain') {
      e.description = [dueText(e.mark, d => d), e.description].filter(Boolean).join('\n');
    }
    events.push(e);
  };

  const studentsById = new Map<string, Student>(data.students.map((s) => [s.id, s]));
  const initialEvalsById = new Map<string, InitialEval>(data.initialEvals.map((e) => [e.id, e]));
  const resolvePerson = (id: string): Person | null => {
    const s = studentsById.get(id);
    if (s) return { kind: 'student', rec: s };
    const e = initialEvalsById.get(id);
    if (!e) return null;
    const added = e.addedStudentId ? studentsById.get(e.addedStudentId) : undefined;
    return added ? { kind: 'student', rec: added } : { kind: 'initialEval', rec: e };
  };

  for (const m of data.iepMeetings) {
    if (m.done || !m.date) continue;
    const p = m.person ? resolvePerson(m.person) : null;
    if (p?.kind === 'student' && p.rec.dismissed) continue;
    const tentative = m.status === 'Tentative';
    const mark = meetingMark(data, m, todayIso);
    const due = dueText(mark, d => d);
    // Same words as the Meetings page: "Annual IEP due Legal … · Target …".
    const desc = [m.status && `Status: ${m.status}`, due && `${mark.heading} due: ${due}`, !initialsOnly && m.notes].filter(Boolean).join('\n');
    push({
      uid: `iep-${m.id}`,
      date: m.date,
      summary: `ARD (${m.meetingType || 'IEP'})${p ? ` – ${name(p.rec)}` : ''}`,
      description: desc || undefined,
      tentative,
      kind: 'meeting',
      ...eventTime(m.date, m),
      page: 'iep',
      params: { [CALENDAR_RECORD_PARAM]: m.id },
      statusLabel: m.status || undefined,
    });
    const notice = noticeBy(data, m).date;
    if (notice && p) {
      push({
        uid: `notice-${m.id}`,
        date: notice,
        summary: `Send ARD notice – ${name(p.rec)}`,
        kind: 'milestone',
        timed: false,
        page: 'iep',
        params: { [CALENDAR_RECORD_PARAM]: m.id },
      });
    }
  }
  for (const m of data.iepMeetings) {
    const copy = iepCopyOwed(data, m)?.due;
    const p = copy && m.person ? resolvePerson(m.person) : null;
    if (copy && p) {
      push({
        uid: `iepcopy-${m.id}`,
        date: copy,
        summary: `Send parents the finished IEP – ${name(p.rec)}`,
        kind: 'milestone',
        timed: false,
        page: 'iep',
        params: { [CALENDAR_RECORD_PARAM]: m.id },
      });
    }
  }

  for (const s of data.students) {
    if (s.dismissed) continue;
    const params: NavParams = { studentId: s.id };
    const annual = cycleMark(s, 'annual', todayIso);
    const triennial = cycleMark(s, 'triennial', todayIso);
    push({ uid: `annual-${s.id}`, date: annual.shown, mark: annual, summary: `Annual IEP due – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseload', params });
    push({ uid: `triennial-${s.id}`, date: triennial.shown, mark: triennial, summary: `Triennial due – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseload', params });
    const revision = reevalArdOwed(data, s.id, todayIso);
    if (revision) push({ uid: `reviard-${s.id}`, date: revision.due, mark: revisionMark(revision.due, data.settings, todayIso), summary: `Revision ARD due – ${name(s)}`, kind: 'milestone', timed: false, page: 'iep', params });
    const transfer = transferIepDue(s, data.settings);
    push({ uid: `transfer-${s.id}`, date: transfer, mark: transfer ? transferMark(transfer, transferIepEstimated(s, data.settings), todayIso, s.transferAbsences) : undefined, summary: `Transfer IEP due – ${name(s)}`, description: calendarNote(data.settings.tracker, s.transferVerified ?? '', transferIepDue(s, data.settings)) || undefined, kind: 'milestone', timed: false, page: 'caseload', params });
  }

  for (const { student, reedBy } of buildCaseloadEvalAgenda(data, todayIso).needs) {
    push({
      uid: `reed-${student.id}`,
      date: reedBy, mark: reedMark(reedBy, todayIso),
      summary: `Finish REED – ${name(student)}`,
      params: { studentId: student.id, startReeval: '1' },
      kind: 'milestone',
      timed: false,
      page: 'caseloadEvals',
    });
  }

  for (const ev of data.caseloadEvals) {
    if (evalDone(ev)) continue;
    const s = studentsById.get(ev.studentId);
    if (!s || s.dismissed) continue;
    const params: NavParams = { evalId: ev.id, [CALENDAR_RECORD_PARAM]: ev.id };
    if (includeAssessments && ev.assessmentDate) {
      push({ uid: `celassess-${ev.id}`, date: ev.assessmentDate, summary: `Eval assessment – ${name(s)}`, kind: 'appointment', ...eventTime(ev.assessmentDate, ev), page: 'caseloadEvals', params });
    }
    const peer = peerMark(ev, data, todayIso);
    if (!reportFinished(ev)) push({ uid: `celpeer-${ev.id}`, date: peer.shown, mark: peer, summary: `Ask for peer review – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseloadEvals', params });
    if (ev.consentDate) {
      const report = reevalMark(ev, data, todayIso);
      push({ uid: `celiep-${ev.id}`, date: report.shown, mark: report, summary: `Eval report due – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseloadEvals', params });
    }
  }

  for (const ev of data.initialEvals) {
    if (evalDone(ev) || ev.addedStudentId) continue;
    const params: NavParams = { evalId: ev.id, [CALENDAR_RECORD_PARAM]: ev.id };
    if (includeAssessments && ev.assessmentDate) {
      push({ uid: `iniassess-${ev.id}`, date: ev.assessmentDate, summary: `Initial eval assessment – ${name(ev)}`, kind: 'appointment', ...eventTime(ev.assessmentDate, ev), page: 'initialEvals', params });
    }
    const peer = peerMark(ev, data, todayIso);
    if (!reportFinished(ev) && ev.consentDate) push({ uid: `inipeer-${ev.id}`, date: peer.shown, mark: peer, summary: `Ask for peer review (initial eval) – ${name(ev)}`, kind: 'milestone', timed: false, page: 'initialEvals', params });
    if (reportFinished(ev)) {
      const ard = ardMark(ev, data.settings, todayIso);
      push({ uid: `iniard-${ev.id}`, date: ard.shown, mark: ard, summary: `Initial ARD due – ${name(ev)}`, kind: 'milestone', timed: false, page: 'initialEvals', params });
    } else {
      const report = initialMark(ev, data.settings, todayIso);
      const limit = initialEvalLimit(ev, data.settings);
      push({ uid: `inidue-${ev.id}`, date: report.shown, mark: report, summary: `Initial eval due – ${name(ev)}`, description: (report.shown === limit.date && limit.note) || undefined, kind: 'milestone', timed: false, page: 'initialEvals', params });
    }
    if (includeInitialReportCopy && !ev.reportSentDate) {
      const copy = initialReportCopyDue(data, ev);
      if (copy) {
        push({ uid: `inicopy-${ev.id}`, date: copy, summary: `Give parents the eval report – ${name(ev)}`, kind: 'milestone', timed: false, page: 'initialEvals', params });
      }
    }
  }

  for (const q of QUARTERS as Quarter[]) {
    push({
      uid: `progress-${q}`,
      date: data.settings.progressDue[q],
      summary: `${q.toUpperCase()} progress reports due`,
      kind: 'milestone',
      timed: false,
      page: 'progressReports',
    });
  }

  // By date; within a day, untimed items first (in collection order), then timed ones by start.
  events.sort((a, b) => a.date.localeCompare(b.date) || (a.startMinute ?? -1) - (b.startMinute ?? -1));
  return events;
}

export type SchoolClosureReason = '' | 'weekend' | 'no-school-week' | 'no-school-day' | 'summer';

export function schoolClosureReason(t: TrackerSettings, iso: string): SchoolClosureReason {
  const d = parseISO(iso);
  if (!d) return '';
  const wd = d.getDay();
  if (wd === 0 || wd === 6) return 'weekend';
  if (t.noSchoolWeeks.includes(toISO(mondayOf(d)))) return 'no-school-week';
  if (t.noSchoolDays.includes(iso) || isWeeklyDayOff(t, iso)) return 'no-school-day';
  if (summerEnds(t, iso)) return 'summer';
  return '';
}

export function schoolClosureLabel(reason: SchoolClosureReason): string {
  switch (reason) {
    case 'no-school-week':
      return 'No school week';
    case 'no-school-day':
      return 'No school';
    case 'summer':
      return 'Summer break';
    case 'weekend':
      return 'Weekend';
    default:
      return '';
  }
}

export interface CalendarSessionItem {
  /** Plan occurrence on this date, with only enrolled students included. */
  plan: PlannedSession;
  /** Original stored plan record (so editing preserves pending-enrollment students). */
  sourcePlan: PlannedSession;
  /** Students on `sourcePlan` not yet enrolled on this date. */
  omittedCount: number;
  /** Conflict warnings on this exact date. */
  conflicts: string[];
}

export interface CalendarDay {
  iso: string;
  weekday: Weekday | null;
  isToday: boolean;
  isWeekend: boolean;
  isSchoolDay: boolean;
  closure: SchoolClosureReason;
  closureLabel: string;
  sessions: CalendarSessionItem[];
  /** Scheduled ARDs and eval assessments on this date, timed (`timed: true`) or untimed ("Time unset"). */
  meetings: CalendarEvent[];
  /** Untimed dated compliance milestones/deadlines on this date. */
  milestones: CalendarEvent[];
}

export interface WeekSchedule {
  weekStart: string;
  weekEnd: string;
  sundayEnd: string;
  isIndirectWeek: boolean;
  isNoSchoolWeek: boolean;
  days: CalendarDay[];
  schoolDays: CalendarDay[];
  weekendWithEvents: CalendarDay[];
  counts: {
    sessions: number;
    meetings: number;
    milestones: number;
    overdue: number;
  };
}

export interface CalendarEventBucket {
  meetings: CalendarEvent[];
  milestones: CalendarEvent[];
}

/**
 * Precomputed untimed-event and lookup index for repeated in-app week navigation and empty-week jumps.
 * Scoped to a `(data, todayDate)` pair so stepping between weeks avoids rebuilding all ARD/eval/milestone events.
 */
export interface CalendarEventIndex {
  events: CalendarEvent[];
  byDate: ReadonlyMap<string, CalendarEventBucket>;
  eventDates: string[];
  sourceById: ReadonlyMap<string, PlannedSession>;
  studentsById: ReadonlyMap<string, Student>;
}

const IN_APP_EVENT_OPTIONS: CollectCalendarOptions = {
  initialsOnly: false,
  cutoff: '',
  includeAssessments: true,
  includeInitialReportCopy: true,
};

/** Precompute all in-app untimed calendar events and lookup maps once per `(data, todayDate)`. */
export function createCalendarEventIndex(data: AppData, todayDate: Date): CalendarEventIndex {
  const events = collectCalendarEvents(data, todayDate, IN_APP_EVENT_OPTIONS);
  const byDate = new Map<string, CalendarEventBucket>();
  const eventDates: string[] = [];

  for (const e of events) {
    let bucket = byDate.get(e.date);
    if (!bucket) {
      bucket = { meetings: [], milestones: [] };
      byDate.set(e.date, bucket);
      eventDates.push(e.date);
    }
    if (e.kind === 'meeting' || e.kind === 'appointment') bucket.meetings.push(e);
    else bucket.milestones.push(e);
  }

  return {
    events,
    byDate,
    eventDates,
    sourceById: new Map(data.plannedSessions.map((p) => [p.id, p])),
    studentsById: new Map(data.students.map((s) => [s.id, s])),
  };
}

/** First date in sorted `dates` that is `>= target`, or '' if none. */
function firstDateOnOrAfter(dates: readonly string[], target: string): string {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (dates[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo < dates.length ? dates[lo]! : '';
}

/** Earliest date `>= from` on which at least one student on `plan` (template or dated exception) can have sessions, or '' if none can ever. */
function earliestEligibleDate(data: AppData, plan: PlannedSession, from: string, studentsById: ReadonlyMap<string, Student>, asOf: string): string {
  let earliest = '';
  for (const id of plan.studentIds) {
    const s = studentsById.get(id);
    if (!s) continue;
    const enrolled = validISO(s.enrolledDate);
    const first = enrolled > from ? enrolled : from;
    if (!canParticipateInPlans(data, s, first, asOf)) continue;
    if (first === from) return from;
    if (!earliest || first < earliest) earliest = first;
  }
  if (plan.participantExceptions) {
    for (const [exDate, ex] of Object.entries(plan.participantExceptions)) {
      if (!validISO(exDate) || exDate < from || !ex.add?.length) continue;
      const removed = ex.remove?.length ? new Set(ex.remove) : null;
      for (const id of ex.add) {
        if (removed?.has(id)) continue;
        const s = studentsById.get(id);
        if (!s || !canParticipateInPlans(data, s, exDate, asOf)) continue;
        if (exDate === from) return from;
        if (!earliest || exDate < earliest) earliest = exDate;
      }
    }
  }
  return earliest;
}

/** Build a 7-day (Mon–Sun) schedule combining exact-date planned sessions, scheduled ARDs/assessments, and dated milestones. */
export function buildWeekSchedule(
  data: AppData,
  anchorISO: string,
  todayDate: Date,
  index?: CalendarEventIndex,
): WeekSchedule {
  const anchor = parseISO(anchorISO) ?? todayDate;
  const mon = mondayOf(anchor);
  const weekStart = toISO(mon);
  const weekEnd = toISO(addDays(mon, 4));
  const sundayEnd = toISO(addDays(mon, 6));
  const todayIso = toISO(todayDate);
  const tracker = data.settings.tracker;

  let byDate: ReadonlyMap<string, CalendarEventBucket>;
  if (index) {
    byDate = index.byDate;
  } else {
    const allEvents = collectCalendarEvents(data, todayDate, IN_APP_EVENT_OPTIONS);
    const localByDate = new Map<string, CalendarEventBucket>();
    for (const e of allEvents) {
      if (e.date < weekStart || e.date > sundayEnd) continue;
      let bucket = localByDate.get(e.date);
      if (!bucket) {
        bucket = { meetings: [], milestones: [] };
        localByDate.set(e.date, bucket);
      }
      if (e.kind === 'meeting' || e.kind === 'appointment') bucket.meetings.push(e);
      else bucket.milestones.push(e);
    }
    byDate = localByDate;
  }

  const sourceById = index ? index.sourceById : new Map(data.plannedSessions.map((p) => [p.id, p]));
  const days: CalendarDay[] = [];
  let sessionCount = 0;
  let meetingCount = 0;
  let milestoneCount = 0;
  let overdueCount = 0;

  for (let offset = 0; offset < 7; offset++) {
    const iso = toISO(addDays(mon, offset));
    const wd = weekdayOf(iso);
    const closure = schoolClosureReason(tracker, iso);
    const schoolOpen = isSchoolDay(tracker, iso);
    const bucket = byDate.get(iso);
    const meetings = bucket ? [...bucket.meetings] : [];
    const milestones = bucket ? [...bucket.milestones] : [];

    // One-off plans are deliberately dated, including on days marked closed.
    const sessions: CalendarSessionItem[] = plansOn(data, iso, todayIso)
      .filter((plan) => schoolOpen || plan.everyWeeks === 0)
      .map((plan) => {
        const sourcePlan = sourceById.get(plan.id) ?? plan;
        const occurrenceIds = occurrenceStudentIds(sourcePlan, iso);
        const omittedCount = Math.max(0, occurrenceIds.length - plan.studentIds.length);
        const conflicts = wd ? conflictLines(data, planConflicts(data, plan, wd, iso, todayIso)) : [];
        return { plan, sourcePlan, omittedCount, conflicts };
      });

    sessionCount += sessions.length;
    meetingCount += meetings.length;
    milestoneCount += milestones.length;
    if (iso < todayIso) overdueCount += meetings.length + milestones.filter(e => !e.mark || e.mark.overdue).length;

    days.push({
      iso,
      weekday: wd,
      isToday: iso === todayIso,
      isWeekend: offset >= 5,
      isSchoolDay: schoolOpen,
      closure,
      closureLabel: schoolClosureLabel(closure),
      sessions,
      meetings,
      milestones,
    });
  }

  return {
    weekStart,
    weekEnd,
    sundayEnd,
    isIndirectWeek: tracker.indirectWeeks.includes(weekStart),
    isNoSchoolWeek: tracker.noSchoolWeeks.includes(weekStart),
    days,
    schoolDays: days.slice(0, 5),
    weekendWithEvents: days.slice(5).filter((d) => d.sessions.length > 0 || d.meetings.length > 0 || d.milestones.length > 0),
    counts: {
      sessions: sessionCount,
      meetings: meetingCount,
      milestones: milestoneCount,
      overdue: overdueCount,
    },
  };
}

/** Find the earliest scheduled session or dated event strictly after `afterISO` (bounded to 120 days). */
export function findNextScheduledDate(
  data: AppData,
  afterISO: string,
  todayDate: Date,
  index?: CalendarEventIndex,
): string {
  const start = parseISO(afterISO);
  if (!start) return '';
  const from = toISO(addDays(start, 1));
  const limit = toISO(addDays(start, 120));
  let best = '';

  if (index) {
    const nextEventDate = firstDateOnOrAfter(index.eventDates, from);
    if (nextEventDate && nextEventDate <= limit) best = nextEventDate;
  } else {
    for (const e of collectCalendarEvents(data, todayDate, {
      ...IN_APP_EVENT_OPTIONS,
      cutoff: from,
    })) {
      if (e.date >= from && e.date <= limit) {
        best = e.date;
        break;
      }
    }
  }

  const tracker = data.settings.tracker;
  const studentsById = index ? index.studentsById : new Map(data.students.map((s) => [s.id, s]));
  const asOf = toISO(todayDate);
  const hasEligibleStudentOn = (plan: PlannedSession, iso: string) => occurrenceStudentIds(plan, iso).some((id) => {
    const student = studentsById.get(id);
    return !!student && canParticipateInPlans(data, student, iso, asOf);
  });

  for (const p of data.plannedSessions) {
    if (!p.date) continue;
    const endCap = best && best < limit ? best : limit;
    if (p.everyWeeks === 0) {
      if (p.date < from || p.date > endCap) continue;
      const parsed = parseISO(p.date);
      if (!parsed || toISO(parsed) !== p.date) continue;
      if (!hasEligibleStudentOn(p, p.date)) continue;
      if (!best || p.date < best) best = p.date;
      continue;
    }

    const planEnd = validISO(p.until) || validISO(tracker.lastDay);
    const scanTo = planEnd && planEnd < endCap ? planEnd : endCap;
    const baseFrom = p.date > from ? p.date : from;
    if (baseFrom > scanTo) continue;

    const scanFrom = earliestEligibleDate(data, p, baseFrom, studentsById, asOf);
    if (!scanFrom || scanFrom > scanTo) continue;

    const dates = occurrences(data, p, scanFrom, scanTo);
    for (const iso of dates) {
      if (!isSchoolDay(tracker, iso)) continue;
      if (!hasEligibleStudentOn(p, iso)) continue;
      if (!best || iso < best) best = iso;
      break;
    }
  }

  return best;
}
