// Who "Save & next" opens, and on which day.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, lib, defaults;
before(async () => {
  loader = await createTestLoader();
  [lib, defaults] = await Promise.all([loader.loadLib('sessionNext'), loader.loadLib('defaults')]);
});
after(() => loader.close());

const see = (...ids) => ids.map((studentId) => ({ studentId, name: studentId, left: 1 }));
const draft = (...ids) => ({ date: '2026-12-07', entries: ids.map((studentId) => ({ studentId })) });

test('the next student keeps the session date, after the last of this group and wrapping round', () => {
  assert.deepEqual(lib.nextSession(see('a', 'b', 'c', 'd'), draft('a', 'c')), { studentId: 'd', date: '2026-12-07' });
  assert.deepEqual(lib.nextSession(see('a', 'b', 'c'), draft('c')), { studentId: 'a', date: '2026-12-07' });
  assert.equal(lib.nextSession(see('a'), draft('a')), null);
});

test("who is left to see goes by the session's week, not today's", () => {
  const data = defaults.emptyData();
  data.settings.tracker = { ...data.settings.tracker, firstMonday: '2026-08-17', lastDay: '2027-05-28', indirectWeeks: [], noSchoolWeeks: [] };
  const student = (id, x = {}) => ({ ...defaults.newStudent(), id, firstName: id, lastName: 'Sample', dateAdded: '2026-08-17', sessionsPerPeriod: 1, perPeriod: 'Weekly', ...x });
  data.students = [student('ana'), student('ben'), student('cy', { enrolledDate: '2026-12-07' })];
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'l1', studentId: 'ana', date: '2026-12-01', attendance: 'Present' }];
  const ids = (date) => lib.stillToSee(data, date).map((t) => t.studentId);
  assert.deepEqual(ids('2026-12-02'), ['ben']);
  assert.deepEqual(ids('2026-12-09').sort(), ['ana', 'ben', 'cy']);
});

/** Thursday 12/10/2026, with everyone owed one session a week. */
const planned = (plans, x = {}) => {
  const data = defaults.emptyData();
  data.settings.tracker = { ...data.settings.tracker, firstMonday: '2026-08-17', lastDay: '2027-05-28', indirectWeeks: [], noSchoolWeeks: [] };
  data.students = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    ...defaults.newStudent(), id, firstName: id, lastName: 'Sample', dateAdded: '2026-08-17', sessionsPerPeriod: 1, perPeriod: 'Weekly',
  }));
  data.plannedSessions = plans.map(([id, start, studentIds, over]) => ({
    ...defaults.newPlannedSession(), id, start: start * 60, minutes: 30, studentIds, date: '2026-12-10', everyWeeks: 0, weekdays: [], setting: '', ...over,
  }));
  return Object.assign(data, x);
};
const DAY = '2026-12-10';
const up = (data, ids, date = DAY) => lib.nextUp(data, lib.stillToSee(data, date), { date, entries: ids.map((studentId) => ({ studentId })) }, 'mine');
const log = (studentId, date = DAY) => ({ ...defaults.newSessionLog(), id: `log-${studentId}`, studentId, date, attendance: 'Present' });
const unfinished = (id, ids, date = DAY) => ({
  id, activeIdx: 0, skippedGoals: [], skippedObjectives: [], removed: [],
  draft: { groupId: '', date, setting: '', minutes: 30, groupNotes: '', originalIds: [], entries: ids.map((studentId) => ({ logId: null, billed: false, studentId, attendance: 'Present', goals: [], notes: '' })) },
});

test("next is the day's following plan, whole group and its setting, on the session's date", () => {
  const data = planned([['late', 13, ['e']], ['first', 9, ['a']], ['pair', 10, ['c', 'd'], { minutes: 20, setting: 'Push-In' }]]);
  assert.deepEqual(up(data, ['a']).req, {
    studentIds: ['c', 'd'],
    date: DAY,
    startMinute: 600,
    setting: 'Push-In',
    minutes: 20,
    plannedOccurrence: { planId: 'pair', date: DAY, start: 600 },
  });
  // After the last plan, back to the ones missed; an unplanned session starts from the top.
  assert.equal(up(data, ['e']).plan.id, 'first');
  assert.equal(up(data, ['b']).plan.id, 'first');
  // Another day has no plans: the week's list, on that day.
  assert.deepEqual(up(data, ['a'], '2026-12-08'), { req: { studentIds: ['b'], date: '2026-12-08' }, plan: null });
  assert.equal(up(data, ['a'], ''), null);
});

test('nobody is opened twice: logged, in this session, or in another unfinished session', () => {
  const plans = [['first', 9, ['a']], ['pair', 10, ['b', 'c']], ['late', 13, ['d']]];
  assert.equal(up(planned(plans, { sessionLogs: [log('b')] }), ['a']).plan.id, 'late');
  assert.equal(up(planned(plans), ['a', 'b']).plan.id, 'late');
  assert.equal(up(planned(plans, { sessionDrafts: [unfinished('other', ['c', 'e'])] }), ['a']).plan.id, 'late');
  // The same group's own unfinished session is resumed, and this session's draft is not "another" one.
  assert.equal(up(planned(plans, { sessionDrafts: [unfinished('other', ['c', 'b'])] }), ['a']).plan.id, 'pair');
  assert.equal(up(planned(plans, { sessionDrafts: [unfinished('mine', ['a', 'b'])] }), ['a']).plan.id, 'pair');
  // Owed two a week but already logged today: not offered again for today.
  const twice = planned([], { sessionLogs: [log('b')] });
  twice.students.forEach((s) => (s.sessionsPerPeriod = 2));
  assert.deepEqual(up(twice, ['a']).req.studentIds, ['c']);
});

