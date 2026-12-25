// Pure exact-date participant exceptions, immutable student move rules, calendar/conflict/recommendation parity,
// weekly template accuracy, composable readiness guards, deletion cleanup, and Undo restoration.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { day, moveFixture, reportOpts } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, calendarEvents, sessionMove, people, undo, ics, reports;

before(async () => {
  loader = await createTestLoader();
  const mods = await loader.loadLibs([
    'defaults',
    'schedule',
    'calendarEvents',
    'sessionMove',
    'people',
    'undo',
    'ics',
    'reports',
  ]);
  ({ defaults, schedule, calendarEvents, sessionMove, people, undo, ics, reports } = mods);
});

after(() => loader.close());

function makeFixture() {
  return moveFixture({ defaults, schedule }, [
    {
      ...defaults.newPlannedSession(),
      id: 'p-solo-tue',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 45,
      date: '2026-12-08',
      everyWeeks: 1,
      weekdays: ['tue'],
      setting: 'Push-In',
      notes: 'Classroom push-in',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-biweekly-wed',
      studentIds: ['s3'],
      start: 13 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 2,
      weekdays: ['wed'],
      setting: 'Individual',
    },
  ]);
}

test('split repeating group across different weeks creates one-off with inherited duration, preserves template and weekly report', () => {
  const before = makeFixture();
  const res = sessionMove.applyStudentMove(
    before,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'new-one-off', date: '2026-12-16', start: 10 * 60 + 15 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-1' },
  );

  assert.equal(res.applied, true);
  assert.equal(res.status, 'ready');
  assert.equal(res.target.planId, 'oneoff-1');

  const after = res.data;
  const src = after.plannedSessions.find((p) => p.id === 'p-group-mon');
  const created = after.plannedSessions.find((p) => p.id === 'oneoff-1');
  assert.deepEqual(src.studentIds, ['s1', 's2']); // recurring template unchanged
  assert.deepEqual(src.participantExceptions, { '2026-12-07': { remove: ['s1'] } });
  assert.deepEqual(created, {
    id: 'oneoff-1',
    studentIds: ['s1'],
    start: 10 * 60 + 15,
    minutes: 30, // inherited from source
    date: '2026-12-16',
    everyWeeks: 0,
    weekdays: [],
    until: '',
    setting: 'Individual', // Group -> Individual for 1-student split
    notes: '',
  });

  // Unrelated plans and clinical collections keep exact object references.
  assert.equal(after.plannedSessions.find((p) => p.id === 'p-solo-tue'), before.plannedSessions[1]);
  assert.equal(after.sessionLogs, before.sessionLogs);
  assert.equal(after.sessionDrafts, before.sessionDrafts);

  // Exact-date plansOn reflects only the two affected dates, never the next week of the series.
  assert.deepEqual(schedule.plansOn(after, '2026-12-07', '2026-12-07').map((p) => [p.id, p.studentIds]), [
    ['p-group-mon', ['s2']],
  ]);
  assert.deepEqual(schedule.plansOn(after, '2026-12-14', '2026-12-07').map((p) => [p.id, p.studentIds]), [
    ['p-group-mon', ['s1', 's2']],
  ]);
  assert.deepEqual(schedule.plansOn(after, '2026-12-16', '2026-12-07').map((p) => [p.id, p.studentIds]), [
    ['oneoff-1', ['s1']],
  ]);

  // Weekly template report still shows the recurring template (s1 and s2 on Monday), not the one-off exception.
  const report = reports.buildReport(after, 'schedule', reportOpts(), day(2026, 12, 7));
  const csvRows = report.csv.rows;
  assert.ok(csvRows.some((r) => r[1] === 'Monday' && r[3] === 'Maya Lopez'));
  assert.ok(csvRows.some((r) => r[1] === 'Monday' && r[3] === 'Theo Nguyen'));
  assert.ok(!csvRows.some((r) => r[1] === 'Wednesday' && r[3] === 'Maya Lopez'));

  // Push-In setting is preserved when splitting a solo Push-In plan.
  const pushInMove = sessionMove.applyStudentMove(
    after,
    {
      studentId: 's3',
      sourcePlanId: 'p-solo-tue',
      sourceDate: '2026-12-08',
      destination: { kind: 'new-one-off', date: '2026-12-10', start: 11 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-pushin' },
  );
  assert.equal(pushInMove.applied, true);
  const pushInPlan = pushInMove.data.plannedSessions.find((p) => p.id === 'oneoff-pushin');
  assert.equal(pushInPlan.minutes, 45);
  assert.equal(pushInPlan.setting, 'Push-In');
});

test('merge into existing repeating occurrence affects only source and target dates, and rejoining prunes exceptions', () => {
  const before = makeFixture();
  const merged = sessionMove.applyStudentMove(
    before,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'p-solo-tue', targetDate: '2026-12-15' },
    },
    { asOf: '2026-12-07' },
  );

  assert.equal(merged.applied, true);
  assert.equal(merged.target.planId, 'p-solo-tue');
  assert.deepEqual(
    schedule.plansOn(merged.data, '2026-12-07', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-group-mon', ['s2']]],
  );
  assert.deepEqual(
    schedule.plansOn(merged.data, '2026-12-15', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-solo-tue', ['s3', 's1']]],
  );
  // Prior and later Tuesday occurrences keep only template student s3.
  assert.deepEqual(
    schedule.plansOn(merged.data, '2026-12-08', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-solo-tue', ['s3']]],
  );
  assert.deepEqual(
    schedule.plansOn(merged.data, '2026-12-29', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-solo-tue', ['s3']]],
  );

  // Weekly template report must NOT falsely show Maya Lopez on Tuesdays.
  const report = reports.buildReport(merged.data, 'schedule', reportOpts(), day(2026, 12, 7));
  assert.ok(!report.csv.rows.some((r) => r[1] === 'Tuesday' && r[3] === 'Maya Lopez'));

  // Moving s1 back from p-solo-tue on 2026-12-15 into p-group-mon on 2026-12-07 prunes BOTH exceptions cleanly.
  const rejoined = sessionMove.applyStudentMove(
    merged.data,
    {
      studentId: 's1',
      sourcePlanId: 'p-solo-tue',
      sourceDate: '2026-12-15',
      destination: { kind: 'existing-occurrence', targetPlanId: 'p-group-mon', targetDate: '2026-12-07' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(rejoined.applied, true);
  const monPlan = rejoined.data.plannedSessions.find((p) => p.id === 'p-group-mon');
  const tuePlan = rejoined.data.plannedSessions.find((p) => p.id === 'p-solo-tue');
  assert.equal(monPlan.participantExceptions, undefined);
  assert.equal(tuePlan.participantExceptions, undefined);
});

test('moving a student between two dates of the same repeating plan updates both dates atomically', () => {
  const d = makeFixture();
  // Remove s1 from 2026-12-14 first so s1 can move from 2026-12-07 into 2026-12-14 on p-group-mon.
  d.plannedSessions[0] = {
    ...d.plannedSessions[0],
    participantExceptions: { '2026-12-14': { remove: ['s1'] } },
  };
  const res = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'p-group-mon', targetDate: '2026-12-14' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(res.applied, true);
  assert.deepEqual(schedule.plansOn(res.data, '2026-12-07', '2026-12-07')[0].studentIds, ['s2']);
  assert.deepEqual(schedule.plansOn(res.data, '2026-12-14', '2026-12-07')[0].studentIds, ['s1', 's2']);
});

test('rejections: impossible dates, invalid times, dangling/dismissed/pending targets, identity/duplicate conflicts, and no-op return unchanged', () => {
  const d = makeFixture();
  d.plannedSessions.push(
    {
      ...defaults.newPlannedSession(),
      id: 'p-pending-only',
      studentIds: ['s-pending'],
      start: 14 * 60,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 0,
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-dismissed-only',
      studentIds: ['s-dismissed'],
      start: 14 * 60,
      minutes: 30,
      date: '2026-12-10',
      everyWeeks: 0,
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-dangling-only',
      studentIds: ['ghost-student'],
      start: 14 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
    },
  );

  const expectBlocked = (req, code) => {
    const res = sessionMove.applyStudentMove(d, req, { asOf: '2026-12-07' });
    assert.equal(res.applied, false);
    assert.equal(res.status, 'blocked');
    assert.equal(res.data, d);
    assert.ok(res.blockers.some((b) => b.code === code), `expected blocker ${code}, got ${JSON.stringify(res.blockers)}`);
  };

  // Impossible dates
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-02-30',
    destination: { kind: 'new-one-off', date: '2026-12-08', start: 9 * 60 },
  }, 'invalid-source-date');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-32', start: 9 * 60 },
  }, 'invalid-target-date');

  // Invalid time / duration
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-08', start: 23 * 60 + 45, minutes: 30 },
  }, 'invalid-time');

  // Dangling student, source plan, target plan
  expectBlocked({
    studentId: 'ghost',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-08', start: 9 * 60 },
  }, 'unknown-student');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'missing-plan',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-08', start: 9 * 60 },
  }, 'unknown-source-plan');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'missing-target', targetDate: '2026-12-08' },
  }, 'unknown-target-plan');

  // Biweekly off-week source & target
  expectBlocked({
    studentId: 's3',
    sourcePlanId: 'p-biweekly-wed',
    sourceDate: '2026-12-16',
    destination: { kind: 'new-one-off', date: '2026-12-17', start: 9 * 60 },
  }, 'source-occurrence-missing');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-biweekly-wed', targetDate: '2026-12-16' },
  }, 'target-occurrence-missing');

  // Pending / dismissed / dangling target occurrences
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-pending-only', targetDate: '2026-12-08' },
  }, 'target-has-no-eligible-participants');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-dismissed-only', targetDate: '2026-12-10' },
  }, 'target-has-no-eligible-participants');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-dangling-only', targetDate: '2026-12-09' },
  }, 'target-has-no-eligible-participants');

  // Dismissed moved student on target date (s-dismissed is eligible on 2026-12-08, dismissed on 2026-12-10)
  d.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 'p-pre-dismissal',
    studentIds: ['s-dismissed'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-08',
    everyWeeks: 0,
  });
  expectBlocked({
    studentId: 's-dismissed',
    sourcePlanId: 'p-pre-dismissal',
    sourceDate: '2026-12-08',
    destination: { kind: 'new-one-off', date: '2026-12-10', start: 9 * 60 },
  }, 'student-dismissed-on-target');

  // Pending-enrollment moved student cannot move to an earlier date before enrolledDate (2026-12-15)
  d.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 'p-after-enroll',
    studentIds: ['s-pending'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-15',
    everyWeeks: 0,
  });
  expectBlocked({
    studentId: 's-pending',
    sourcePlanId: 'p-after-enroll',
    sourceDate: '2026-12-15',
    destination: { kind: 'new-one-off', date: '2026-12-14', start: 9 * 60 },
  }, 'student-unenrolled-on-target');

  // Identity conflict (same occurrence) & duplicate conflict (student already in target)
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-group-mon', targetDate: '2026-12-07' },
  }, 'same-occurrence');
  expectBlocked({
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'existing-occurrence', targetPlanId: 'p-group-mon', targetDate: '2026-12-14' },
  }, 'student-already-in-target');

  // Solo same-slot no-op
  expectBlocked({
    studentId: 's3',
    sourcePlanId: 'p-solo-tue',
    sourceDate: '2026-12-08',
    destination: { kind: 'new-one-off', date: '2026-12-08', start: 10 * 60, minutes: 45 },
  }, 'no-op');
});

