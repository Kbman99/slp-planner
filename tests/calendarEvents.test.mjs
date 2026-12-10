// Shared calendar events, ICS export privacy/date semantics, and Availability Calendar week schedule.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { createServer } from 'vite';
import { buildTestData } from '../scripts/testData.mjs';

let server, calendarEvents, ics, defaults, mods;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  const names = ['defaults', 'dates', 'schoolDays', 'schedule', 'tracker', 'initialEvalAgenda', 'caseloadEvalAgenda', 'iepAgenda', 'goalProgress'];
  mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await load(n)])));
  [calendarEvents, ics, defaults] = [await load('calendarEvents'), await load('ics'), mods.defaults];
});
after(() => server.close());

const day = (y, m, d) => new Date(y, m - 1, d);

function fixture() {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: ['2026-12-14'],
    noSchoolWeeks: ['2026-12-21'],
    noSchoolDays: ['2026-12-11'],
  };
  d.settings.progressDue = { q1: '2026-10-16', q2: '2026-12-18', q3: '2027-03-12', q4: '2027-05-27' };
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', annualDue: '2026-12-12' };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', enrolledDate: '2026-12-15' };
  d.students = [s1, s2];
  d.iepMeetings = [
    {
      ...defaults.newIepMeeting(),
      id: 'm1',
      date: '2026-12-09',
      person: 's1',
      status: 'Tentative',
      meetingType: 'Annual',
      notes: 'Room 104 for Maya Lopez',
    },
    {
      ...defaults.newIepMeeting(),
      id: 'm2',
      done: true,
      date: '2026-12-08',
      person: 's1',
      status: 'Confirmed',
      meetingType: 'Review',
    },
  ];
  d.caseloadEvals = [
    {
      ...defaults.newCaseloadEval(),
      id: 'ce1',
      studentId: 's1',
      consentDate: '2026-10-20',
      peerReviewBy: '2026-12-10',
      assessmentDate: '2026-12-08',
    },
  ];
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-weekly',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon', 'fri'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-biweekly',
      studentIds: ['s1'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 2,
      weekdays: ['tue'],
      setting: 'Individual',
    },
  ];
  return d;
}

test('ICS export preserves initials privacy, all-day DATE values, tentative status, and 30-day cutoff', () => {
  const d = fixture();
  d.students[0].triennialDue = '2026-09-01'; // older than 30 days before 2026-12-10 -> excluded from ICS

  const priv = ics.buildCalendar(d, day(2026, 12, 10), { initialsOnly: true });
  assert.match(priv, /UID:iep-m1@slp-planner/);
  assert.match(priv, /DTSTART;VALUE=DATE:20261209/);
  assert.match(priv, /DTEND;VALUE=DATE:20261210/);
  assert.match(priv, /SUMMARY:ARD \(Annual\) – M\.L\./);
  assert.match(priv, /STATUS:TENTATIVE/);
  assert.doesNotMatch(priv, /Maya Lopez/);
  assert.doesNotMatch(priv, /Room 104/);
  assert.doesNotMatch(priv, /UID:triennial-s1@slp-planner/);
  assert.doesNotMatch(priv, /UID:iep-m2@slp-planner/); // completed meeting omitted
  assert.doesNotMatch(priv, /UID:celassess-ce1@slp-planner/); // in-app assessment stays out of ICS

  const full = ics.buildCalendar(d, day(2026, 12, 10), { initialsOnly: false });
  assert.match(full, /SUMMARY:ARD \(Annual\) – Maya Lopez/);
  assert.match(full, /Room 104 for Maya Lopez/);
});

test('manually dated one-off sessions stay visible during a school closure', () => {
  const d = fixture();
  d.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 'break-makeup',
    studentIds: ['s1'],
    date: '2026-12-22',
    start: 10 * 60,
    minutes: 30,
    everyWeeks: 0,
  });
  const now = day(2026, 12, 10);
  const week = calendarEvents.buildWeekSchedule(d, '2026-12-22', now);
  assert.equal(week.isNoSchoolWeek, true);
  assert.deepEqual(week.schoolDays[1].sessions.map((item) => item.plan.id), ['break-makeup']);
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-21', now), '2026-12-22');
});

