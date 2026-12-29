import { ardMark, cycleMark, dueText, initialMark, meetingMark, peerMark, reedMark, reevalMark, revisionMark, transferMark, type DueMark } from './dueMarks';
// Shared dated-event sources for ICS calendar export and the in-app Schedule/Calendar view.
// Compliance deadlines are always untimed (all-day) dates. IEP meetings and eval assessments are untimed unless their
// record has an explicit local start + length pair (never inferred); PlannedSessions carry their own clock times.

import { addDays, mondayOf, parseISO, toISO, validISO } from './dates';
import {
  evalDone,
  reevalArdOwed,
  iepCopyOwed,
  initialArdOwed,
  initialEvalLimit,
  noticeBy,
  reportFinished,
  transferIepDue,
  transferIepEstimated,
} from './evals';
import { buildCaseloadEvalAgenda } from './caseloadEvalAgenda';
import type { NavParams, PageId } from './nav';
import { initials, listName, type Person } from './people';
import { canParticipateInPlans, occurrenceStudentIds, occurrences } from './schedule';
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
  /** Include in-app-only items (eval assessment dates and initial report parent-copy due dates); omitted from ICS. */
  inApp?: boolean;
}

/**
 * Collect untimed dated events (scheduled ARDs and outstanding dated milestones).
 * With default options this produces the exact event set used by ICS export.
 */
export function collectCalendarEvents(data: AppData, today: Date, opts: CollectCalendarOptions = {}): CalendarEvent[] {
  const initialsOnly = opts.initialsOnly ?? true;
  const todayIso = toISO(today);
  const cutoff = opts.cutoff === undefined ? toISO(addDays(today, -30)) : (opts.cutoff ?? '');
  const inApp = opts.inApp ?? false;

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
    if (inApp && ev.assessmentDate) {
      push({ uid: `celassess-${ev.id}`, date: ev.assessmentDate, summary: `Eval assessment – ${name(s)}`, kind: 'appointment', ...eventTime(ev.assessmentDate, ev), page: 'caseloadEvals', params });
    }
    if (inApp) {
      (ev.additionalAssessments ?? []).forEach((a, i) => {
        if (!a.date) return;
        push({ uid: `celassess-${ev.id}-${a.id || i}`, date: a.date, summary: `Eval assessment – ${name(s)}`, kind: 'appointment', ...eventTime(a.date, a), page: 'caseloadEvals', params });
      });
    }
    const peer = peerMark(ev, data, todayIso);
    if (!reportFinished(ev)) {
      push({ uid: `celpeer-${ev.id}`, date: peer.shown, mark: peer, summary: `Ask for peer review – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseloadEvals', params });
      if (ev.consentDate) {
        const report = reevalMark(ev, data, todayIso);
        push({ uid: `celiep-${ev.id}`, date: report.shown, mark: report, summary: `Eval report due – ${name(s)}`, kind: 'milestone', timed: false, page: 'caseloadEvals', params });
      }
    }
  }

  for (const ev of data.initialEvals) {
    const done = evalDone(ev) || Boolean(ev.addedStudentId);
    const ardOwed = initialArdOwed(data, ev, todayIso);
    if (done && !ardOwed) continue;
    const params: NavParams = { evalId: ev.id, [CALENDAR_RECORD_PARAM]: ev.id };
    if (!done) {
      if (inApp && ev.assessmentDate) {
        push({ uid: `iniassess-${ev.id}`, date: ev.assessmentDate, summary: `Initial eval assessment – ${name(ev)}`, kind: 'appointment', ...eventTime(ev.assessmentDate, ev), page: 'initialEvals', params });
      }
      if (inApp) {
        (ev.additionalAssessments ?? []).forEach((a, i) => {
          if (!a.date) return;
          push({ uid: `iniassess-${ev.id}-${a.id || i}`, date: a.date, summary: `Initial eval assessment – ${name(ev)}`, kind: 'appointment', ...eventTime(a.date, a), page: 'initialEvals', params });
        });
      }
      const peer = peerMark(ev, data, todayIso);
      if (!reportFinished(ev) && ev.consentDate) push({ uid: `inipeer-${ev.id}`, date: peer.shown, mark: peer, summary: `Ask for peer review (initial eval) – ${name(ev)}`, kind: 'milestone', timed: false, page: 'initialEvals', params });
    }
    if (reportFinished(ev)) {
      if (ardOwed) {
        const ard = ardMark(ev, data.settings, todayIso);
        push({ uid: `iniard-${ev.id}`, date: ard.shown, mark: ard, summary: `Initial ARD due – ${name(ev)}`, kind: 'milestone', timed: false, page: 'initialEvals', params });
      }
    } else if (!done) {
      const report = initialMark(ev, data.settings, todayIso);
      const limit = initialEvalLimit(ev, data.settings);
      push({ uid: `inidue-${ev.id}`, date: report.shown, mark: report, summary: `Initial eval due – ${name(ev)}`, description: (report.shown === limit.date && limit.note) || undefined, kind: 'milestone', timed: false, page: 'initialEvals', params });
    }
  }

  for (const ce of data.calendarEvents ?? []) {
    if (!ce.date) continue;
    const p = ce.personId ? resolvePerson(ce.personId) : null;
    const label = ce.title.trim() || (ce.kind === 'testing' ? 'Testing' : 'Meeting');
    push({
      uid: `cal-${ce.id}`,
      date: ce.date,
      summary: p ? `${label} – ${name(p.rec)}` : label,
      description: !initialsOnly && ce.notes ? ce.notes : undefined,
      kind: ce.kind === 'testing' ? 'appointment' : 'meeting',
      ...eventTime(ce.date, ce),
      page: 'calendar',
      params: { [CALENDAR_RECORD_PARAM]: ce.id },
    });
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

const IN_APP_EVENT_OPTIONS: CollectCalendarOptions = {
  initialsOnly: false,
  cutoff: '',
  inApp: true,
};

/** Find the earliest scheduled session or dated event strictly after `afterISO` (bounded to 120 days). */
export function findNextScheduledDate(
  data: AppData,
  afterISO: string,
  todayDate: Date,
): string {
  const start = parseISO(afterISO);
  if (!start) return '';
  const from = toISO(addDays(start, 1));
  const limit = toISO(addDays(start, 120));
  let best = '';

  for (const e of collectCalendarEvents(data, todayDate, {
    ...IN_APP_EVENT_OPTIONS,
    cutoff: from,
  })) {
    if (e.date >= from && e.date <= limit) {
      best = e.date;
      break;
    }
  }

  const tracker = data.settings.tracker;
  const studentsById = new Map(data.students.map((s) => [s.id, s]));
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

    const dates = occurrences(data, p, baseFrom, scanTo);
    for (const iso of dates) {
      if (!isSchoolDay(tracker, iso)) continue;
      if (!hasEligibleStudentOn(p, iso)) continue;
      if (!best || iso < best) best = iso;
      break;
    }
  }

  return best;
}