test('overlap between remaining source group and target requires explicit override, while emptied solo source does not', () => {
  const d = makeFixture();

  // Splitting s1 out of ['s1', 's2'] (9:00-9:30) to 9:15-9:45 overlaps remaining s2 on p-group-mon.
  const overlapReq = {
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-07', start: 9 * 60 + 15 },
  };
  const blockedWithoutConfirm = sessionMove.applyStudentMove(d, overlapReq, { asOf: '2026-12-07', newId: () => 'split-overlap' });
  assert.equal(blockedWithoutConfirm.applied, false);
  assert.equal(blockedWithoutConfirm.status, 'needs-confirmation');
  assert.equal(blockedWithoutConfirm.requiresConfirmation, true);
  assert.equal(blockedWithoutConfirm.data, d);
  assert.equal(blockedWithoutConfirm.overrides.length, 1);
  assert.equal(blockedWithoutConfirm.overrides[0].kind, 'clinician-booking');
  assert.match(blockedWithoutConfirm.overrides[0].message, /Clinician booked \(Theo N\.\): 9:15–9:30/);

  const confirmed = sessionMove.applyStudentMove(d, overlapReq, {
    asOf: '2026-12-07',
    newId: () => 'split-overlap',
    allowOverrides: true,
  });
  assert.equal(confirmed.applied, true);
  assert.equal(confirmed.target.planId, 'split-overlap');

  // Moving solo s3 (10:00-10:45) to 10:15-11:00 empties p-solo-tue on 2026-12-08 -> NO phantom conflict!
  const soloShift = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's3',
      sourcePlanId: 'p-solo-tue',
      sourceDate: '2026-12-08',
      destination: { kind: 'new-one-off', date: '2026-12-08', start: 10 * 60 + 15 },
    },
    { asOf: '2026-12-07', newId: () => 'solo-shift' },
  );
  assert.equal(soloShift.applied, true);
  assert.equal(soloShift.status, 'ready');
  assert.deepEqual(soloShift.overrides, []);

  // Availability busy slot override (3rd grade lunch 11:30-12:00) is surfaced explicitly.
  const lunchMove = sessionMove.evaluateStudentMove(
    d,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'new-one-off', date: '2026-12-08', start: 11 * 60 + 30 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(lunchMove.status, 'needs-confirmation');
  assert.equal(lunchMove.overrides[0].kind, 'availability');
  assert.match(lunchMove.overrides[0].message, /Maya L\.: Lunch 11:30–12:00/);
});

