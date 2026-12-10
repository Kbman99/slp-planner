// Student Snapshot actionable analytics: progress-report workflow, goal measurement coverage, and service delivery.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, defaults, snapshot, progressReports;
before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  [defaults, snapshot, progressReports] = [
    await load('defaults'),
    await load('snapshot'),
    await load('progressReports'),
  ];
});
after(() => server.close());

const day = (m, d, y = 2026) => new Date(y, m - 1, d);

function fixture(studentOver = {}, dueOver = {}) {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  d.settings.progressDue = {
    q1: '2026-10-09',
    q2: '2026-12-18',
    q3: '2027-03-05',
    q4: '2027-05-27',
    ...dueOver,
  };
  const student = {
    ...defaults.newStudent(),
    id: 'stu-1',
    firstName: 'Maya',
    lastName: 'Lopez',
    serviceMinutes: 30,
    perPeriod: 'Weekly',
    sessionsPerPeriod: 1,
    ...studentOver,
  };
  d.students = [student];
  return d;
}

const makeGoal = (id, num, nickname, over = {}) => ({
  ...defaults.newGoal(),
  id,
  studentId: 'stu-1',
  goal: num,
  nickname,
  fullGoal: `${nickname} with 80% accuracy.`,
  status: 'Active',
  ...over,
});

const makeLog = (id, date, attendance, goals = []) => ({
  id,
  billed: false,
  date,
  studentId: 'stu-1',
  attendance,
  setting: 'Individual',
  minutes: 30,
  goals: goals.map((g) => ({
    goalId: g.goalId,
    score: g.score ?? '',
    level: g.level ?? 'Word',
    rating: g.rating ?? '',
    support: g.support ?? 'Minimal',
  })),
  notes: '',
  groupNotes: '',
  groupId: '',
});

test('nextProgressDue surfaces overdue unwritten and written-unsent reports before upcoming quarters', () => {
  const d = fixture();
  const now = day(12, 10);

  // Q1 was due 10/9/2026 and has no mark -> overdue Write Q1
  const s1 = snapshot.computeSnapshot(d, 'stu-1', 'q2', now);
  assert.equal(s1.progressAction.status, 'action');
  assert.equal(s1.progressAction.quarter, 'q1');
  assert.equal(s1.progressAction.step, 'write');
  assert.equal(s1.progressAction.urgency, 'overdue');
  assert.equal(s1.progressAction.daysUntil, -62);
  assert.equal(s1.progressAction.outstandingCount, 4);
  assert.match(s1.nextProgressDue, /^Write Q1 · Overdue · 10\/9\/2026 · 62 days late$/);

  // Marking Q1 written (not sent) advances the action to Send Q1 (still overdue)
  d.progressReports['stu-1'] = { q1: { written: true, sent: false, notes: '' } };
  const s2 = snapshot.computeSnapshot(d, 'stu-1', 'q2', now);
  assert.equal(s2.progressAction.status, 'action');
  assert.equal(s2.progressAction.quarter, 'q1');
  assert.equal(s2.progressAction.step, 'send');
  assert.equal(s2.progressAction.urgency, 'overdue');
  assert.match(s2.nextProgressDue, /^Send Q1 · Overdue · 10\/9\/2026 · 62 days late$/);

  // Marking Q1 written AND sent advances to Q2 (due in 8 days -> soon)
  d.progressReports['stu-1'] = { q1: { written: true, sent: true, notes: '' } };
  const s3 = snapshot.computeSnapshot(d, 'stu-1', 'q2', now);
  assert.equal(s3.progressAction.status, 'action');
  assert.equal(s3.progressAction.quarter, 'q2');
  assert.equal(s3.progressAction.step, 'write');
  assert.equal(s3.progressAction.urgency, 'soon');
  assert.equal(s3.progressAction.daysUntil, 8);
  assert.equal(s3.progressAction.doneCount, 1);
  assert.equal(s3.progressAction.expectedCount, 4);
  assert.equal(s3.nextProgressDue, 'Write Q2 · Due 12/18/2026 · in 8 days');
});

