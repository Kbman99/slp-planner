// A student who hasn't enrolled yet isn't expected at sessions, in plans or in progress reports.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, tracker, schedule, evals, dashboard, defaults, people;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  [tracker, schedule, evals, dashboard, defaults, people] = [await load('tracker'), await load('schedule'), await load('evals'), await load('dashboard'), await load('defaults'), await load('people')];
});
after(() => server.close());

const day = (m, d, y = 2026) => new Date(y, m - 1, d);
function sample(over = {}) {
  const d = defaults.emptyData();
  d.settings.tracker = { firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 5, indirectWeeks: [], noSchoolWeeks: [], noSchoolDays: [] };
  const s = (id, x) => ({ ...defaults.newStudent(), id, firstName: id, lastName: 'Z', serviceMinutes: 30, perPeriod: 'Weekly', sessionsPerPeriod: 1, ...x });
  d.students = [s('old', {}), s('new', over)];
  return d;
}
const log = (studentId, date) => ({ id: `${studentId}${date}`, billed: false, date, studentId, attendance: 'Present', setting: '', minutes: 30, goals: [], notes: '', groupNotes: '', groupId: '' });
const row = (d, when) => tracker.computeTracker(d, when).rows.find((r) => r.studentId === 'new');
const waiting = (d, when) => tracker.computeTracker(d, when).toSee.map((x) => x.studentId);

test('a future enrollment date keeps a student out until that day', () => {
  const d = sample({ enrolledDate: '2026-12-14' });
  assert.equal(row(d, day(12, 11)), undefined);
  assert.deepEqual(waiting(d, day(12, 11)), ['old']);
  assert.deepEqual([row(d, day(12, 14)).weekExpected, row(d, day(12, 14)).owed], [1, 0]);
  assert.deepEqual(waiting(d, day(12, 14)), ['new', 'old']);
});

test('enrolling midweek leaves that week out of the to-see list too', () => {
  const d = sample({ enrolledDate: '2026-12-09' });
  assert.deepEqual([row(d, day(12, 11)).weekExpected, row(d, day(12, 11)).owed], [0, 0]);
  assert.deepEqual(waiting(d, day(12, 11)), ['old']);
  assert.deepEqual(waiting(d, day(12, 15)), ['new', 'old']);
});

test('sessions from before the enrollment date do not pay off ones missed since', () => {
  const d = sample({ enrolledDate: '2026-11-02' });
  d.sessionLogs = ['2026-09-01', '2026-09-08', '2026-11-03'].map((x) => log('new', x));
  const r = row(d, day(11, 20));
  assert.deepEqual([r.expected, r.done, r.owed], [3, 1, 2]);
});

test('the date added is still the start when there is no enrollment date, and earlier logs still count', () => {
  const d = sample({ dateAdded: '2026-11-02' });
  d.sessionLogs = [log('new', '2026-10-30')];
  const r = row(d, day(11, 20));
  assert.deepEqual([r.expected, r.done, r.owed], [3, 1, 2]);
});

test('a planned group leaves out whoever has not enrolled, without changing the plan', () => {
  const d = sample({ enrolledDate: '2026-12-14' });
  const plan = (id, studentIds) => ({ id, studentIds, start: 600, minutes: 30, date: '2026-12-08', everyWeeks: 1, weekdays: ['tue'], until: '', setting: 'Group', notes: '' });
  d.plannedSessions = [plan('both', ['old', 'new']), plan('solo', ['new'])];
  assert.deepEqual(schedule.plansOn(d, '2026-12-08').map((p) => [p.id, p.studentIds]), [['both', ['old']]]);
  assert.deepEqual(schedule.plansOn(d, '2026-12-15').map((p) => p.studentIds.length), [2, 1]);
  assert.deepEqual(d.plannedSessions[0].studentIds, ['old', 'new']);
});

test('no progress report is expected for a quarter that was due before they enrolled', () => {
  const [, s] = sample({ enrolledDate: '2026-11-02', dateAdded: '2026-08-20' }).students;
  assert.equal(evals.reportExpected(s, '2026-10-16'), false);
  assert.equal(evals.reportExpected(s, '2026-12-18'), true);
  assert.equal(evals.reportExpected({ ...s, enrolled: false }, '2026-12-18'), false);
});

test('the dashboard leaves them out of minutes and family contact, but keeps their IEP dates', () => {
  const d = sample({ enrolledDate: '2027-01-05', annualDue: '2026-12-15' });
  d.settings.progressDue = { q1: '2026-10-16', q2: '2026-12-18', q3: '2027-03-12', q4: '2027-05-27' };
  const s = dashboard.computeDashboard(d, day(12, 10));
  assert.equal(s.minutesWeek, 30);
  assert.equal(s.scheduledCount, 1);
  assert.deepEqual(s.noContact.map((x) => x.studentId), ['old']);
  assert.ok([...s.attention, ...s.comingUp].some((x) => x.text === 'Annual IEP due – new Z'));
  assert.equal(people.pendingEnrollment(d.students[1], '2026-12-10'), 'Enrolls 1/5/2027');
});
