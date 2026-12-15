// Regression and parity tests for src/lib/tracker.ts (trackerWeeks, computeTracker, weekStreak).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';
import { buildTestData } from '../scripts/testData.mjs';

let loader, tracker, defaults, dates, people, schoolDays, schedule;
before(async () => {
  loader = await createTestLoader();
  [tracker, defaults, dates, people, schoolDays, schedule] = await Promise.all([
    loader.loadLib('tracker'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.loadLib('people'),
    loader.loadLib('schoolDays'),
    loader.loadLib('schedule'),
  ]);
});
after(() => loader.close());

const day = (y, m, d) => new Date(y, m - 1, d);
const log = (id, studentId, date, attendance = 'Present') => ({
  id,
  billed: false,
  date,
  studentId,
  attendance,
  setting: 'Group',
  minutes: 30,
  goals: [],
  notes: '',
  groupNotes: '',
  groupId: '',
});

/** Reference implementation matching the original unoptimized tracker semantics. */
function referenceWeekSessions(per, n, type) {
  if (per === '3:1 Model') return type === 'Direct' ? n : 0;
  if (per === 'Weekly') return type === 'Direct' || type === 'Indirect' ? n : 0;
  return 0;
}

function referenceStartMonday(dateAdded, firstMonday) {
  const added = dates.parseISO(dateAdded);
  if (!added) return firstMonday;
  const wd = dates.weekdayMon0(added);
  const addMon = dates.toISO(wd === 0 ? added : dates.addDays(added, 7 - wd));
  return addMon > firstMonday ? addMon : firstMonday;
}

function referenceComputeTracker(data, today) {
  const NOT_EXCUSED = { Present: true, Makeup: true, 'SLP Absent': true, 'SLP Unavailable': true };
  const SLP_MISS = { 'SLP Absent': true, 'SLP Unavailable': true };
  const weeks = tracker.trackerWeeks(data);
  const sessionDays = Math.max(1, data.settings.tracker.sessionDays || 1);
  const dow = dates.weekdayMon0(today);
  const cmDate = dates.mondayOf(today);
  const cm = dates.toISO(cmDate);
  const todayStr = dates.toISO(today);
  const weekEnd = dates.toISO(dates.addDays(cmDate, 6));
  const fr = Math.min(dow + 1, sessionDays) / sessionDays;
  const ct = weeks.find((w) => w.monday === cm)?.type ?? '';

  const directBefore = weeks.filter((w) => w.monday < cm && w.type === 'Direct').length;
  const directWeeksSoFar = Math.round((directBefore + (ct === 'Direct' ? fr : 0)) * 10) / 10;
  const all = weeks.filter((w) => w.type !== 'No School').length;
  const firstMonday = data.settings.tracker.firstMonday;

  const logsByStudent = new Map();
  for (const l of data.sessionLogs) {
    if (!l.studentId) continue;
    const list = logsByStudent.get(l.studentId);
    if (list) list.push(l);
    else logsByStudent.set(l.studentId, [l]);
  }

  const offMissed = tracker.daysOffMissed(data, todayStr);
  const rows = [];
  const toSee = [];
  for (const s of people.activeStudents(data)) {
    if (!people.canHaveSessions(s, todayStr)) continue;
    const name = people.listName(data, s);
    const n = s.sessionsPerPeriod ?? 0;
    const per = s.perPeriod;
    const logs = logsByStudent.get(s.id) ?? [];

    const st = referenceStartMonday(s.enrolledDate || s.dateAdded, firstMonday);
    const inc = cm >= st;
    let dwBase = 0;
    let twBase = 0;
    for (const w of weeks) {
      if (w.monday < st || w.monday >= cm) continue;
      if (w.type === 'Direct') dwBase++;
      if (w.type !== 'No School') twBase++;
    }
    const dw = dwBase + (inc && ct === 'Direct' ? fr : 0);
    const tw = twBase + (inc && ct !== '' && ct !== 'No School' ? fr : 0);
    const rawFor = (d, t) =>
      per === '3:1 Model'
        ? n * d
        : per === 'Weekly'
          ? n * t
          : per === 'Monthly'
            ? (n * t) / 4
            : per === 'Yearly'
              ? all
                ? (n * t) / all
                : 0
              : 0;
    const expected = Math.floor(rawFor(dw, tw) + 1e-9);
    // The whole current week counted as expected: everything still needed before it ends, makeups included.
    const expectedByWeekEnd = Math.floor(
      rawFor(dwBase + (inc && ct === 'Direct' ? 1 : 0), twBase + (inc && ct !== '' && ct !== 'No School' ? 1 : 0)) + 1e-9,
    );

    let done = 0;
    let excused = 0;
    let makeupsDone = 0;
    let slpMissThisWeek = 0;
    let loggedThisWeek = 0;
    for (const l of logs) {
      if (s.enrolledDate && l.date && l.date < s.enrolledDate) continue;
      const a = l.attendance;
      if (a === 'Makeup') makeupsDone++;
      if (l.date && l.date <= todayStr && a) {
        if (a === 'Present' || a === 'Makeup') done++;
        if (!NOT_EXCUSED[a]) excused++;
        if (l.date >= cm && SLP_MISS[a]) slpMissThisWeek++;
      }
      if (a && l.date >= cm && l.date <= weekEnd) loggedThisWeek++;
    }
    // Planned sessions cancelled by a past single day off are excused (checked on its own below).
    for (const iso of offMissed.get(s.id) ?? []) {
      if (s.enrolledDate && iso < s.enrolledDate) continue;
      const type = weeks.find((w) => w.monday === dates.toISO(dates.mondayOf(dates.parseISO(iso))))?.type ?? '';
      if (!referenceWeekSessions(per === '3:1 Model' ? per : 'Weekly', 1, type)) continue;
      excused++;
      if (iso >= cm && iso <= weekEnd) loggedThisWeek++;
    }
    const base = expected - done - excused;
    const sMiss = dow + 1 < sessionDays ? slpMissThisWeek : 0;
    const owed = Math.max(0, base, sMiss - Math.max(0, -base));
    const exWeek = inc ? referenceWeekSessions(per, n, ct) : 0;
    rows.push({
      studentId: s.id,
      name,
      sessions: s.sessionsPerPeriod,
      perPeriod: per,
      expected,
      done,
      pctDone: done + owed === 0 ? null : done / (done + owed),
      excused,
      makeupsDone,
      owed,
      weekExpected: exWeek,
      weekLogged: loggedThisWeek,
      makeupsLeft:
        ct === 'No School' ? 0 : Math.max(0, Math.max(0, expectedByWeekEnd - done - excused) - Math.max(0, exWeek - loggedThisWeek)),
    });
    const left = exWeek - loggedThisWeek;
    if (left > 0 && ct !== 'No School') toSee.push({ studentId: s.id, name, left });
  }

  return { rows, directWeeksSoFar, weeks, weekType: ct, toSee };
}

function referenceWeekStreak(data, today) {
  const cm = dates.toISO(dates.mondayOf(today));
  const received = new Map();
  for (const l of data.sessionLogs) {
    const d = l.studentId && (l.attendance === 'Present' || l.attendance === 'Makeup') ? dates.parseISO(l.date) : null;
    if (!d) continue;
    const key = `${l.studentId}|${dates.toISO(dates.mondayOf(d))}`;
    received.set(key, (received.get(key) ?? 0) + 1);
  }
  const firstMonday = data.settings.tracker.firstMonday;
  const students = people
    .activeStudents(data)
    .filter((s) => s.enrolled !== false)
    .map((s) => ({ s, start: referenceStartMonday(s.enrolledDate || s.dateAdded, firstMonday) }));
  const complete = (monday) => {
    let anyone = false;
    for (const { s, start } of students) {
      const want = monday >= start ? referenceWeekSessions(s.perPeriod, s.sessionsPerPeriod ?? 0, 'Direct') : 0;
      if (!want) continue;
      anyone = true;
      if ((received.get(`${s.id}|${monday}`) ?? 0) < want) return false;
    }
    return anyone ? true : null;
  };
  const direct = tracker.trackerWeeks(data).filter((w) => w.type === 'Direct' && w.monday <= cm);
  let streak = 0;
  for (let i = direct.length - 1; i >= 0; i--) {
    const ok = complete(direct[i].monday);
    if (ok === null) continue;
    if (!ok) {
      if (direct[i].monday === cm) continue;
      break;
    }
    streak++;
  }
  return streak;
}

test('computeTracker and weekStreak match reference on synthetic test data across calendar dates', () => {
  const data = buildTestData({ defaults, dates, schoolDays, schedule, tracker });
  const weeks = tracker.trackerWeeks(data);
  const directWeek = weeks.find((w) => w.type === 'Direct')?.monday ?? '2026-08-17';
  const indirectWeek = weeks.find((w) => w.type === 'Indirect')?.monday ?? '2026-09-14';
  const noSchoolWeek = weeks.find((w) => w.type === 'No School')?.monday ?? '2026-11-23';

  const checkDates = [
    day(2026, 8, 10), // before school year
    dates.parseISO(directWeek), // Monday of Direct week
    dates.addDays(dates.parseISO(directWeek), 2), // mid-week Direct
    dates.addDays(dates.parseISO(directWeek), 6), // Sunday of Direct week
    dates.addDays(dates.parseISO(indirectWeek), 1), // Indirect week
    dates.addDays(dates.parseISO(noSchoolWeek), 3), // No School week
    day(2026, 12, 10), // mid-fall Thursday
    day(2027, 4, 15), // spring
    day(2027, 6, 15), // after school year
  ];

  for (const when of checkDates) {
    assert.deepEqual(tracker.computeTracker(data, when), referenceComputeTracker(data, when));
    assert.equal(tracker.weekStreak(data, when), referenceWeekStreak(data, when));
  }
});

test('computeTracker handles all perPeriod, attendance, enrollment, future/invalid log, and non-Monday calendar edge cases', () => {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2026-10-02',
    sessionDays: 5,
    indirectWeeks: ['2026-09-07'],
    noSchoolWeeks: ['2026-09-14'],
    noSchoolDays: [],
  };
  const mk = (id, firstName, lastName, over) => ({
    ...defaults.newStudent(),
    id,
    firstName,
    lastName,
    serviceMinutes: 30,
    ...over,
  });
  d.students = [
    mk('w1', 'Alice', 'Adams', { perPeriod: 'Weekly', sessionsPerPeriod: 2 }),
    mk('m31', 'Ben', 'Brooks', { perPeriod: '3:1 Model', sessionsPerPeriod: 2, dateAdded: '2026-08-26' }),
    mk('mo', 'Cara', 'Clark', { perPeriod: 'Monthly', sessionsPerPeriod: 4, enrolledDate: '2026-08-24' }),
    mk('yr', 'Dan', 'Diaz', { perPeriod: 'Yearly', sessionsPerPeriod: 12 }),
    mk('co', 'Eva', 'Ellis', { perPeriod: 'Consult only', sessionsPerPeriod: null }),
    mk('none', 'Fay', 'Foster', { perPeriod: '', sessionsPerPeriod: null }),
    mk('un', 'Gus', 'Grant', { perPeriod: 'Weekly', sessionsPerPeriod: 1, enrolled: false }),
    mk('fut', 'Hana', 'Hayes', { perPeriod: 'Weekly', sessionsPerPeriod: 1, enrolledDate: '2026-10-05' }),
    mk('dis', 'Ian', 'Ibarra', { perPeriod: 'Weekly', sessionsPerPeriod: 1, dismissed: true }),
    mk('blank', '', '', { perPeriod: 'Weekly', sessionsPerPeriod: 1 }),
  ];
  d.sessionLogs = [
    log('l1', 'w1', '2026-08-18', 'Present'),
    log('l2', 'w1', '2026-08-20', 'Makeup'),
    log('l3', 'w1', '2026-09-21', 'SLP Absent'),
    log('l4', 'w1', '2026-09-22', 'SLP Unavailable'),
    log('l5', 'w1', '2026-09-24', 'Present'), // later in same week (> today)
    log('l6', 'w1', '2026-09-29', 'Makeup'), // future week: still counts in makeupsDone
    log('l7', 'w1', '', 'Makeup'), // blank date: counts in makeupsDone only
    log('l8', 'w1', '2026-09-22', ''), // blank attendance: ignored
    log('l9', 'w1', '2026-09-22', 'Student Absent'), // excused
    log('l10', 'w1', '2026-09-22', 'Field Trip'), // custom excused
    log('l11', 'mo', '2026-08-20', 'Present'), // before enrolledDate: ignored
    log('l12', 'mo', '2026-08-25', 'Present'),
    log('l13', 'm31', '2026-08-25', 'Present'), // before dateAdded without enrolledDate: counts
    log('l14', '', '2026-09-22', 'Present'), // missing studentId
    log('l15', 'w1', '2026-02-30', 'Present'), // invalid calendar date
    log('l16', 'w1', 'not-a-date', 'Present'), // malformed date
  ];

  // Test mid-week (dow+1 < sessionDays), end-of-week (dow+1 >= sessionDays), and Indirect/No School weeks
  for (const when of [day(2026, 9, 22), day(2026, 9, 25), day(2026, 9, 9), day(2026, 9, 16)]) {
    assert.deepEqual(tracker.computeTracker(d, when), referenceComputeTracker(d, when));
    assert.equal(tracker.weekStreak(d, when), referenceWeekStreak(d, when));
  }

  // Non-Monday firstMonday and inverted/empty calendar ranges
  d.settings.tracker.firstMonday = '2026-08-19';
  assert.deepEqual(tracker.computeTracker(d, day(2026, 9, 22)), referenceComputeTracker(d, day(2026, 9, 22)));
  assert.equal(tracker.weekStreak(d, day(2026, 9, 22)), referenceWeekStreak(d, day(2026, 9, 22)));

  d.settings.tracker.lastDay = '2026-08-01';
  assert.deepEqual(tracker.computeTracker(d, day(2026, 9, 22)), referenceComputeTracker(d, day(2026, 9, 22)));
  assert.equal(tracker.weekStreak(d, day(2026, 9, 22)), 0);

  d.settings.tracker.firstMonday = '';
  assert.deepEqual(tracker.computeTracker(d, day(2026, 9, 22)), referenceComputeTracker(d, day(2026, 9, 22)));
  assert.equal(tracker.weekStreak(d, day(2026, 9, 22)), 0);
});