test('progress report eligibility respects dismissed, unenrolled, mid-year additions, and all-done states', () => {
  const now = day(12, 10);

  // Dismissed student -> not expected
  const dismissed = snapshot.computeSnapshot(fixture({ dismissed: true }), 'stu-1', 'q2', now);
  assert.equal(dismissed.progressAction.status, 'not_expected');
  assert.equal(dismissed.progressAction.reason, 'Dismissed');

  // Not enrolled -> not expected
  const unenrolled = snapshot.computeSnapshot(fixture({ enrolled: false }), 'stu-1', 'q2', now);
  assert.equal(unenrolled.progressAction.status, 'not_expected');
  assert.equal(unenrolled.progressAction.reason, 'Pending enrollment');

  // Future enrollment date skips Q1 and Q2, surfaces Q3
  const futureEnroll = snapshot.computeSnapshot(fixture({ enrolledDate: '2027-01-05' }), 'stu-1', 'q2', now);
  assert.equal(futureEnroll.progressAction.status, 'action');
  assert.equal(futureEnroll.progressAction.quarter, 'q3');
  assert.equal(futureEnroll.progressAction.expectedCount, 2);
  assert.equal(futureEnroll.progressAction.urgency, 'upcoming');

  // Joined after Q1 due date skips Q1, surfaces Q2
  const lateAdd = snapshot.computeSnapshot(fixture({ dateAdded: '2026-11-02' }), 'stu-1', 'q2', now);
  assert.equal(lateAdd.progressAction.status, 'action');
  assert.equal(lateAdd.progressAction.quarter, 'q2');
  assert.equal(lateAdd.progressAction.expectedCount, 3);

  // All expected reports written & sent -> all_done
  const allDoneData = fixture({ dateAdded: '2026-11-02' });
  allDoneData.progressReports['stu-1'] = {
    q2: { written: true, sent: true, notes: '' },
    q3: { written: true, sent: true, notes: '' },
    q4: { written: true, sent: true, notes: '' },
  };
  const allDone = snapshot.computeSnapshot(allDoneData, 'stu-1', 'q2', now);
  assert.equal(allDone.progressAction.status, 'all_done');
  assert.equal(allDone.progressAction.doneCount, 3);
  assert.equal(allDone.progressAction.expectedCount, 3);
  assert.equal(allDone.nextProgressDue, 'All 3 expected reports written and sent');
});

test('unscheduled progress report quarters fall back cleanly without false overdue warnings', () => {
  const now = day(12, 10);
  const d = fixture({}, { q1: '', q2: '', q3: '', q4: '' });

  const s1 = snapshot.computeSnapshot(d, 'stu-1', 'year', now);
  assert.equal(s1.progressAction.status, 'action');
  assert.equal(s1.progressAction.quarter, 'q1');
  assert.equal(s1.progressAction.urgency, 'unscheduled');
  assert.equal(s1.progressAction.due, '');
  assert.equal(s1.progressAction.daysUntil, null);
  assert.equal(s1.nextProgressDue, 'Write Q1 · No due date set');

  // Mixed: Q1 unscheduled, Q2 scheduled -> prioritizes scheduled Q2 first
  const mixed = fixture({}, { q1: '', q2: '2026-12-18', q3: '', q4: '' });
  const s2 = snapshot.computeSnapshot(mixed, 'stu-1', 'q2', now);
  assert.equal(s2.progressAction.status, 'action');
  assert.equal(s2.progressAction.quarter, 'q2');
  assert.equal(s2.progressAction.urgency, 'soon');

  // Shared helper matches ProgressReports step logic
  assert.equal(progressReports.progressReportStep(d.students[0], '', { written: false, sent: false, notes: '' }), 'write');
  assert.equal(progressReports.progressReportStep(d.students[0], '', { written: true, sent: false, notes: '' }), 'send');
  assert.equal(progressReports.progressReportStep(d.students[0], '', { written: true, sent: true, notes: '' }), 'done');
});