test('clashing plans are skipped, and only enrolled, undismissed students are opened', () => {
  const clash = planned([['first', 9, ['a']], ['x', 10, ['b']], ['y', 10.25, ['c']], ['late', 13, ['d']]]);
  assert.equal(up(clash, ['a']).plan.id, 'late');
  clash.plannedSessions.pop();
  assert.equal(up(clash, ['a']).plan, null);
  // Once one of the two is logged, the other is clear.
  clash.sessionLogs = [log('b')];
  assert.equal(up(clash, ['a']).plan.id, 'y');

  const data = planned([['first', 9, ['a']], ['pair', 10, ['b', 'c']], ['solo', 11, ['d']]]);
  data.students[1].enrolledDate = '2026-12-14';
  data.students[3].dismissed = true;
  data.dismissals = [{ id: 'x', studentId: 'd', date: '2026-12-01', reason: '', notes: '' }];
  assert.deepEqual(up(data, ['a']).req, {
    studentIds: ['c'],
    date: DAY,
    startMinute: 600,
    setting: 'Individual',
    minutes: 30,
    plannedOccurrence: { planId: 'pair', date: DAY, start: 600 },
  });
  assert.deepEqual(up(data, ['a', 'c']).req, { studentIds: ['e'], date: DAY });
});

test('two same-day plans for same student/time advance cleanly without skipping or conflating', () => {
  const data = planned([
    ['am1', 9, ['a'], { setting: 'Individual', minutes: 20 }],
    ['am2', 9, ['a'], { setting: 'Push-In', minutes: 30 }],
    ['pm', 13, ['b']],
  ]);
  // Logging am1 explicitly advances to am2 (same student AND same start time), never skipping am2
  const nextFromAm1 = lib.nextUp(
    data,
    lib.stillToSee(data, DAY),
    {
      date: DAY,
      plannedOccurrence: { planId: 'am1', date: DAY, start: 540 },
      entries: [{ studentId: 'a', attendance: 'Present' }],
    },
    'mine',
  );
  assert.equal(nextFromAm1?.plan?.id, 'am2');
  assert.deepEqual(nextFromAm1?.req.plannedOccurrence, { planId: 'am2', date: DAY, start: 540 });
  assert.equal(nextFromAm1?.req.startMinute, 540);

  // After am1 is saved explicitly, am2 is still open when logging pm
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-am1',
      studentId: 'a',
      date: DAY,
      attendance: 'Present',
      startMinute: 540,
      plannedOccurrence: { planId: 'am1', date: DAY, start: 540 },
    },
  ];
  const nextFromPm = lib.nextUp(
    data,
    lib.stillToSee(data, DAY),
    {
      date: DAY,
      plannedOccurrence: { planId: 'pm', date: DAY, start: 780 },
      entries: [{ studentId: 'b', attendance: 'Present' }],
    },
    'mine',
  );
  assert.equal(nextFromPm?.plan?.id, 'am2');
});

test('same-day makeups, partial/mixed groups, and date-edited logs never skip unrelated plans', () => {
  const data = planned([
    ['grp1', 9, ['a', 'b']],
    ['grp2', 13, ['b', 'c']],
  ]);

  // A same-day makeup in current draft or saved logs must not skip grp1 or grp2
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'mk-a', studentId: 'a', date: DAY, attendance: 'Makeup' }];
  const fromMakeup = lib.nextUp(
    data,
    lib.stillToSee(data, DAY),
    { date: DAY, entries: [{ studentId: 'a', attendance: 'Makeup' }] },
    'mine',
  );
  assert.equal(fromMakeup?.plan?.id, 'grp1');

  // Logging grp1 partially (only 'a', 'b' removed) with explicit plannedOccurrence completes grp1 and still offers grp2
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'partial-grp1',
    studentId: 'a',
    date: DAY,
    attendance: 'Present',
    plannedOccurrence: { planId: 'grp1', date: DAY, start: 540 },
  });
  const afterPartial = lib.nextUp(
    data,
    lib.stillToSee(data, DAY),
    {
      date: DAY,
      plannedOccurrence: { planId: 'grp1', date: DAY, start: 540 },
      entries: [{ studentId: 'a', attendance: 'Present' }],
    },
    'mine',
  );
  assert.equal(afterPartial?.plan?.id, 'grp2');

  // A log whose service date was edited to DAY for a DIFFERENT occurrence date does not mark DAY's occurrence complete
  const repeating = planned([
    ['rep', 9, ['a'], { date: '2026-12-07', everyWeeks: 1, weekdays: ['wed', 'thu'] }],
  ]);
  repeating.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'moved-wed',
      studentId: 'a',
      date: '2026-12-10',
      attendance: 'Present',
      plannedOccurrence: { planId: 'rep', date: '2026-12-09', start: 540 },
    },
  ];
  const onThu = lib.nextUp(
    repeating,
    lib.stillToSee(repeating, '2026-12-10'),
    { date: '2026-12-10', entries: [{ studentId: 'b', attendance: 'Present' }] },
    'mine',
  );
  assert.equal(onThu?.plan?.id, 'rep');
  assert.deepEqual(onThu?.req.plannedOccurrence, { planId: 'rep', date: '2026-12-10', start: 540 });
});