test('weekStreak counts consecutive Direct weeks across breaks and reflects in-place data mutations', () => {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2026-10-02',
    sessionDays: 5,
    indirectWeeks: ['2026-08-31'],
    noSchoolWeeks: ['2026-09-07'],
    noSchoolDays: [],
  };
  const s = (id, perPeriod, sessionsPerPeriod, over = {}) => ({
    ...defaults.newStudent(),
    id,
    firstName: id,
    lastName: 'Test',
    perPeriod,
    sessionsPerPeriod,
    ...over,
  });
  d.students = [
    s('a', 'Weekly', 1),
    s('b', '3:1 Model', 2, { enrolledDate: '2026-08-24' }),
    s('c', 'Monthly', 2), // ignored by weekStreak
  ];

  // Weeks: 8/17 (Direct), 8/24 (Direct), 8/31 (Indirect), 9/07 (No School), 9/14 (Direct), 9/21 (Direct)
  d.sessionLogs = [
    log('1', 'a', '2026-08-18', 'Present'),
    log('2', 'a', '2026-08-25', 'Present'),
    log('3', 'b', '2026-08-25', 'Present'),
    log('4', 'b', '2026-08-27', 'Makeup'),
    log('5', 'a', '2026-09-15', 'Present'),
    log('6', 'b', '2026-09-15', 'Present'),
    log('7', 'b', '2026-09-17', 'Present'),
  ];

  // On 9/23 (Direct week 9/21 still in progress): 3 prior complete Direct weeks (8/17, 8/24, 9/14)
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), 3);
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), referenceWeekStreak(d, day(2026, 9, 23)));

  // Mutate sessionLogs in-place to complete current week 9/21 -> streak becomes 4
  d.sessionLogs.push(
    log('8', 'a', '2026-09-21', 'Present'),
    log('9', 'b', '2026-09-22', 'Present'),
    log('10', 'b', '2026-09-23', 'Present'),
  );
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), 4);
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), referenceWeekStreak(d, day(2026, 9, 23)));

  // Mutate tracker settings in-place to mark 8/24 as Indirect -> streak drops to 3
  d.settings.tracker.indirectWeeks.push('2026-08-24');
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), 3);
  assert.equal(tracker.weekStreak(d, day(2026, 9, 23)), referenceWeekStreak(d, day(2026, 9, 23)));
});

