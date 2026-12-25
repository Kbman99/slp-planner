// Shared calendar events, ICS export privacy/date semantics, and Availability Calendar week schedule.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, calendarEvents, ics, defaults, schedule;
before(async () => {
  loader = await createTestLoader();
  [calendarEvents, ics, defaults, schedule] = await Promise.all([
    loader.loadLib('calendarEvents'),
    loader.loadLib('ics'),
    loader.loadLib('defaults'),
    loader.loadLib('schedule'),
  ]);
});
after(() => loader.close());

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

  const full = ics.buildCalendar(d, day(2026, 12, 10), { initialsOnly: false }).replace(/\r\n /g, '');
  assert.match(full, /SUMMARY:ARD \(Annual\) – Maya Lopez/);
  assert.match(full, /Annual IEP due: 2026-12-12/);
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
  assert.equal(calendarEvents.schoolClosureReason(d.settings.tracker, '2026-12-22'), 'no-school-week');
  assert.deepEqual(schedule.plansOn(d, '2026-12-22', '2026-12-10').map((p) => p.id), ['break-makeup']);
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-21', now), '2026-12-22');
});

test('calendar week and next-item jump agree when a plan has a malformed end date', () => {
  const d = fixture();
  d.plannedSessions = [{ ...d.plannedSessions[0], until: '2026-12-32' }];
  d.students[0].enrolledDate = '2026-12-33';
  const now = day(2026, 12, 10);
  assert.equal(schedule.plansOn(d, '2026-12-14', '2026-12-10')[0].id, 'p-weekly');
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now), '2026-12-14');
});

test('findNextScheduledDate skips a no-school week to the next scheduled session', () => {
  const d = fixture();
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-27', day(2026, 12, 10)), '2026-12-28');
});

test('findNextScheduledDate respects pending enrollments, closure one-offs, and undated dismissals', () => {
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

  // After 2026-12-13: p-pending-only is ineligible, p-future isn't enrolled until 12/29,
  // p-oneoff-unenrolled is ineligible on 12/22, so earliest is p-oneoff-closed-active on 12/23.
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now), '2026-12-23');

  // After 2026-12-23: p-future's first eligible Tuesday is 2026-12-29.
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-23', now), '2026-12-29');

  // An undated dismissal suppresses future bookings, including in the empty-week jump.
  active.dismissed = true;
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-13', now), '2026-12-29');
});
