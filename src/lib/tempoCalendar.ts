import { matchesPersonFilter } from './billing';
import { collectCalendarEvents, type CalendarEvent } from './calendarEvents';
import { addDaysISO } from './dates';
import type { SessionWeekEvent } from './sessionWeekGridGeometry';
import { conflictLines, planConflicts, weekdayOf } from './schedule';
import type { ProjectedWeekEvent } from './sessionWeekProjection';
import type { AppData } from './types';

export function plannerRecords(data: AppData, now: Date, who = '') {
  const records = collectCalendarEvents(data, now, {
    initialsOnly: false, cutoff: '', inApp: true,
  });
  if (!who) return records;
  const people = new Map(data.iepMeetings.map(m => [m.id, m.person]));
  const students = new Map(data.caseloadEvals.map(e => [e.id, e.studentId]));
  const customPeople = new Map((data.calendarEvents ?? []).map(c => [c.id, c.personId ?? '']));
  return records.filter(({ params, page }) => {
    const id = params?.calendarRecordId || params?.evalId || '';
    const person = params?.studentId || (page === 'iep' ? people.get(id) :
      page === 'caseloadEvals' ? students.get(id) : page === 'initialEvals' ? id : page === 'calendar' ? customPeople.get(id) : '');
    return !!person && matchesPersonFilter(data, person, who);
  });
}

// Display names first in compact columns. Routing and filtering always use the source IDs.
export function calendarTitle(record: CalendarEvent) {
  const split = record.summary.indexOf(' – ');
  if (split < 0) return record.summary;
  const subject = record.summary.slice(0, split).replace(/ due$/i, '');
  return record.summary.slice(split + 3) + ' · ' + subject;
}

export type CalendarLayer = 'all' | 'therapy' | 'appointments' | 'due';

/** Validate only the occurrences projected onto the grid, using the unfiltered roster. */
export function calendarPlanWarnings(data: AppData, sessions: readonly ProjectedWeekEvent[], asOf: string) {
  const plans = new Map(data.plannedSessions.map(p => [p.id, p]));
  const warnings = new Map<string, string[]>();
  for (const event of sessions) {
    const { planId, planDate, date } = event;
    if (!planId || planDate !== date || event.id !== `plan:${planId}:${date}`) continue;
    const plan = plans.get(planId);
    const day = weekdayOf(date);
    if (!plan || !day) continue;
    const conflicts = planConflicts(data, plan, day, date, asOf);
    if (conflicts.length) warnings.set(event.id, conflictLines(data, conflicts));
  }
  return warnings;
}

export function composeWeek(
  records: CalendarEvent[], sessions: SessionWeekEvent[], monday: string, layer: CalendarLayer,
  busy?: readonly SessionWeekEvent[], warnings?: ReadonlyMap<string, string[]>,
) {
  const friday = addDaysISO(monday, 4);
  const sunday = addDaysISO(monday, 6);
  const showTherapy = layer === 'all' || layer === 'therapy';
  const sources = new Map<string, CalendarEvent>();
  const dates: CalendarEvent[] = [];
  const timed: SessionWeekEvent[] = [];
  for (const record of records) {
    if (record.date < monday || record.date > sunday) continue;
    const { uid, date, kind, startMinute, durationMinutes } = record;
    if (date > friday || kind === 'milestone' || startMinute == null || !durationMinutes) {
      if (layer === 'all' || layer === (kind === 'milestone' ? 'due' : 'appointments')) dates.push(record);
      continue;
    }
    const id = 'calendar:' + uid;
    sources.set(id, record);
    timed.push({
      id, date, title: calendarTitle(record), startMin: startMinute, durationMin: durationMinutes,
      calendarKind: kind, participants: [], statusTone: 'neutral',
      statusLabel: record.tentative ? 'Tentative' : kind === 'meeting' ? 'Meeting' : 'Assessment',
      actions: [{
        id: 'record',
        label: record.page === 'calendar' ? 'Edit event' : kind === 'meeting' ? 'Open meeting' : 'Open evaluation',
        primary: true,
      }],
    });
  }

  // Check before filtering. Hiding an appointment must not make a conflict disappear.
  const all = busy ?? [...sessions, ...timed];
  const visible = [...(showTherapy ? sessions : []), ...(layer === 'all' || layer === 'appointments' ? timed : [])];
  const events = visible.map(event => {
    const start = event.startMin;
    if (start == null) return event;
    const overlaps = all.filter(other => other.id !== event.id && other.date === event.date && other.startMin != null &&
      other.startMin < start + (event.durationMin || 30) && other.startMin + (other.durationMin || 30) > start);
    const reasons = warnings?.get(event.id) ?? [];
    if (!overlaps.length && !reasons.length) return event;
    // The plan engine already describes bookings and appointments. Keep extra
    // projection-only overlaps (such as unrelated logs) without repeating warnings.
    const other = overlaps.filter(o => !reasons.length || (!o.calendarKind && !o.id.startsWith('plan:')));
    const names = other.map(o => o.title || o.participants.map(p => p.name).join(', ')).join(' · ');
    return { ...event, statusTone: 'danger' as const, statusLabel: 'Conflict · ' + event.statusLabel,
      conflictReasons: [...new Set([...reasons, ...(names ? ['Overlaps ' + names] : [])])] };
  });
  return { dates, sources, events, showTherapy };
}

/** Count each displayed occurrence once, including groups and date-only appointments. */
export function weekTotals(events: readonly SessionWeekEvent[], dates: readonly CalendarEvent[]) {
  const therapy = events.filter(e => !e.calendarKind);
  const count = (kind: 'meeting' | 'appointment') =>
    events.filter(e => e.calendarKind === kind).length + dates.filter(e => e.kind === kind).length;
  return {
    therapy: therapy.length,
    logged: therapy.filter(e => e.kind === 'logged').length,
    meetings: count('meeting'),
    assessments: count('appointment'),
    deadlines: dates.filter(e => e.kind === 'milestone').length,
  };
}