test('a planned session cancelled by a single day off is excused, not owed; break weeks stay unexpected', () => {
  const d = defaults.emptyData();
  d.settings.tracker = {
    ...d.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2026-10-02',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-08-31'],
    noSchoolDays: ['2026-08-24'],
  };
  d.students = [{ ...defaults.newStudent(), id: 'w1', firstName: 'Ana', lastName: 'Ruiz', perPeriod: 'Weekly', sessionsPerPeriod: 1, dateAdded: '2026-08-01' }];
  // Every Monday: 8/17 seen, 8/24 is a holiday, 8/31 is a break week.
  d.plannedSessions = [{ id: 'p1', studentIds: ['w1'], start: 540, minutes: 30, date: '2026-08-17', everyWeeks: 1, weekdays: ['mon'], until: '', setting: 'Individual', notes: '' }];
  d.sessionLogs = [log('l1', 'w1', '2026-08-17')];

  assert.deepEqual([...tracker.daysOffMissed(d, '2026-09-04')], [['w1', ['2026-08-24']]]);
  const row = tracker.computeTracker(d, day(2026, 9, 4)).rows[0];
  assert.equal(row.expected, 2, 'two school weeks; the break week is not expected');
  assert.equal(row.done, 1);
  assert.equal(row.excused, 1, 'the holiday Monday is excused');
  assert.equal(row.owed, 0, 'nothing owed for the holiday');

  // A session she logged by hand that day is left to its log, not counted twice.
  d.sessionLogs.push(log('l2', 'w1', '2026-08-24', 'No School'));
  assert.equal(tracker.computeTracker(d, day(2026, 9, 4)).rows[0].excused, 1);

  // A holiday still ahead isn't excused yet.
  d.sessionLogs.pop();
  assert.equal(tracker.daysOffMissed(d, '2026-08-21').size, 0);
});
