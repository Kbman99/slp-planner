// Domain regressions: a missed Evaluation session is not billable, and calendar due dates honor the supplied "today".
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, billing, defaults, reports, cal, evals, tracker;
before(async () => {
  loader = await createTestLoader();
  [billing, defaults, reports, cal, evals, tracker] = await Promise.all(
    ['billing', 'defaults', 'reports', 'calendarEvents', 'evals', 'tracker'].map((n) => loader.loadLib(n)),
  );
});
after(() => loader.close());

const evalLog = (id, attendance) => ({ ...defaults.newSessionLog(), id, date: '2026-12-01', studentId: 's1', attendance, setting: 'Evaluation', minutes: 45 });

function evalData() {
  const d = defaults.emptyData();
  d.students.push({ ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Zed' });
  d.sessionLogs.push(evalLog('blank', ''), evalLog('present', 'Present'), evalLog('makeup', 'Makeup'), evalLog('absent', 'Student Absent'), evalLog('slp', 'SLP Absent'));
  return d;
}

test('a missed Evaluation log is not billable; blank, Present and Makeup Evaluation logs still are', () => {
  const d = evalData();
  const billable = Object.fromEntries(d.sessionLogs.map((l) => [l.id, billing.isBillableLog(l)]));
  assert.deepEqual(billable, { blank: true, present: true, makeup: true, absent: false, slp: false });
  const rows = billing.billingRows(d, '2026-12', true, new Date(2026, 11, 13));
  // Missed sessions are listed for billing too, but never with a "participated" note.
  assert.equal(rows.length, 5);
  for (const r of rows.filter((x) => !x.missed)) assert.match(r.note, /participated in a 45-minute speech-language evaluation session/);
  const missed = rows.filter((x) => x.missed);
  assert.deepEqual(missed.map((r) => r.id).sort(), ['absent', 'slp']);
  for (const r of missed) assert.doesNotMatch(r.note, /participated/);
  assert.equal(missed.find((r) => r.id === 'absent').note, 'Ana did not receive a speech-language session: Student Absent.');
});

test('a missed session uses the SLP\'s own billing note once she writes one', () => {
  const d = evalData();
  d.sessionLogs.find((l) => l.id === 'absent').billingNote = 'Absent – parent called in sick.';
  const row = billing.billingRows(d, '2026-12', true, new Date(2026, 11, 13)).find((r) => r.id === 'absent');
  assert.equal(row.note, 'Absent – parent called in sick.');
});

test('session data leaves minutes, group size and progress note off a missed Evaluation log', () => {
  const d = evalData();
  const o = { who: [], from: '2026-08-01', to: '2027-06-30', initials: false, details: true, summary: true, chart: true, scores: true, groupNotes: false, contactType: '', rows: 6 };
  const { columns, rows } = reports.buildReport(d, 'sessionData', o, new Date(2026, 11, 13)).csv;
  const at = (l) => columns.findIndex((c) => c.label === l);
  const byAttendance = Object.fromEntries(rows.map((r) => [r[at('Attendance')], r]));
  for (const a of ['Student Absent', 'SLP Absent']) {
    const r = byAttendance[a];
    assert.deepEqual([r[at('Minutes')], r[at('Group size')], r[at('Progress note')]], ['', '', ''], a);
  }
  for (const a of ['', 'Present', 'Makeup']) {
    const r = byAttendance[a];
    assert.equal(r[at('Minutes')], '45', a);
    assert.match(r[at('Progress note')], /^Ana participated/, a);
  }
});

test('collectCalendarEvents computes IEP due dates as of the supplied today', () => {
  const d = defaults.emptyData();
  d.students.push({ ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Zed', speechOnly: true, annualDue: '2027-01-10', annualStatutoryDue: '2027-01-11' });
  d.iepMeetings.push({ ...defaults.newIepMeeting(), id: 'm1', date: '2027-01-08', person: 's1', meetingType: 'Annual' });
  const today = new Date(2027, 0, 11);
  const want = evals.iepMeetingDue(d, d.iepMeetings[0], '2027-01-11');
  assert.equal(want, '2027-01-11');
  const ev = cal.collectCalendarEvents(d, today, { cutoff: '' }).find((e) => e.uid === 'iep-m1');
  assert.match(ev.description, new RegExp(`Annual IEP due: Legal ${want} · Target 2027-01-10 · Target passed`));
});

test('collectCalendarEvents passes today to the eval due helpers', () => {
  const d = defaults.emptyData();
  d.students.push({ ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Zed' });
  d.caseloadEvals.push({ ...defaults.newCaseloadEval(), id: 'c1', studentId: 's1', consentDate: '2026-09-01' });
  d.initialEvals.push({ ...defaults.newInitialEval(), id: 'i1', firstName: 'Bo', lastName: 'Yu', consentDate: '2026-09-01' });
  for (const t of [new Date(2026, 9, 1), new Date(2027, 5, 1), new Date(2028, 0, 3)]) {
    const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const events = cal.collectCalendarEvents(d, t, { cutoff: '' });
    const date = (uid) => events.find((e) => e.uid === uid)?.date ?? '';
    assert.equal(date('celiep-c1'), evals.caseloadEvalIepDue(d.caseloadEvals[0], d, iso), iso);
    assert.equal(date('inidue-i1'), evals.initialEvalDue(d.initialEvals[0], d.settings, iso), iso);
  }
});

test('weekStreak ignores sessions logged before enrollment, like the tracker', () => {
  const d = defaults.emptyData();
  d.settings.tracker = { ...d.settings.tracker, firstMonday: '2026-08-17', lastDay: '2026-10-02', sessionDays: 5, indirectWeeks: [], noSchoolWeeks: [], noSchoolDays: [] };
  // Enrolled on a Wednesday: the week they join is not expected; a Monday log before enrollment must not pay off anything.
  d.students.push({ ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Zed', perPeriod: 'Weekly', sessionsPerPeriod: 1, enrolledDate: '2026-08-26' });
  d.sessionLogs.push({ ...defaults.newSessionLog(), id: 'pre', date: '2026-08-24', studentId: 's1', attendance: 'Present', setting: 'Individual', minutes: 30 });
  // Week of 8/31 completed with nothing logged after enrollment → no streak.
  assert.equal(tracker.weekStreak(d, new Date(2026, 8, 7)), 0);
  // Completing the first post-enrollment week (8/31) gives a streak of 1, not 2 (8/24 pre-enrollment week is not counted).
  d.sessionLogs.push({ ...defaults.newSessionLog(), id: 'post', date: '2026-09-01', studentId: 's1', attendance: 'Present', setting: 'Individual', minutes: 30 });
  assert.equal(tracker.weekStreak(d, new Date(2026, 8, 7)), 1);
});