test('school-day eligibility rejects new one-offs on closures while preserving manually dated closure one-offs', () => {
  const d = makeFixture();
  // Add a manually dated closure one-off on a no-school day (2026-12-11) and one on a weekend (2026-12-12).
  d.plannedSessions.push(
    {
      ...defaults.newPlannedSession(),
      id: 'closure-oneoff',
      studentIds: ['s2'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-11',
      everyWeeks: 0,
    },
    {
      ...defaults.newPlannedSession(),
      id: 'weekend-oneoff',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-12',
      everyWeeks: 0,
    },
  );

  // New one-off on no-school day, no-school week, weekend, or summer -> blocked.
  for (const closedDate of ['2026-12-11', '2026-12-22', '2026-12-12', '2027-06-15']) {
    const res = sessionMove.applyStudentMove(
      d,
      {
        studentId: 's1',
        sourcePlanId: 'p-group-mon',
        sourceDate: '2026-12-07',
        destination: { kind: 'new-one-off', date: closedDate, start: 9 * 60 },
      },
      { asOf: '2026-12-07' },
    );
    assert.equal(res.applied, false);
    assert.ok(res.blockers.some((b) => b.code === 'target-not-school-day'), `expected closure block on ${closedDate}`);
  }

  // Joining a repeating plan on a no-school week -> blocked.
  const joinClosedRepeat = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'p-solo-tue', targetDate: '2026-12-22' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(joinClosedRepeat.applied, false);
  assert.ok(joinClosedRepeat.blockers.some((b) => b.code === 'target-not-school-day'));

  // Explicitly joining an existing manually dated closure one-off (and weekend one-off) succeeds and stays visible.
  const joinClosure = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'closure-oneoff', targetDate: '2026-12-11' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(joinClosure.applied, true);
  assert.deepEqual(schedule.plansOn(joinClosure.data, '2026-12-11', '2026-12-07')[0].studentIds, ['s2', 's1']);

  const joinWeekend = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'weekend-oneoff', targetDate: '2026-12-12' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(joinWeekend.applied, true);
  assert.deepEqual(schedule.plansOn(joinWeekend.data, '2026-12-12', '2026-12-07')[0].studentIds, ['s3', 's1']);
});

test('empty-group cases, calendar parity, next-date jump, conflicts, recommendations, and ICS scope', () => {
  const d = makeFixture();
  // Keep only p-solo-tue (every Tuesday 10:00-10:45 for s3).
  d.plannedSessions = [d.plannedSessions[1]];

  const icsBefore = ics.buildCalendar(d, day(2026, 12, 7));

  // Move sole student s3 out of 2026-12-08 to 2026-12-10 14:00-14:45.
  const moved = sessionMove.applyStudentMove(
    d,
    {
      studentId: 's3',
      sourcePlanId: 'p-solo-tue',
      sourceDate: '2026-12-08',
      destination: { kind: 'new-one-off', date: '2026-12-10', start: 14 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'moved-thu' },
  );
  assert.equal(moved.applied, true);
  const after = moved.data;

  // 2026-12-08 is now empty on p-solo-tue; 2026-12-10 has moved-thu.
  assert.deepEqual(schedule.plansOn(after, '2026-12-08', '2026-12-07'), []);
  assert.deepEqual(schedule.plansOn(after, '2026-12-10', '2026-12-07').map((p) => p.id), ['moved-thu']);

  // findNextScheduledDate skips emptied 2026-12-08 and jumps to 2026-12-10.
  assert.equal(calendarEvents.findNextScheduledDate(after, '2026-12-07', day(2026, 12, 7)), '2026-12-10');

  // Recommendations treat freed 2026-12-08 10:00 as open for s1, while 2026-12-10 14:00 is now booked.
  const draftTue = {
    ...defaults.newPlannedSession(),
    id: 'draft-tue',
    studentIds: ['s1'],
    date: '2026-12-08',
    minutes: 45,
    everyWeeks: 0,
  };
  const sugTue = schedule.suggestSessionStarts(after, draftTue, { asOf: '2026-12-07', maxSearchDays: 0, limit: 20, maxPerDay: 20 });
  assert.ok(sugTue.suggestions.some((s) => s.date === '2026-12-08' && s.start === 10 * 60));

  const draftThu = { ...draftTue, id: 'draft-thu', date: '2026-12-10' };
  const sugThu = schedule.suggestSessionStarts(after, draftThu, { asOf: '2026-12-07', maxSearchDays: 0, limit: 30, maxPerDay: 30 });
  assert.ok(!sugThu.suggestions.some((s) => s.date === '2026-12-10' && s.start === 14 * 60));

  // ICS scope remains unchanged (therapy sessions are not exported to ICS).
  assert.equal(ics.buildCalendar(after, day(2026, 12, 7)), icsBefore);

  // Moving the sole student out of a one-off plan removes the empty one-off plan cleanly.
  const movedAgain = sessionMove.applyStudentMove(
    after,
    {
      studentId: 's3',
      sourcePlanId: 'moved-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-14', start: 9 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'moved-mon' },
  );
  assert.equal(movedAgain.applied, true);
  assert.equal(movedAgain.data.plannedSessions.some((p) => p.id === 'moved-thu'), false);
  assert.equal(movedAgain.data.plannedSessions.some((p) => p.id === 'moved-mon'), true);
});

test('omittedCount and findNextScheduledDate handle exception-added students on a pending-template plan', () => {
  const d = makeFixture();
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-future-enroll',
      studentIds: ['s-pending'], // enrolls 2026-12-15
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      participantExceptions: { '2026-12-07': { add: ['s1'] } },
    },
  ];

  // On 2026-12-07, occurrence has ['s-pending', 's1'] -> only 's1' is eligible -> 1 omitted.
  const monPlans = schedule.plansOn(d, '2026-12-07', '2026-12-06');
  assert.equal(monPlans.length, 1);
  assert.deepEqual(monPlans[0].studentIds, ['s1']);
  assert.equal(schedule.occurrenceStudentIds(d.plannedSessions[0], '2026-12-07').length - monPlans[0].studentIds.length, 1);

  // findNextScheduledDate finds 2026-12-07 (before s-pending's enrolledDate 2026-12-15).
  assert.equal(calendarEvents.findNextScheduledDate(d, '2026-12-06', day(2026, 12, 6)), '2026-12-07');
});

