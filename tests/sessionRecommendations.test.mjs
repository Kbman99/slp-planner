// Session start recommendations and clinician-wide disjoint conflict visibility.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { createServer } from 'vite';
import { buildTestData } from '../scripts/testData.mjs';

let server, schedule, defaults, mods;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  const names = ['defaults', 'dates', 'schoolDays', 'schedule', 'tracker', 'initialEvalAgenda', 'caseloadEvalAgenda', 'iepAgenda', 'goalProgress'];
  mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await load(n)])));
  schedule = mods.schedule;
  defaults = mods.defaults;
});
after(() => server.close());

const paint = (row, from, to, value, day) => {
  const slots = day ? (row.days[day] ??= schedule.blankSlots()) : row.slots;
  for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) slots[i] = value;
};

test('a recurring plan with a malformed legacy start date is ignored', () => {
  const plan = { ...defaults.newPlannedSession(), date: '2026-02-30', everyWeeks: 1, weekdays: ['mon'] };
  assert.equal(schedule.occursOn(plan, '2026-03-02'), false);
});

test('malformed legacy end and enrollment dates do not hide valid suggestions', () => {
  const d = makeFixture();
  d.students[0].enrolledDate = '2026-12-33';
  const draft = {
    ...defaults.newPlannedSession(),
    studentIds: ['s1'],
    date: '2026-12-07',
    until: '2026-12-32',
    minutes: 30,
    everyWeeks: 1,
    weekdays: ['mon'],
  };
  const { suggestions } = schedule.suggestSessionStarts(d, draft);
  assert.equal(suggestions[0].date, '2026-12-07');
  assert.equal(draft.until, '2026-12-32');
});

function makeFixture() {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 12 * 60 }; // 8:00–12:00
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-12-21'],
    noSchoolDays: ['2026-12-11'],
  };
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd' };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd' };
  const s3 = { ...defaults.newStudent(), id: 's3', firstName: 'Aria', lastName: 'Patel', grade: '4th' };
  const sNoAvail = { ...defaults.newStudent(), id: 's4', firstName: 'Leo', lastName: 'Kim', grade: '5th' };
  d.students = [s1, s2, s3, sNoAvail];

  const g3 = d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  const g4 = d.availability.find((r) => r.kind === 'grade' && r.grade === '4th');
  // 3rd grade busy 8:00–8:30 (essential) and 11:00–11:30 (lunch) every day; Thu 9:30–10:00 (intervention)
  paint(g3, 8 * 60, 8 * 60 + 30, 'essential');
  paint(g3, 11 * 60, 11 * 60 + 30, 'lunch');
  paint(g3, 9 * 60 + 30, 10 * 60, 'intervention', 'thu');
  // 4th grade busy 8:00–8:30
  paint(g4, 8 * 60, 8 * 60 + 30, 'essential');
  // 5th grade intentionally left unpainted!

  // Disjoint group (s3) booked Mon 12/7 8:30–9:00 and 9:15–9:45
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'booked-a',
      studentIds: ['s3'],
      start: 8 * 60 + 30,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      weekdays: [],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'booked-b',
      studentIds: ['s3'],
      start: 9 * 60 + 15,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      weekdays: [],
    },
  ];
  return d;
}

test('planConflicts detects overlapping disjoint clinician plans without blocking adjacent plans', () => {
  const d = makeFixture();
  const draft = {
    ...defaults.newPlannedSession(),
    id: 'draft-1',
    studentIds: ['s1'],
    start: 8 * 60 + 45, // partially overlaps booked-a (8:30–9:00)
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  };
  const conflicts = schedule.planConflicts(d, draft, 'mon', '2026-12-07');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].clinician, true);
  assert.equal(conflicts[0].planId, 'booked-a');
  assert.equal(conflicts[0].start, 8 * 60 + 45);
  assert.equal(conflicts[0].end, 9 * 60);
  const lines = schedule.conflictLines(d, conflicts);
  assert.match(lines[0], /Clinician booked \(Aria P\.\): 8:45–9:00/);

  // Adjacent slot 9:45–10:15 touches booked-b (9:15–9:45) at the boundary -> no conflict
  const adj = { ...draft, start: 9 * 60 + 45 };
  assert.equal(schedule.planConflicts(d, adj, 'mon', '2026-12-07').length, 0);
});

