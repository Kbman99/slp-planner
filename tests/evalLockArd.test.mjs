// Evaluation lock rules: a locked evaluation (or a no-testing REED) restarts the triennial at lock + 3 years − 1 day,
// and the evaluation sets the ARD deadline (initial: lock + 20, re-eval revision: lock + 30), whatever the meeting type.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, evals, tracker, pip;

before(async () => {
  loader = await createTestLoader();
  [defaults, evals, tracker, pip] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('evals'),
    loader.loadLib('tracker'),
    loader.loadLib('pip'),
  ]);
});

after(() => loader.close());

const TODAY = '2026-12-13';

function data() {
  const d = defaults.emptyData();
  d.settings.tracker = { firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 5, indirectWeeks: [], noSchoolWeeks: [], noSchoolDays: [] };
  d.students = [{ ...defaults.newStudent(), id: 'stu', firstName: 'Maya', triennialDue: '2027-01-10', triennialStatutoryDue: '2027-01-11' }];
  return d;
}

const reeval = (over = {}) => {
  const ev = { ...defaults.newCaseloadEval(), id: 're', studentId: 'stu', ...over };
  ev.checklist = { ...ev.checklist, ...(over.checklist ?? {}) };
  return ev;
};

test('defaults follow AISD: initial ARD 20 days, revision ARD 30 days', () => {
  const s = defaults.defaultSettings();
  assert.equal(s.initialIepDays, 20);
  assert.equal(s.reevalArdDays, 30);
});

test('lock date by REED result', () => {
  const locked = reeval({ reportDate: '2026-12-01', checklist: { report: true } });
  assert.equal(evals.reevalLockDate(locked, TODAY), '2026-12-01');
  assert.equal(evals.reevalLockDate(reeval({ reportDate: '2026-12-01' }), TODAY), '', 'report not checked off is not locked');
  assert.equal(evals.reevalLockDate(reeval({ reportDate: '2026-12-20', checklist: { report: true } }), TODAY), '', 'never a future lock');
  assert.equal(evals.reevalLockDate(reeval({ reedOutcome: 'noTesting', reedDate: '2026-12-05' }), TODAY), '2026-12-05');
  assert.equal(evals.reevalLockDate(reeval({ reedOutcome: 'otherTesting', reportDate: '2026-12-02' }), TODAY), '2026-12-02');
  assert.equal(evals.reevalLockDate(reeval({ reedOutcome: 'otherTesting' }), TODAY), '');
});

test('triennial restarts at lock + 3 years − 1 day, never moving backwards', () => {
  const student = data().students[0];
  assert.deepEqual(evals.triennialFromLock(student, '2026-12-01'), { triennialDue: '2029-11-30', triennialStatutoryDue: '2029-12-01' });
  assert.equal(evals.triennialFromLock({ triennialDue: '2029-11-30', triennialStatutoryDue: '2029-12-01' }, '2026-12-01'), null);
  assert.equal(evals.triennialFromLock(student, ''), null);
});

test('REED results: no speech testing has no report due and finishes at the REED', () => {
  const d = data();
  const none = reeval({ reedOutcome: 'noTesting', reedDate: '2026-12-05', consentDate: '2026-11-01' });
  assert.equal(evals.caseloadEvalIepDue(none, d, TODAY), '');
  assert.equal(evals.caseloadEvalStage(none), 'done');
  const other = reeval({ reedOutcome: 'otherTesting', reedDate: '2026-12-05' });
  assert.equal(evals.caseloadEvalIepDue(other, d, TODAY), '');
  assert.equal(evals.caseloadEvalStage(reeval({ reedOutcome: 'otherTesting' })), 'active');
});

test('revision ARD is due 30 days after the lock and is answered by any meeting held after it', () => {
  const d = data();
  d.caseloadEvals = [reeval({ reportDate: '2026-12-01', checklist: { report: true } })];
  assert.deepEqual(evals.reevalArdOwed(d, 'stu', TODAY), { kind: 'reeval', evalId: 're', lock: '2026-12-01', due: '2026-12-31' });

  const meeting = { ...defaults.newIepMeeting(), id: 'm', person: 'stu', meetingType: 'Annual', date: '2026-12-18' };
  d.iepMeetings = [meeting];
  assert.equal(evals.iepMeetingDue(d, meeting, TODAY), '2026-12-31', 'the evaluation sets the deadline, not the meeting type');

  meeting.done = true;
  assert.equal(evals.reevalArdOwed(d, 'stu', TODAY), null);

  d.caseloadEvals = [reeval({ reedOutcome: 'noTesting', reedDate: '2026-12-01' })];
  assert.equal(evals.reevalArd(d, 'stu', TODAY), null, 'a REED with no testing calls for no ARD');
});