test('goalCoverage distinguishes missing/limited numeric data from poor progress and excludes closed goals', () => {
  const d = fixture();
  d.goals = [
    makeGoal('g1', 'Goal 1', '/r/ words'), // 0 sessions in Q2
    makeGoal('g2', 'Goal 2', 'Wh-questions'), // targeted twice, only non-numeric / blank scores
    makeGoal('g3', 'Goal 3', 'Final consonants'), // 2 numeric scores (limited)
    makeGoal('g4', 'Goal 4', 'Following directions'), // 3 numeric scores (even if low, NOT flagged as missing data)
    makeGoal('g5', 'Goal 5', 'Old /s/ goal', { status: 'Mastered' }), // closed -> excluded from active coverage
  ];
  d.sessionLogs = [
    // Q1 log (outside Q2 window 2026-10-10..2026-12-18) — should not count in Q2
    makeLog('l0', '2026-09-20', 'Present', [{ goalId: 'g1', score: '80%' }]),
    // Q2 logs
    makeLog('l1', '2026-10-15', 'Present', [
      { goalId: 'g2', score: 'worked on prompts' },
      { goalId: 'g3', score: '60%' },
      { goalId: 'g4', score: '40%' },
    ]),
    makeLog('l2', '2026-11-05', 'Present', [
      { goalId: 'g2', score: '' },
      { goalId: 'g3', score: '7/10' },
      { goalId: 'g4', score: '35%' },
    ]),
    makeLog('l3', '2026-11-19', 'Present', [{ goalId: 'g4', score: '30%' }]),
  ];

  const s = snapshot.computeSnapshot(d, 'stu-1', 'q2', day(12, 10));
  const gc = s.goalCoverage;
  assert.equal(gc.from, '2026-10-10');
  assert.equal(gc.to, '2026-12-18');
  assert.equal(gc.activeGoals, 4);
  assert.equal(gc.closedGoals, 1);
  assert.equal(gc.needingData, 3);
  assert.deepEqual(gc.untargeted.map((x) => x.goalId), ['g1']);
  assert.deepEqual(gc.unscored.map((x) => x.goalId), ['g2']);
  assert.deepEqual(gc.limited.map((x) => x.goalId), ['g3']);
  // g4 has 3 low numeric scores -> sufficient data coverage (not conflated with missing data)
  assert.deepEqual(gc.sufficient.map((x) => x.goalId), ['g4']);
  assert.equal(gc.totalObservations, 7);
  assert.equal(gc.numericObservations, 5);
});

test('serviceCoverage reports open makeups with date span and avoids false counts when paused or unscheduled', () => {
  const d = fixture({ dateAdded: '2026-11-02' });
  d.sessionLogs = [
    makeLog('l1', '2026-11-03', 'Present'),
    makeLog('l2', '2026-11-10', 'SLP Absent'),
  ];
  const s = snapshot.computeSnapshot(d, 'stu-1', 'q2', day(11, 20));
  assert.equal(s.serviceCoverage.status, 'active');
  assert.equal(s.serviceCoverage.from, '2026-11-02');
  assert.equal(s.serviceCoverage.to, '2026-11-20');
  assert.equal(s.serviceCoverage.expected, 3);
  assert.equal(s.serviceCoverage.done, 1);
  assert.equal(s.serviceCoverage.owed, 2);

  // Pending enrollment does not report owed makeups
  const pending = snapshot.computeSnapshot(fixture({ enrolledDate: '2027-01-05' }), 'stu-1', 'q2', day(11, 20));
  assert.equal(pending.serviceCoverage.status, 'pending_enrollment');
  assert.equal(pending.serviceCoverage.owed, 0);
  assert.equal(pending.serviceCoverage.pendingNote, 'Enrolls 1/5/2027');

  // Consult-only and unscheduled students are distinguished cleanly
  const consult = snapshot.computeSnapshot(fixture({ perPeriod: 'Consult only', sessionsPerPeriod: null }), 'stu-1', 'q2', day(11, 20));
  assert.equal(consult.serviceCoverage.status, 'consult');
  const unsched = snapshot.computeSnapshot(fixture({ perPeriod: '', sessionsPerPeriod: null }), 'stu-1', 'q2', day(11, 20));
  assert.equal(unsched.serviceCoverage.status, 'unscheduled');
});