test('existing logs and drafts do not trigger false guessing or mutate', () => {
  const d = makeFixture();
  d.sessionLogs = [
    {
      id: 'log-1',
      billed: false,
      date: '2026-12-07',
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      goals: [],
      notes: 'same-day session',
      groupNotes: '',
      groupId: '',
    },
  ];
  d.sessionDrafts = [
    {
      id: 'draft-1',
      activeIdx: 0,
      draft: {
        groupId: '',
        date: '2026-12-07',
        setting: 'Group',
        minutes: 30,
        groupNotes: '',
        entries: [{ logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
        originalIds: [],
      },
      skippedGoals: [],
      skippedObjectives: [],
      removed: [],
    },
  ];

  const req = {
    studentId: 's1',
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { kind: 'new-one-off', date: '2026-12-09', start: 9 * 60 },
  };

  // Without a lineage readinessGuard, do NOT guess completion by (date, studentId) alone, and never mutate logs/drafts.
  const withoutGuard = sessionMove.applyStudentMove(d, req, { asOf: '2026-12-07', newId: () => 'oneoff-unguarded' });
  assert.equal(withoutGuard.applied, true);
  assert.equal(withoutGuard.data.sessionLogs, d.sessionLogs);
  assert.equal(withoutGuard.data.sessionDrafts, d.sessionDrafts);
});

test('Undo restores student move transactions and deleteStudentData cleans participantExceptions cleanly', () => {
  const before = makeFixture();
  const moved = sessionMove.applyStudentMove(
    before,
    {
      studentId: 's1',
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'p-solo-tue', targetDate: '2026-12-08' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(moved.applied, true);

  // Simulate an unrelated edit to p-biweekly-wed after the move, then Undo the move.
  const afterUnrelatedEdit = {
    ...moved.data,
    plannedSessions: moved.data.plannedSessions.map((p) =>
      p.id === 'p-biweekly-wed' ? { ...p, notes: 'edited after move' } : p,
    ),
  };
  const undone = undo.applyUndo(afterUnrelatedEdit, before, moved.data, ['plannedSessions']);
  assert.equal(undone.plannedSessions.find((p) => p.id === 'p-group-mon'), before.plannedSessions[0]);
  assert.equal(undone.plannedSessions.find((p) => p.id === 'p-solo-tue'), before.plannedSessions[1]);
  assert.equal(undone.plannedSessions.find((p) => p.id === 'p-biweekly-wed').notes, 'edited after move');

  // deleteStudentData removes s1 from both template studentIds and participantExceptions (add & remove),
  // pruning empty exception objects and preserving untouched plans by reference.
  const deleted = people.deleteStudentData(moved.data, 's1');
  const monAfterDelete = deleted.plannedSessions.find((p) => p.id === 'p-group-mon');
  const tueAfterDelete = deleted.plannedSessions.find((p) => p.id === 'p-solo-tue');
  const wedAfterDelete = deleted.plannedSessions.find((p) => p.id === 'p-biweekly-wed');
  assert.deepEqual(monAfterDelete.studentIds, ['s2']);
  assert.equal(monAfterDelete.participantExceptions, undefined);
  assert.deepEqual(tueAfterDelete.studentIds, ['s3']);
  assert.equal(tueAfterDelete.participantExceptions, undefined);
  assert.equal(wedAfterDelete, moved.data.plannedSessions[2]); // exact reference preserved

  // Undo of deleteStudentData restores participantExceptions too.
  const restoredDelete = undo.applyUndo(deleted, moved.data, deleted, ['students', 'plannedSessions']);
  assert.deepEqual(restoredDelete.plannedSessions.find((p) => p.id === 'p-group-mon').participantExceptions, {
    '2026-12-07': { remove: ['s1'] },
  });
  assert.deepEqual(restoredDelete.plannedSessions.find((p) => p.id === 'p-solo-tue').participantExceptions, {
    '2026-12-08': { add: ['s1'] },
  });
});

test('recurringPlanWarnings reflects single-date participantExceptions without phantom conflicts', () => {
  const d = makeFixture();
  // Put s1 on p-group-mon at 11:30 (3rd grade lunch conflict), then remove s1 only on 2026-12-07.
  d.plannedSessions[0] = {
    ...d.plannedSessions[0],
    studentIds: ['s1'],
    start: 11 * 60 + 30,
    participantExceptions: { '2026-12-07': { remove: ['s1'] } },
  };
  const warnings = schedule.recurringPlanWarnings(d, d.plannedSessions[0], '2026-12-07', '2026-12-07');
  // First conflict must be on 12/14, NOT 12/7 (where s1 was removed).
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^12\/14 · Maya L\.: Lunch 11:30–12:00$/);
});