test('calendar week and next-item jump agree when a plan has a malformed end date', () => {
  const d = fixture();
  d.plannedSessions = [{ ...d.plannedSessions[0], until: '2026-12-32' }];
  d.students[0].enrolledDate = '2026-12-33';
  const now = day(2026, 12, 10);
  const index = calendarEvents.createCalendarEventIndex(d, now);
  const week = calendarEvents.buildWeekSchedule(d, '2026-12-14', now, index);
  assert.equal(week.schoolDays[0].sessions[0].plan.id, 'p-weekly');
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now, index), '2026-12-14');
});

test('buildWeekSchedule combines recurring sessions, untimed ARDs/milestones, enrollment, closures, and weekend deadlines', () => {
  const d = fixture();
  const wk = calendarEvents.buildWeekSchedule(d, '2026-12-09', day(2026, 12, 10));

  assert.equal(wk.weekStart, '2026-12-07');
  assert.equal(wk.weekEnd, '2026-12-11');
  assert.equal(wk.isIndirectWeek, false);
  assert.equal(wk.isNoSchoolWeek, false);

  const mon = wk.schoolDays[0];
  const tue = wk.schoolDays[1];
  const wed = wk.schoolDays[2];
  const thu = wk.schoolDays[3];
  const fri = wk.schoolDays[4];

  // Monday: group session occurs, but s2 isn't enrolled until 12/15 -> omittedCount = 1, sourcePlan untouched
  assert.equal(mon.sessions.length, 1);
  assert.deepEqual(mon.sessions[0].plan.studentIds, ['s1']);
  assert.deepEqual(mon.sessions[0].sourcePlan.studentIds, ['s1', 's2']);
  assert.equal(mon.sessions[0].omittedCount, 1);

  // Tuesday: biweekly session + untimed assessment appointment
  assert.equal(tue.sessions.length, 1);
  assert.equal(tue.meetings.length, 1);
  assert.equal(tue.meetings[0].timed, false);
  assert.equal(tue.meetings[0].kind, 'appointment');
  assert.equal(tue.meetings[0].page, 'caseloadEvals');

  // Wednesday: untimed ARD meeting (not a timed appointment)
  assert.equal(wed.meetings.length, 1);
  assert.equal(wed.meetings[0].timed, false);
  assert.equal(wed.meetings[0].kind, 'meeting');
  assert.equal(wed.meetings[0].page, 'iep');

  // Thursday: peer review milestone
  assert.ok(thu.milestones.some((m) => m.uid === 'celpeer-ce1' && m.timed === false && m.page === 'caseloadEvals'));

  // Friday 12/11 is a No School day -> recurring session skipped, closure labeled
  assert.equal(fri.isSchoolDay, false);
  assert.equal(fri.closure, 'no-school-day');
  assert.equal(fri.sessions.length, 0);

  // Saturday 12/12 has Annual IEP due -> surfaced in weekendWithEvents
  assert.equal(wk.weekendWithEvents.length, 1);
  assert.equal(wk.weekendWithEvents[0].iso, '2026-12-12');
  assert.ok(wk.weekendWithEvents[0].milestones.some((m) => m.uid === 'annual-s1' && m.params?.studentId === 's1'));

  // Next week (12/14): indirect week, biweekly skips Tue 12/15, Mon 12/14 still omits s2, Fri 12/18 has both enrolled
  const wk2 = calendarEvents.buildWeekSchedule(d, '2026-12-14', day(2026, 12, 10));
  assert.equal(wk2.isIndirectWeek, true);
  assert.equal(wk2.schoolDays[1].sessions.length, 0); // biweekly skips off week
  assert.equal(wk2.schoolDays[4].sessions.length, 1);
  assert.deepEqual(wk2.schoolDays[4].sessions[0].plan.studentIds, ['s1', 's2']);
  assert.equal(wk2.schoolDays[4].sessions[0].omittedCount, 0);

  // Break week (12/21): no-school week skips all recurring sessions
  const breakWk = calendarEvents.buildWeekSchedule(d, '2026-12-21', day(2026, 12, 10));
  assert.equal(breakWk.isNoSchoolWeek, true);
  assert.equal(breakWk.counts.sessions, 0);
  assert.equal(calendarEvents.findNextScheduledDate(d, breakWk.sundayEnd, day(2026, 12, 10)), '2026-12-28');
});

test('buildWeekSchedule works on synthetic test data without errors', () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T12:00:00') });
  let data;
  try {
    data = buildTestData(mods);
  } finally {
    mock.timers.reset();
  }
  const wk = calendarEvents.buildWeekSchedule(data, '2026-12-10', day(2026, 12, 10));
  assert.equal(wk.schoolDays.length, 5);
  assert.ok(wk.counts.sessions > 0);
  for (const d of wk.days) {
    for (const ev of [...d.meetings, ...d.milestones]) assert.equal(ev.timed, false);
  }
});