test('recurring warnings name the first actual conflict and skip alternating plans', () => {
  const d = makeFixture();
  const draft = {
    ...defaults.newPlannedSession(),
    id: 'recurring-draft',
    studentIds: ['s1'],
    start: 10 * 60,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 2,
    weekdays: ['mon'],
  };
  d.plannedSessions = [{ ...draft, id: 'opposite-weeks', date: '2026-12-14', studentIds: ['s3'] }];
  assert.deepEqual(schedule.recurringPlanWarnings(d, draft, '2026-12-07'), []);

  d.plannedSessions.push({ ...d.plannedSessions[0], id: 'same-weeks', date: '2027-01-04' });
  assert.deepEqual(schedule.recurringPlanWarnings(d, draft, '2026-12-07'), [
    '1/4 · Clinician booked (Aria P.): 10:00–10:30',
  ]);
});

test('suggestSessionStarts respects clinician disjoint bookings, partial/adjacent overlaps, and excludes edited plan', () => {
  const d = makeFixture();
  // On Mon 12/7: 8:00–8:30 grade busy, 8:30–9:00 clinician booked, 9:00–9:15 only 15m gap (too short for 30m!), 9:15–9:45 clinician booked
  // First valid 30m start on Mon 12/7 is 9:45 (adjacent to booked-b ending at 9:45!)
  const draft = {
    ...defaults.newPlannedSession(),
    id: 'new-plan',
    studentIds: ['s1', 's2'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  };
  const res = schedule.suggestSessionStarts(d, draft, { limit: 3, maxPerDay: 3 });
  assert.equal(res.blockedReason, undefined);
  assert.equal(res.suggestions[0].date, '2026-12-07');
  assert.equal(res.suggestions[0].start, 9 * 60 + 45);
  assert.deepEqual(res.suggestions[0].checkedDates, ['2026-12-07']);
  assert.equal(res.suggestions[0].repeating, false);

  // Editing booked-a itself excludes booked-a, so 8:30 becomes available again!
  const editing = { ...d.plannedSessions[0] };
  const editRes = schedule.suggestSessionStarts(d, editing, { limit: 2 });
  assert.equal(editRes.suggestions[0].date, '2026-12-07');
  assert.equal(editRes.suggestions[0].start, 8 * 60 + 30);
});

test('suggestSessionStarts skips a past draft date and times that already passed today', () => {
  const d = makeFixture();
  const draft = {
    ...defaults.newPlannedSession(),
    studentIds: ['s1'],
    date: '2026-12-04',
    minutes: 30,
    everyWeeks: 0,
  };
  const { suggestions } = schedule.suggestSessionStarts(d, draft, { notBefore: new Date(2026, 11, 7, 10, 0, 1) });
  assert.equal(suggestions[0].date, '2026-12-07');
  assert.equal(suggestions[0].start, 10 * 60 + 15);
});

test('suggestSessionStarts honors grade/student day overrides, FREE_SLOT, and refuses to guess missing availability', () => {
  const d = makeFixture();
  // Missing availability for s4 (5th grade unpainted, no student row) -> must refuse to guess
  const missingRes = schedule.suggestSessionStarts(d, {
    ...defaults.newPlannedSession(),
    id: 'miss',
    studentIds: ['s1', 's4'],
    start: 9 * 60,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  });
  assert.equal(missingRes.suggestions.length, 0);
  assert.equal(missingRes.missingAvailability.length, 1);
  assert.equal(missingRes.missingAvailability[0].studentId, 's4');
  assert.ok(missingRes.blockedReason);

  // Student FREE_SLOT override on s1 opens 8:00–8:30 over 3rd grade's essential block
  d.availability.push({
    id: 'st-s1',
    kind: 'student',
    grade: '',
    studentId: 's1',
    slots: schedule.blankSlots(),
    days: {},
  });
  paint(d.availability[d.availability.length - 1], 8 * 60, 8 * 60 + 30, schedule.FREE_SLOT);
  // Also on Thu 12/10, 3rd grade has 9:30–10:00 intervention, so 9:30 must not be suggested on Thu
  const thuRes = schedule.suggestSessionStarts(d, {
    ...defaults.newPlannedSession(),
    id: 'thu-test',
    studentIds: ['s1'],
    start: 9 * 60 + 30,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
  }, { limit: 10, maxPerDay: 10 });
  assert.equal(thuRes.suggestions[0].date, '2026-12-10');
  assert.equal(thuRes.suggestions[0].start, 8 * 60); // opened by FREE_SLOT!
  assert.ok(!thuRes.suggestions.some((s) => s.date === '2026-12-10' && s.start === 9 * 60 + 30));
});

test('suggestSessionStarts enforces enrollment and checks finite repeating occurrences honestly', () => {
  const d = makeFixture();
  // s2 enrolls on Wed 12/9 -> cannot be suggested on Mon 12/7 or Tue 12/8
  d.students[1].enrolledDate = '2026-12-09';
  const enrollRes = schedule.suggestSessionStarts(d, {
    ...defaults.newPlannedSession(),
    id: 'enr',
    studentIds: ['s1', 's2'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  });
  assert.ok(enrollRes.suggestions.length > 0);
  assert.ok(enrollRes.suggestions.every((s) => s.date >= '2026-12-09'));

  // Repeating weekly on Wednesdays starting 12/9: book a disjoint one-off on 12/16 at 8:30–9:00
  d.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 'next-week-block',
    studentIds: ['s3'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-16',
    everyWeeks: 0,
  });
  const repRes = schedule.suggestSessionStarts(d, {
    ...defaults.newPlannedSession(),
    id: 'rep',
    studentIds: ['s1', 's2'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-09',
    everyWeeks: 1,
    weekdays: ['wed'],
  }, { limit: 3 });
  assert.ok(repRes.suggestions.length > 0);
  // 8:30 on 12/9 must be skipped because 12/16 is booked at 8:30! First open repeating slot is 9:00.
  assert.equal(repRes.suggestions[0].date, '2026-12-09');
  assert.equal(repRes.suggestions[0].start, 9 * 60);
  assert.equal(repRes.suggestions[0].repeating, true);
  // 12/23 is in noSchoolWeeks (12/21) so checked dates skip 12/23 -> 12/9, 12/16, 12/30, 1/6
  assert.deepEqual(repRes.suggestions[0].checkedDates, ['2026-12-09', '2026-12-16', '2026-12-30', '2027-01-06']);
});

test('suggestSessionStarts and recurringPlanWarnings ignore dismissed students past their boundary', () => {
  const d = makeFixture();
  // Dismiss s3 (booked-a at 8:30 and booked-b at 9:15 on Mon 12/7) as of 2026-12-07,
  // and also add an orphaned recurring plan for s3 at 8:30 every Monday.
  d.students[2].dismissed = true;
  d.dismissals.push({ id: 'dis-s3', studentId: 's3', date: '2026-12-07', reason: 'Dismissed from Speech', notes: '' });
  d.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 's3-orphan-weekly',
    studentIds: ['s3'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-11-30',
    everyWeeks: 1,
    weekdays: ['mon'],
  });

  // Orphaned recurring session of dismissed s3 does NOT reserve 8:30 for active s1
  const activeDraft = {
    ...defaults.newPlannedSession(),
    id: 'new-for-s1',
    studentIds: ['s1'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 1,
    weekdays: ['mon'],
  };
  assert.deepEqual(schedule.recurringPlanWarnings(d, activeDraft, '2026-12-07', '2026-12-10'), []);
  const freed = schedule.suggestSessionStarts(d, activeDraft, { asOf: '2026-12-10', limit: 2 });
  assert.equal(freed.suggestions[0].date, '2026-12-07');
  assert.equal(freed.suggestions[0].start, 8 * 60 + 30);

  // Editing an old mixed group plan containing active s1 and dismissed s4 (which has NO painted availability!)
  // excludes dismissed s4 instead of blocking on s4's missing availability.
  d.students[3].dismissed = true; // s4 has no dismissal date -> suppressed from asOf (2026-12-10) forward
  const oldGroupDraft = {
    ...defaults.newPlannedSession(),
    id: 'old-group',
    studentIds: ['s1', 's4'],
    start: 9 * 60,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
  };
  const mixedRes = schedule.suggestSessionStarts(d, oldGroupDraft, { asOf: '2026-12-10', limit: 2 });
  assert.equal(mixedRes.blockedReason, undefined);
  assert.equal(mixedRes.missingAvailability.length, 0);
  assert.equal(mixedRes.suggestions[0].date, '2026-12-10');
  assert.equal(mixedRes.suggestions[0].start, 8 * 60 + 30);
  assert.deepEqual(oldGroupDraft.studentIds, ['s1', 's4']); // draft not mutated

  // Editing an old dismissed-only plan refuses to suggest times with a clear blockedReason
  const dismissedOnly = schedule.suggestSessionStarts(
    d,
    { ...defaults.newPlannedSession(), id: 'old-solo', studentIds: ['s3'], start: 9 * 60, minutes: 30, date: '2026-12-07', everyWeeks: 0 },
    { asOf: '2026-12-10' },
  );
  assert.equal(dismissedOnly.suggestions.length, 0);
  assert.match(dismissedOnly.blockedReason ?? '', /dismissed/i);

  // Future dismissal date inside the search window: s2 dismissed on 2026-12-09, searched from 2026-12-07 ->
  // one-off suggestions stay strictly before 2026-12-09.
  d.students[1].dismissed = true;
  d.dismissals.push({ id: 'dis-s2-future', studentId: 's2', date: '2026-12-09', reason: 'Moved / Withdrew', notes: '' });
  const futureCutoff = schedule.suggestSessionStarts(
    d,
    { ...defaults.newPlannedSession(), id: 's2-oneoff', studentIds: ['s2'], start: 8 * 60 + 30, minutes: 30, date: '2026-12-07', everyWeeks: 0 },
    { asOf: '2026-12-07', limit: 10, maxPerDay: 2 },
  );
  assert.ok(futureCutoff.suggestions.length > 0);
  assert.ok(futureCutoff.suggestions.every((s) => s.date < '2026-12-09'));
});

test('synthetic test data: every suggested start has zero conflicts on every checked date', () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T12:00:00') });
  let data;
  try {
    data = buildTestData(mods);
  } finally {
    mock.timers.reset();
  }

  for (const everyWeeks of [0, 1]) {
    const draft = {
      ...defaults.newPlannedSession(),
      id: `synth-${everyWeeks}`,
      studentIds: ['ana', 'emma2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-10',
      everyWeeks,
      weekdays: everyWeeks ? ['thu'] : [],
    };
    const res = schedule.suggestSessionStarts(data, draft);
    assert.ok(res.suggestions.length > 0, `expected suggestions for everyWeeks=${everyWeeks}`);
    for (const s of res.suggestions) {
      for (const occ of s.checkedDates) {
        const wd = schedule.weekdayOf(occ);
        const testPlan = { ...draft, date: s.date, start: s.start };
        const conflicts = schedule.planConflicts(data, testPlan, wd, occ);
        assert.deepEqual(conflicts, [], `unexpected conflict on ${occ} at ${s.start}: ${JSON.stringify(conflicts)}`);
      }
    }
  }
});