test('initial ARD is due 20 days after the initial evaluation locks', () => {
  const d = data();
  const ie = { ...defaults.newInitialEval(), id: 'ie', firstName: 'Leo', consentDate: '2026-10-01', reportDate: '2026-12-01' };
  ie.checklist = { ...ie.checklist, report: true };
  d.initialEvals = [ie];
  const meeting = { ...defaults.newIepMeeting(), id: 'm', person: 'ie', meetingType: 'Initial', date: '' };
  d.iepMeetings = [meeting];
  assert.equal(evals.evalArdFor(d, meeting, TODAY)?.kind, 'initial');
  assert.equal(evals.iepMeetingDue(d, meeting, TODAY), '2026-12-21');
});

test('Pip counts makeups owed with this week\'s sessions', () => {
  const d = data();
  d.students[0].sessionsPerPeriod = 1;
  d.students[0].perPeriod = 'Weekly';
  d.students[0].dateAdded = '2026-11-30';
  // Monday Dec 7 – Friday Dec 11 had a session expected and none logged; this week (Dec 14) one more is due.
  const r = tracker.computeTracker(d, new Date(2026, 11, 14));
  const row = r.rows[0];
  assert.equal(r.toSee[0].left, 1);
  assert.equal(row.makeupsLeft, 2, 'two earlier weeks missed (Nov 30 and Dec 7)');
  const summary = { caseloadSize: 1, weekExpected: 5, scheduledCount: 0, weekType: 'Direct', toSee: 1, toSeeList: r.toSee, makeupsLeft: 2, behind: row.owed, weekLogged: 0, streak: 0, attention: [] };
  assert.equal(row.owed, 2);
  const line = pip.pipGreeting(summary, 5, new Date(2026, 11, 16)).line;
  assert.match(line, /Three sessions still to log this week|three sessions left, including two makeups/);

  // Nobody is on the Makeups owed list: the extra sessions needed by Friday are catch-up sessions, not makeups.
  const caughtUp = pip.pipGreeting({ ...summary, behind: 0, weekLogged: 3 }, 5, new Date(2026, 11, 15)).line;
  assert.match(caughtUp, /plus two catch-up sessions/);
  assert.doesNotMatch(caughtUp, /makeup/);
  const allSeen = pip.pipGreeting({ ...summary, behind: 0, toSee: 0, toSeeList: [], makeupsLeft: 1 }, 5, new Date(2026, 11, 15)).line;
  assert.match(allSeen, /One catch-up session still needed\./);
});

test('internal due date and peer-review ask date follow the SLP\'s role', () => {
  const d = data();
  // No calendar entered: school days fall back to weekdays. Consent 11/2 + 60 = Fri 1/1/2027 federal.
  d.students[0].triennialDue = '2029-01-01';
  d.students[0].triennialStatutoryDue = '2029-01-02';
  d.settings.tracker = { ...d.settings.tracker, noSchoolWeeks: ['2026-12-21', '2026-12-28'] };
  const ev = reeval({ consentDate: '2026-11-02' });
  assert.equal(evals.reevalFederalDue(ev, d, TODAY), '2027-01-01');
  // Support evaluator (other disciplines test): 7 school days before, skipping the winter break.
  assert.equal(evals.caseloadEvalRole({ ...ev, reedOutcome: 'speechTesting' }, d), 'supportEvaluator');
  assert.equal(evals.caseloadEvalInternalDue({ ...ev, reedOutcome: 'speechTesting' }, d, TODAY), '2026-12-10');
  // Only speech is tested: report manager, 5 school days before.
  assert.equal(evals.caseloadEvalRole({ ...ev, reedOutcome: 'speechOnlyTesting' }, d), 'reportManager');
  assert.equal(evals.caseloadEvalInternalDue({ ...ev, reedOutcome: 'speechOnlyTesting' }, d, TODAY), '2026-12-14');
  // Before the REED decides, the student's Speech only flag stands in.
  d.students[0].speechOnly = true;
  assert.equal(evals.caseloadEvalRole(ev, d), 'reportManager');
  // Peer review is requested 2 school days before the internal date; a typed date wins.
  assert.equal(evals.caseloadEvalPeerBy(ev, d, TODAY), '2026-12-10');
  assert.equal(evals.caseloadEvalPeerBy({ ...ev, peerReviewBy: '2026-12-01' }, d, TODAY), '2026-12-01');
  assert.equal(evals.caseloadEvalPeerBy({ ...ev, reedOutcome: 'otherTesting' }, d, TODAY), '');
});

test('older files with the old 30-day initial ARD default move to AISD\'s 20; a chosen value stays', () => {
  const old = defaults.emptyData();
  old.settings.initialIepDays = 30;
  delete old.settings.reevalArdDays;
  const moved = defaults.normalizeData(old).settings;
  assert.equal(moved.initialIepDays, 20);
  assert.equal(moved.reevalArdDays, 30);
  const custom = defaults.emptyData();
  custom.settings.initialIepDays = 25;
  delete custom.settings.reevalArdDays;
  assert.equal(defaults.normalizeData(custom).settings.initialIepDays, 25);
  // Once migrated (reevalArdDays saved), a 30 she picks later is kept.
  const chosen = defaults.emptyData();
  chosen.settings.initialIepDays = 30;
  assert.equal(defaults.normalizeData(chosen).settings.initialIepDays, 30);
});