test('createCalendarEventIndex matches unindexed buildWeekSchedule and findNextScheduledDate across weeks', () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T12:00:00') });
  let data;
  try {
    data = buildTestData(mods);
  } finally {
    mock.timers.reset();
  }
  const now = day(2026, 12, 10);
  const index = calendarEvents.createCalendarEventIndex(data, now);

  for (let w = -4; w < 12; w++) {
    const anchor = mods.dates.addDaysISO('2026-12-07', w * 7);
    const unindexed = calendarEvents.buildWeekSchedule(data, anchor, now);
    const indexed = calendarEvents.buildWeekSchedule(data, anchor, now, index);
    assert.deepEqual(indexed, unindexed, `week parity mismatch at ${anchor}`);
  }

  for (const afterISO of ['2026-12-13', '2026-12-20', '2026-12-27', '2027-05-30', '2027-06-06', '2027-07-01']) {
    assert.equal(
      calendarEvents.findNextScheduledDate(data, afterISO, now, index),
      calendarEvents.findNextScheduledDate(data, afterISO, now),
      `next scheduled date parity mismatch after ${afterISO}`,
    );
  }
});

test('indexed and unindexed next-date search respects pending enrollments and closure one-offs', () => {
  const d = defaults.emptyData();
  d.settings.progressDue = { q1: '', q2: '', q3: '', q4: '' };
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-12-21'],
    noSchoolDays: ['2026-12-18'],
  };
  const pendingNoDate = { ...defaults.newStudent(), id: 's-pending', firstName: 'Avery', lastName: 'Kim', enrolled: false };
  const futureEnrolled = { ...defaults.newStudent(), id: 's-future', firstName: 'Jordan', lastName: 'Lee', enrolledDate: '2026-12-29' };
  const active = { ...defaults.newStudent(), id: 's-active', firstName: 'Maya', lastName: 'Lopez' };
  d.students = [pendingNoDate, futureEnrolled, active];
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-pending-only',
      studentIds: ['s-pending'],
      date: '2026-12-14',
      everyWeeks: 1,
      weekdays: ['mon'],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-future',
      studentIds: ['s-future'],
      date: '2026-12-15',
      everyWeeks: 1,
      weekdays: ['tue'],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-oneoff-unenrolled',
      studentIds: ['s-future'],
      date: '2026-12-22', // closure week, before s-future enrolls
      everyWeeks: 0,
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-oneoff-closed-active',
      studentIds: ['s-active'],
      date: '2026-12-23', // closure week, active student
      everyWeeks: 0,
    },
  ];

  const now = day(2026, 12, 10);
  const index = calendarEvents.createCalendarEventIndex(d, now);

  // After 2026-12-13: p-pending-only is ineligible, p-future isn't enrolled until 12/29,
  // p-oneoff-unenrolled is ineligible on 12/22, so earliest is p-oneoff-closed-active on 12/23.
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now), '2026-12-23');
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now, index), '2026-12-23');

  // After 2026-12-23: p-future's first eligible Tuesday is 2026-12-29.
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-23', now), '2026-12-29');
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-23', now, index), '2026-12-29');

  // Closure week still shows the active one-off and omits the unenrolled one-off.
  const breakUnindexed = calendarEvents.buildWeekSchedule(d, '2026-12-21', now);
  const breakIndexed = calendarEvents.buildWeekSchedule(d, '2026-12-21', now, index);
  assert.deepEqual(breakIndexed, breakUnindexed);
  assert.deepEqual(breakIndexed.schoolDays[1].sessions, []);
  assert.deepEqual(breakIndexed.schoolDays[2].sessions.map((s) => s.plan.id), ['p-oneoff-closed-active']);

  // An undated dismissal suppresses future bookings, including in the empty-week jump.
  active.dismissed = true;
  const afterDismissal = calendarEvents.createCalendarEventIndex(d, now);
  const next = calendarEvents.findNextScheduledDate(d, '2026-12-13', now, afterDismissal);
  assert.equal(next, '2026-12-29');
  assert.deepEqual(calendarEvents.buildWeekSchedule(d, '2026-12-21', now, afterDismissal).schoolDays[2].sessions, []);
});
