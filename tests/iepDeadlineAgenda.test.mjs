// Regression tests for R16-01 through R16-13 across dates, goalProgress, evals, dueMarks, iepAgenda,
// caseloadEvalAgenda, dashboard, billing, calendarEvents, and CaseloadEvals copy.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, dates, goalProgress, evals, dueMarks, iepAgenda, caseloadEvalAgenda, dashboard, billing, calendarEvents;
let navMod, dialogMod, caseloadEvalsPageMod;

before(async () => {
  globalThis.__TEST_CE_STORE__ = {
    data: null,
    setData: () => true,
    add: () => {},
    patch: () => {},
    remove: () => {},
  };
  loader = await createTestLoader({
    react: true,
    plugins: [
      {
        name: 'test-mock-store-ce',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' && importer) return '\0test-ce-store';
          return null;
        },
        load(id) {
          if (id === '\0test-ce-store') {
            return `export function useStore() { return globalThis.__TEST_CE_STORE__; }\nexport function openLink() {}\nexport function commitFocusedField() {}\n`;
          }
          return null;
        },
      },
    ],
  });
  [
    defaults,
    dates,
    goalProgress,
    evals,
    dueMarks,
    iepAgenda,
    caseloadEvalAgenda,
    dashboard,
    billing,
    calendarEvents,
    navMod,
    dialogMod,
    caseloadEvalsPageMod,
  ] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.loadLib('goalProgress'),
    loader.loadLib('evals'),
    loader.loadLib('dueMarks'),
    loader.loadLib('iepAgenda'),
    loader.loadLib('caseloadEvalAgenda'),
    loader.loadLib('dashboard'),
    loader.loadLib('billing'),
    loader.loadLib('calendarEvents'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/pages/CaseloadEvals.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_CE_STORE__;
  await loader.close();
});

const day = (y, m, d) => new Date(y, m - 1, d);

function baseData() {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    firstDay: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  return d;
}

const makeStudent = (over = {}) => ({
  ...defaults.newStudent(),
  id: 'stu-1',
  firstName: 'Maya',
  lastName: 'Lopez',
  ...over,
});

const makeReeval = (over = {}) => {
  const base = defaults.newCaseloadEval();
  return { ...base, id: 're-1', studentId: 'stu-1', ...over, checklist: { ...base.checklist, ...(over.checklist ?? {}) } };
};

const makeInitial = (over = {}) => {
  const base = defaults.newInitialEval();
  return { ...base, id: 'ie-1', firstName: 'Maya', lastName: 'Lopez', ...over, checklist: { ...base.checklist, ...(over.checklist ?? {}) } };
};

const makeMeeting = (over = {}) => ({
  ...defaults.newIepMeeting(),
  id: 'm-1',
  person: 'stu-1',
  ...over,
});

test('R16-01: earlier Annual deadline is not replaced by a later re-eval ARD deadline (evals, iepAgenda, dueMarks)', () => {
  const d = baseData();
  d.students = [makeStudent({ annualDue: '2026-12-09', annualStatutoryDue: '2026-12-10' })];
  d.caseloadEvals = [makeReeval({ reportDate: '2026-11-20', checklist: { report: true } })]; // ARD due 2026-12-20
  const m = makeMeeting({ meetingType: 'Annual', date: '2026-12-18' });
  d.iepMeetings = [m];

  // Before target (12/1): planner target is 12/9, statutory limit is 12/10, scheduled 12/18 is late.
  assert.equal(evals.iepMeetingDue(d, m, '2026-12-01'), '2026-12-09');
  assert.equal(evals.iepMeetingStatutoryDue(d, m, '2026-12-01'), '2026-12-10');
  const markBefore = dueMarks.meetingMark(d, m, '2026-12-01');
  assert.equal(markBefore.heading, 'Annual IEP');
  assert.equal(markBefore.shown, '2026-12-09');
  assert.equal(markBefore.target, '2026-12-09');
  assert.equal(markBefore.legal, '2026-12-10');
  assert.equal(markBefore.overdue, false);
  assert.match(markBefore.legalRule, /365 days/);

  const agenda = iepAgenda.buildIepAgenda(d, '2026-12-01');
  assert.equal(agenda.upcoming.size, 0);
  assert.equal(agenda.attention.length, 1);
  assert.equal(agenda.attention[0].meeting.id, m.id);
  assert.equal(agenda.attention[0].due, '2026-12-10');
  assert.equal(agenda.attention[0].late, true);
  assert.equal(agenda.attention[0].past, false);

  // On statutory 365th day (12/10): active due advances from 12/9 target to 12/10 legal limit, still not overdue.
  assert.equal(evals.iepMeetingDue(d, m, '2026-12-10'), '2026-12-10');
  assert.equal(evals.iepMeetingStatutoryDue(d, m, '2026-12-10'), '2026-12-10');
  const markOnLimit = dueMarks.meetingMark(d, m, '2026-12-10');
  assert.equal(markOnLimit.heading, 'Annual IEP');
  assert.equal(markOnLimit.shown, '2026-12-10');
  assert.equal(markOnLimit.kind, 'targetPassed');
  assert.equal(markOnLimit.overdue, false);

  // Day after statutory limit (12/11): overdue agrees with Annual legal limit, even though re-eval ARD is 12/20.
  const markOverdue = dueMarks.meetingMark(d, m, '2026-12-11');
  assert.equal(markOverdue.heading, 'Annual IEP');
  assert.equal(markOverdue.shown, '2026-12-10');
  assert.equal(markOverdue.overdue, true);

  // Scheduled on 12/10 (statutory limit) is on time; 12/11 (1 day past limit) is late.
  d.iepMeetings = [makeMeeting({ meetingType: 'Annual', date: '2026-12-10' })];
  const onLimit = iepAgenda.buildIepAgenda(d, '2026-12-01');
  assert.equal(onLimit.attention.length, 0);
  assert.equal([...onLimit.upcoming.values()].flat().length, 1);

  d.iepMeetings = [makeMeeting({ meetingType: 'Annual', date: '2026-12-11' })];
  const oneDayLate = iepAgenda.buildIepAgenda(d, '2026-12-01');
  assert.equal(oneDayLate.attention.length, 1);
  assert.equal(oneDayLate.attention[0].due, '2026-12-10');
  assert.equal(oneDayLate.attention[0].late, true);
});

test('R16-01: dueMarks.meetingMark agrees with earlier governing deadline for re-evals, initial evals, Triennial, and interleaved limits', () => {
  // 1. Annual is later than re-eval ARD (12/20 < 1/15): evaluation ARD governs.
  const d = baseData();
  d.students = [makeStudent({ annualDue: '2027-01-15', annualStatutoryDue: '2027-01-16' })];
  d.caseloadEvals = [makeReeval({ reportDate: '2026-11-20', checklist: { report: true } })]; // ARD due 2026-12-20
  const mLaterAnnual = makeMeeting({ meetingType: 'Annual', date: '2026-12-25' });
  d.iepMeetings = [mLaterAnnual];
  assert.equal(evals.iepMeetingDue(d, mLaterAnnual, '2026-12-01'), '2026-12-20');
  assert.equal(evals.iepMeetingStatutoryDue(d, mLaterAnnual, '2026-12-01'), '2026-12-20');
  const revWins = dueMarks.meetingMark(d, mLaterAnnual, '2026-12-01');
  assert.equal(revWins.heading, 'Revision ARD');
  assert.equal(revWins.shown, '2026-12-20');
  assert.equal(revWins.overdue, false);
  assert.equal(dueMarks.meetingMark(d, mLaterAnnual, '2026-12-21').overdue, true);

  // 2. Blank annualDue: evaluation ARD governs.
  d.students = [makeStudent({ annualDue: '' })];
  assert.equal(evals.iepMeetingDue(d, mLaterAnnual, '2026-12-01'), '2026-12-20');
  assert.equal(dueMarks.meetingMark(d, mLaterAnnual, '2026-12-01').heading, 'Revision ARD');

  // 3. Triennial meeting with earlier triennial deadline vs reset triennial deadline.
  d.students = [makeStudent({ triennialDue: '2026-12-09', triennialStatutoryDue: '2026-12-10' })];
  const mTri = makeMeeting({ meetingType: 'Triennial', date: '2026-12-18' });
  d.iepMeetings = [mTri];
  assert.equal(evals.iepMeetingDue(d, mTri, '2026-12-01'), '2026-12-09');
  assert.equal(evals.iepMeetingStatutoryDue(d, mTri, '2026-12-01'), '2026-12-10');
  const triWins = dueMarks.meetingMark(d, mTri, '2026-12-01');
  assert.equal(triWins.heading, 'Triennial review');
  assert.equal(triWins.shown, '2026-12-09');
  assert.equal(triWins.legal, '2026-12-10');
  assert.equal(dueMarks.meetingMark(d, mTri, '2026-12-11').overdue, true);

  d.students = [makeStudent({ triennialDue: '2029-11-19', triennialStatutoryDue: '2029-11-20' })];
  const revOverTri = dueMarks.meetingMark(d, mTri, '2026-12-01');
  assert.equal(revOverTri.heading, 'Revision ARD');
  assert.equal(revOverTri.shown, '2026-12-20');

  // 4. Initial eval locked + promoted student with an earlier annualDue on an Annual meeting (both student ID and eval ID).
  const dInit = baseData();
  dInit.students = [makeStudent({ annualDue: '2026-12-09', annualStatutoryDue: '2026-12-10' })];
  dInit.initialEvals = [makeInitial({ addedStudentId: 'stu-1', consentDate: '2026-10-01', reportDate: '2026-12-01', checklist: { report: true } })]; // 20d target 12/21, 30d legal 12/31
  for (const person of ['stu-1', 'ie-1']) {
    const mInitAnnual = makeMeeting({ person, meetingType: 'Annual', date: '2026-12-18' });
    dInit.iepMeetings = [mInitAnnual];
    assert.equal(evals.iepMeetingDue(dInit, mInitAnnual, '2026-12-05'), '2026-12-09');
    assert.equal(evals.iepMeetingStatutoryDue(dInit, mInitAnnual, '2026-12-05'), '2026-12-10');
    const mk = dueMarks.meetingMark(dInit, mInitAnnual, '2026-12-05');
    assert.equal(mk.heading, 'Annual IEP');
    assert.equal(mk.shown, '2026-12-09');
    assert.equal(mk.legal, '2026-12-10');
    assert.equal(dueMarks.meetingMark(dInit, mInitAnnual, '2026-12-11').overdue, true);
  }

  // 5. Interleaved limits: Initial ARD target (12/21) < Annual target (12/25), but Annual legal (12/26) < Initial ARD legal (12/31).
  const dInter = baseData();
  dInter.students = [makeStudent({ annualDue: '2026-12-25', annualStatutoryDue: '2026-12-26' })];
  dInter.initialEvals = [makeInitial({ addedStudentId: 'stu-1', consentDate: '2026-10-01', reportDate: '2026-12-01', checklist: { report: true } })];
  const mInter = makeMeeting({ meetingType: 'Annual', date: '2026-12-28' });
  dInter.iepMeetings = [mInter];
  // On 12/10: shown is 12/21 (Initial ARD target), legal is 12/26 (Annual legal limit).
  const interBefore = dueMarks.meetingMark(dInter, mInter, '2026-12-10');
  assert.equal(interBefore.shown, evals.iepMeetingDue(dInter, mInter, '2026-12-10'));
  assert.equal(interBefore.legal, evals.iepMeetingStatutoryDue(dInter, mInter, '2026-12-10'));
  assert.equal(interBefore.shown, '2026-12-21');
  assert.equal(interBefore.legal, '2026-12-26');
  assert.match(interBefore.legalRule, /Annual IEP/);
  // On 12/22 (after Initial ARD target passed): Annual target 12/25 governs.
  const interMid = dueMarks.meetingMark(dInter, mInter, '2026-12-22');
  assert.equal(interMid.heading, 'Annual IEP');
  assert.equal(interMid.shown, '2026-12-25');
  assert.equal(interMid.legal, '2026-12-26');
  assert.equal(interMid.overdue, false);
  // On 12/27 (past Annual legal limit 12/26): overdue even though Initial ARD legal is 12/31.
  const interLate = dueMarks.meetingMark(dInter, mInter, '2026-12-27');
  assert.equal(interLate.heading, 'Annual IEP');
  assert.equal(interLate.shown, '2026-12-26');
  assert.equal(interLate.overdue, true);

  // 6. Revision meeting keeps the evaluation ARD date, while Annual remains visible in Needs scheduling.
  const dRev = baseData();
  dRev.students = [makeStudent({ annualDue: '2026-12-09', annualStatutoryDue: '2026-12-10' })];
  dRev.caseloadEvals = [makeReeval({ reportDate: '2026-11-20', checklist: { report: true } })]; // ARD due 2026-12-20
  const mRev = makeMeeting({ meetingType: 'Revision', date: '2026-12-18' });
  dRev.iepMeetings = [mRev];
  assert.equal(evals.iepMeetingDue(dRev, mRev, '2026-12-01'), '2026-12-20');
  assert.equal(dueMarks.meetingMark(dRev, mRev, '2026-12-01').heading, 'Revision ARD');
  const revAgenda = iepAgenda.buildIepAgenda(dRev, '2026-12-01');
  assert.equal(revAgenda.attention.length, 0);
  assert.deepEqual(
    revAgenda.scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2026-12-09']],
  );
});

test('R16-02: prior-year Annual/Triennial meetings and explicit IEP snapshots do not suppress current Needs scheduling', () => {
  // Exact trigger: held 12/10/2025, annualDue typed/imported as 12/9/2026 without annualStatutoryDue.
  const d = baseData();
  d.students = [makeStudent({ annualDue: '2026-12-09' })];
  d.iepMeetings = [makeMeeting({ id: 'm-2025', meetingType: 'Annual', date: '2025-12-10', done: true })];
  const agenda = iepAgenda.buildIepAgenda(d, '2026-12-05');
  assert.equal(agenda.scheduling.length, 1);
  assert.equal(agenda.scheduling[0].person, 'stu-1');
  assert.equal(agenda.scheduling[0].meetingType, 'Annual');
  assert.equal(agenda.scheduling[0].due, '2026-12-09');

  // Paired annualDue/annualStatutoryDue on the statutory 365th day still needs scheduling.
  const dPaired = baseData();
  dPaired.students = [makeStudent({ annualDue: '2026-12-09', annualStatutoryDue: '2026-12-10' })];
  dPaired.iepMeetings = [makeMeeting({ id: 'm-2025', meetingType: 'Annual', date: '2025-12-10', done: true })];
  assert.deepEqual(
    iepAgenda.buildIepAgenda(dPaired, '2026-12-10').scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2026-12-10']],
  );

  // Leap-year cycle: held 12/10/2027, next annualDue 12/8/2028 (364 days across Feb 29, 2028), no annualStatutoryDue.
  const dLeap = baseData();
  dLeap.students = [makeStudent({ annualDue: '2028-12-08' })];
  dLeap.iepMeetings = [makeMeeting({ id: 'm-2027', meetingType: 'Annual', date: '2027-12-10', done: true })];
  assert.deepEqual(
    iepAgenda.buildIepAgenda(dLeap, '2028-12-01').scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2028-12-08']],
  );

  // Explicit IEP snapshot evidence: prior annual held 12/20/2025 started an IEP ending 12/1/2026.
  const dSnap = baseData();
  dSnap.students = [makeStudent({
    annualDue: '2026-12-01',
    ieps: [{ start: '2025-12-20', end: '2026-12-01', serviceMinutes: 30, sessionsPerPeriod: 1, perPeriod: 'Weekly', primaryEligibility: '', secondaryEligibility: '', speechOnly: true, iepSetting: '', goalAreas: [], goals: [] }],
  })];
  dSnap.iepMeetings = [makeMeeting({ id: 'm-late-prev', meetingType: 'Annual', date: '2025-12-20', done: true })];
  assert.deepEqual(
    iepAgenda.buildIepAgenda(dSnap, '2026-11-20').scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2026-12-01']],
  );

  // Prior-year meeting + undated draft for this year: attaches draft without duplicating.
  d.iepMeetings.push(makeMeeting({ id: 'm-draft', meetingType: 'Annual', date: '', done: false }));
  const withDraft = iepAgenda.buildIepAgenda(d, '2026-12-05');
  assert.equal(withDraft.scheduling.length, 1);
  assert.equal(withDraft.scheduling[0].draft?.id, 'm-draft');
  assert.equal(withDraft.scheduling[0].due, '2026-12-09');

  // Prior-year Triennial meeting (1 year or 3 years prior) does not suppress current Triennial scheduling.
  for (const prevDate of ['2023-12-10', '2025-12-10']) {
    const dTri = baseData();
    dTri.students = [makeStudent({ triennialDue: '2026-12-09' })];
    dTri.iepMeetings = [makeMeeting({ id: 'm-tri-prev', meetingType: 'Triennial', date: prevDate, done: true })];
    assert.deepEqual(
      iepAgenda.buildIepAgenda(dTri, '2026-12-05').scheduling.map((n) => [n.meetingType, n.due]),
      [['Triennial', '2026-12-09']],
    );
  }
});

test('R16-02: early completed and early scheduled current-cycle meetings still satisfy Needs scheduling', () => {
  const d = baseData();
  d.students = [makeStudent({ annualDue: '2026-12-09' })];

  // Current-cycle completed meeting (held recently or > 180 days early, before student dates are bumped) satisfies scheduling.
  for (const heldDate of ['2026-11-20', '2026-05-15']) {
    d.iepMeetings = [makeMeeting({ id: 'm-held', meetingType: 'Annual', date: heldDate, done: true })];
    assert.equal(iepAgenda.buildIepAgenda(d, '2026-12-05').scheduling.length, 0, heldDate);
  }

  // Current-cycle open meeting (scheduled on time or late) does not also appear in Needs scheduling.
  d.iepMeetings = [makeMeeting({ id: 'm-open', meetingType: 'Annual', date: '2026-12-15', done: false })];
  const openLate = iepAgenda.buildIepAgenda(d, '2026-12-05');
  assert.equal(openLate.scheduling.length, 0);
  assert.equal(openLate.attention.length, 1);
  assert.equal(openLate.attention[0].late, true);

  // Stale forgotten open meeting from last year does NOT suppress this year's scheduling.
  d.iepMeetings = [makeMeeting({ id: 'm-stale-open', meetingType: 'Annual', date: '2025-12-10', done: false })];
  assert.deepEqual(
    iepAgenda.buildIepAgenda(d, '2026-12-05').scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2026-12-09']],
  );
});

test('R16-03: fall triennials appear in Needs a re-eval, Dashboard, and Calendar before their REED target passes', () => {
  const d = baseData();
  d.settings.tracker.nextFirstDay = '2027-08-16';
  d.students = [makeStudent({ triennialDue: '2027-09-30', triennialStatutoryDue: '2027-10-01' })];

  // Well before the REED target window (4/1/2027): not yet listed.
  assert.equal(caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2027-04-01').needs.length, 0);

  // Within the REED planning window (5/1/2027, before REED target 5/13/2027 and > 120 days before 10/1/2027):
  // listed in Needs a re-eval, Dashboard, and Calendar.
  const agenda = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2027-05-01');
  assert.equal(agenda.needs.length, 1);
  assert.equal(agenda.needs[0].due, '2027-09-30');
  assert.equal(agenda.needs[0].reedBy, '2027-05-13');

  const dash = dashboard.computeDashboard(d, day(2027, 5, 1));
  assert.ok([...dash.attention, ...dash.comingUp].some((x) => x.text.includes('Recommended REED target') && x.date === '2027-05-13'));

  const cal = calendarEvents.collectCalendarEvents(d, day(2027, 5, 1), { cutoff: '' });
  assert.ok(cal.some((e) => e.uid === 'reed-stu-1' && e.date === '2027-05-13'));
});

test('R16-04: done consent-less re-evals (e.g. no-testing REED) do not suppress future triennials', () => {
  const d = baseData();
  d.students = [makeStudent({ triennialDue: '2027-02-01' })];

  // Prior-cycle no-testing REED from 2024: must NOT suppress 2027 triennial.
  d.caseloadEvals = [makeReeval({ reedOutcome: 'noTesting', reedDate: '2024-02-02', consentDate: '' })];
  assert.equal(caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-01').needs.length, 1);

  // Current-cycle no-testing REED from 2026: DOES cover 2027 triennial.
  d.caseloadEvals = [makeReeval({ reedOutcome: 'noTesting', reedDate: '2026-11-15', consentDate: '' })];
  assert.equal(caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-01').needs.length, 0);

  // Prior-cycle done re-eval with only reportDate (no consentDate/reedDate): must NOT suppress 2027 triennial.
  const allDone = Object.fromEntries(Object.keys(defaults.newCaseloadEval().checklist).map((k) => [k, true]));
  d.caseloadEvals = [makeReeval({ consentDate: '', reedDate: '', reportDate: '2024-03-15', checklist: allDone })];
  assert.equal(caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-01').needs.length, 1);

  // Done re-eval with no dates at all keeps the permissive fallback.
  d.caseloadEvals = [makeReeval({ consentDate: '', reedDate: '', reportDate: '', checklist: allDone })];
  assert.equal(caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-01').needs.length, 0);
});

test('R16-05: locked re-eval report stops showing as overdue Eval report due and switches to Revision ARD', () => {
  const d = baseData();
  d.students = [makeStudent({ triennialDue: '2027-02-01' })];
  // Consent 10/1/2026 (federal report due 11/30/2026), report locked 11/20/2026 (revision ARD due 12/20/2026), draftIep unticked.
  d.caseloadEvals = [makeReeval({
    consentDate: '2026-10-01',
    reportDate: '2026-11-20',
    checklist: { consent: true, report: true, draftIep: false },
  })];

  const dash = dashboard.computeDashboard(d, day(2026, 12, 5));
  assert.ok(![...dash.attention, ...dash.comingUp].some((x) => x.text.includes('Eval report due')));
  assert.ok(![...dash.attention, ...dash.comingUp].some((x) => x.text.includes('Ask for peer review')));
  assert.equal(dash.evalsDue.length, 1);
  assert.equal(dash.evalsDue[0].date, '2026-12-20');
  assert.match(dash.evalsDue[0].note, /^Revision ARD/);
  assert.notEqual(dash.evalsDue[0].tone, 'past');

  const agenda = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-05');
  assert.equal(agenda.overdue.length, 0);
  assert.equal(agenda.soon.length, 1);
  assert.equal(agenda.soon[0].due, '2026-12-20');

  const cal = calendarEvents.collectCalendarEvents(d, day(2026, 12, 5), { cutoff: '' });
  assert.ok(!cal.some((e) => e.uid === 'celiep-re-1'));
  assert.ok(cal.some((e) => e.uid === 'reviard-stu-1' && e.date === '2026-12-20'));

  // Once the revision ARD is held (done), even with draftIep unticked, it leaves overdue/soon and evalsDue.
  d.iepMeetings = [makeMeeting({ meetingType: 'Revision', date: '2026-12-10', done: true })];
  const afterArdAgenda = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-22');
  assert.equal(afterArdAgenda.overdue.length, 0);
  assert.equal(afterArdAgenda.soon.length, 0);
  assert.equal(afterArdAgenda.active.length, 1);
  assert.equal(afterArdAgenda.active[0].due, '');
  assert.equal(dashboard.computeDashboard(d, day(2026, 12, 22)).evalsDue.length, 0);
});

test('R16-06: promoting an initial eval to caseload keeps unmet Initial ARD due on Dashboard and Calendar until held', () => {
  const d = baseData();
  d.students = [makeStudent({ annualDue: '', triennialDue: '' })];
  d.initialEvals = [makeInitial({
    consentDate: '2026-10-01',
    reportDate: '2026-11-20',
    qualifies: 'Yes - my caseload',
    addedStudentId: 'stu-1',
    checklist: { consent: true, report: true },
  })]; // 20-day target 2026-12-10, 30-day legal 2026-12-20

  const dash = dashboard.computeDashboard(d, day(2026, 12, 10));
  assert.ok(dash.attention.some((x) => x.text.includes('Initial ARD due') && x.date === '2026-12-10'));
  assert.ok(dash.evalsDue.some((x) => x.key === 'ie-1' && x.date === '2026-12-10'));

  const cal = calendarEvents.collectCalendarEvents(d, day(2026, 12, 10), { cutoff: '' });
  assert.ok(cal.some((e) => e.uid === 'iniard-ie-1' && e.date === '2026-12-10'));

  // Once the Initial ARD meeting is held (done), Dashboard and Calendar clear the deadline.
  d.iepMeetings = [makeMeeting({ person: 'stu-1', meetingType: 'Initial', date: '2026-12-08', done: true })];
  const afterHold = dashboard.computeDashboard(d, day(2026, 12, 10));
  assert.ok(![...afterHold.attention, ...afterHold.comingUp].some((x) => x.text.includes('Initial ARD due')));
  assert.equal(afterHold.evalsDue.length, 0);
  assert.ok(!calendarEvents.collectCalendarEvents(d, day(2026, 12, 10), { cutoff: '' }).some((e) => e.uid === 'iniard-ie-1'));

  // Dismissed added student also suppresses Initial ARD due.
  d.iepMeetings = [];
  d.students[0].dismissed = true;
  assert.equal(dashboard.computeDashboard(d, day(2026, 12, 10)).attention.length, 0);
  assert.ok(!calendarEvents.collectCalendarEvents(d, day(2026, 12, 10), { cutoff: '' }).some((e) => e.uid === 'iniard-ie-1'));
});

test('R16-07: dismissed students open re-evals do not raise Dashboard or Re-evals agenda alerts', () => {
  const d = baseData();
  d.students = [makeStudent({ dismissed: true })];
  d.caseloadEvals = [makeReeval({ consentDate: '2026-09-01', checklist: { consent: true } })];

  const dash = dashboard.computeDashboard(d, day(2026, 12, 5));
  assert.ok(![...dash.attention, ...dash.comingUp].some((x) => /Eval report due|Ask for peer review|Maya/.test(x.text)));
  assert.equal(dash.evalsDue.length, 0);

  const agenda = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-05');
  assert.equal(agenda.open, 0);
  assert.equal(agenda.overdue.length, 0);
  assert.equal(agenda.soon.length, 0);
  assert.equal(agenda.consent.length, 0);
  assert.equal(agenda.active.length, 0);

  // Completed re-evals for a dismissed student remain in Done history.
  const allDone = Object.fromEntries(Object.keys(defaults.newCaseloadEval().checklist).map((k) => [k, true]));
  d.caseloadEvals.push(makeReeval({ id: 're-done', consentDate: '2026-09-01', checklist: allDone }));
  const withDone = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-05');
  assert.equal(withDone.open, 0);
  assert.equal(withDone.done.length, 1);
});

test('R16-08: month-end DOBs never produce negative days in dateDiff / ageString', () => {
  assert.equal(dates.ageString('2020-01-31', '2027-03-01'), '7y, 1m, 1d');
  assert.equal(dates.ageString('2020-01-30', '2027-03-01'), '7y, 1m, 1d');
  assert.equal(dates.ageString('2020-05-31', '2027-03-01'), '6y, 9m, 1d');
  assert.equal(dates.ageString('2020-01-31', '2024-03-01'), '4y, 1m, 1d');
  assert.equal(dates.ageString('2020-01-31', '2027-02-28'), '7y, 0m, 28d');
  assert.equal(dates.ageString('2020-01-15', '2027-03-01'), '7y, 1m, 14d');
  assert.equal(dates.ageString('2027-03-02', '2027-03-01'), '');
});

test('R16-09: goalCriterion prefers target percentage over baseline when goal text names two percentages', () => {
  assert.equal(goalProgress.goalCriterion('will increase /r/ accuracy from 40% to 80% across 3 sessions'), 80);
  assert.equal(goalProgress.goalCriterion('increase accuracy from 40% to at least 85%'), 85);
  assert.equal(goalProgress.goalCriterion('from a baseline of 30%, student will answer wh-questions with 80% accuracy'), 80);
  assert.equal(goalProgress.goalCriterion('With 20% verbal cues, student will increase from 40% to 80% accuracy'), 80);
  assert.equal(goalProgress.goalCriterion('will reduce disfluencies from 15% to 5% of syllables'), 5);
  assert.equal(goalProgress.goalCriterion('baseline 40%; target 80% across 3 sessions'), 80);
  assert.equal(goalProgress.goalCriterion('produce /s/ with 75% accuracy'), 75);
  assert.equal(goalProgress.goalCriterion('no percentage named'), null);

  const g = { ...defaults.newGoal(), id: 'g-1', studentId: 'stu-1', fullGoal: 'will increase /r/ accuracy from 40% to 80% across 3 sessions' };
  const logs = ['2026-11-01', '2026-11-08', '2026-11-15'].map((date, i) => ({
    ...defaults.newSessionLog(),
    id: `l-${i}`,
    studentId: 'stu-1',
    date,
    goals: [{ goalId: 'g-1', score: '45%', level: '', rating: '', support: '', notes: '' }],
  }));
  const prog = goalProgress.goalProgress(g, logs, '2026-11-20');
  assert.equal(prog.target, 80);
  assert.equal(prog.recent, 45);
  assert.notEqual(prog.trend, 'atTarget');
});

test('R16-10 & shortened-cycle IEP history: old decided initial evals without reportDate age out; shortened cycles respect IEP snapshots', () => {
  // 1. Old decided initial eval (No) with no reportDate ages out past EVAL_ARD_WINDOW_DAYS.
  const d = baseData();
  d.initialEvals = [makeInitial({ consentDate: '2026-01-10', qualifies: 'No', reportDate: '' })];
  assert.equal(iepAgenda.buildIepAgenda(d, '2026-12-10').scheduling.length, 0);

  // Within the window (shortly after projected ARD due), it still appears.
  assert.equal(iepAgenda.buildIepAgenda(d, '2026-04-20').scheduling.length, 1);

  // An undecided open initial eval without reportDate does NOT age out.
  d.initialEvals = [makeInitial({ consentDate: '2026-01-10', qualifies: '', reportDate: '' })];
  assert.equal(iepAgenda.buildIepAgenda(d, '2026-12-10').scheduling.length, 1);

  // 2. Shortened annual cycle where annualDue was moved earlier than the prior IEP snapshot's original end.
  const dShort = baseData();
  const snapBase = { serviceMinutes: 30, sessionsPerPeriod: 1, perPeriod: 'Weekly', primaryEligibility: '', secondaryEligibility: '', speechOnly: true, iepSetting: '', goalAreas: [], goals: [] };
  dShort.students = [makeStudent({
    annualDue: '2026-12-01',
    ieps: [
      { ...snapBase, start: '2024-12-15', end: '2025-12-20' },
      { ...snapBase, start: '2025-12-20', end: '2026-12-19' },
    ],
  })];
  dShort.iepMeetings = [makeMeeting({ id: 'm-prev', meetingType: 'Annual', date: '2025-12-20', done: true })];
  assert.deepEqual(
    iepAgenda.buildIepAgenda(dShort, '2026-11-20').scheduling.map((n) => [n.meetingType, n.due]),
    [['Annual', '2026-12-01']],
  );

  // 3. Early completed current-cycle Annual with a newly recorded next-year snapshot still satisfies scheduling.
  const dEarly = baseData();
  dEarly.students = [makeStudent({
    annualDue: '2026-12-09',
    ieps: [
      { ...snapBase, start: '2026-11-20', end: '2027-11-19' },
      { ...snapBase, start: '2025-12-20', end: '2026-11-20' },
    ],
  })];
  dEarly.iepMeetings = [makeMeeting({ id: 'm-early', meetingType: 'Annual', date: '2026-11-20', done: true })];
  assert.equal(iepAgenda.buildIepAgenda(dEarly, '2026-12-01').scheduling.length, 0);
});

test('R16-11: Dashboard addedThisYear bounds dated rows to the current school year', () => {
  const d = baseData();
  d.students = [
    makeStudent({ id: 's-prev-yr', howAdded: 'My Initial Eval', dateAdded: '2026-10-15' }),
    makeStudent({ id: 's-this-yr', howAdded: 'Transfer - Out of District', dateAdded: '2027-08-20' }),
    makeStudent({ id: 's-undated', howAdded: 'Transfer - In District', dateAdded: '' }),
    makeStudent({ id: 's-returning', howAdded: 'Returning', dateAdded: '2027-08-20' }),
    makeStudent({ id: 's-blank-how', howAdded: '', dateAdded: '2027-08-20' }),
  ];
  const dash = dashboard.computeDashboard(d, day(2027, 9, 10));
  assert.equal(dash.addedThisYear, 2);
});

test('R16-12: billing progressNote uses the right indefinite article (a vs an)', () => {
  const d = baseData();
  const note = (over) => billing.progressNote(d, { ...defaults.newSessionLog(), attendance: 'Present', ...over }, 'Ann Lee');
  assert.equal(note({ minutes: null, setting: 'Individual' }), 'Ann participated in an individual speech-language therapy session.');
  assert.equal(note({ minutes: null, setting: 'Individual', attendance: 'Makeup' }), 'Ann participated in a makeup individual speech-language therapy session.');
  assert.equal(note({ minutes: null, setting: 'Group' }), 'Ann participated in a small-group speech-language therapy session.');
  assert.equal(note({ minutes: null, setting: 'Evaluation' }), 'Ann participated in a speech-language evaluation session.');
  for (const minutes of [8, 11, 18, 80, 85]) {
    assert.match(note({ minutes, setting: 'Individual' }), new RegExp(`^Ann participated in an ${minutes}-minute individual `));
  }
  for (const minutes of [1, 10, 15, 30, 45, 110, 180]) {
    assert.match(note({ minutes, setting: 'Individual' }), new RegExp(`^Ann participated in a ${minutes}-minute individual `));
  }
});

test('R16-13 & CaseloadEvals R16-03 copy: Done re-evals sort newest first with undated last, and needs copy reflects REED lead window', () => {
  const d = baseData();
  d.students = [
    makeStudent({ id: 's-1', firstName: 'Ada', lastName: 'Ng', triennialDue: '2027-09-30', triennialStatutoryDue: '2027-10-01' }),
    makeStudent({ id: 's-2', firstName: 'Ben', lastName: 'Kim' }),
    makeStudent({ id: 's-3', firstName: 'Cal', lastName: 'Ray' }),
  ];
  const allDone = Object.fromEntries(Object.keys(defaults.newCaseloadEval().checklist).map((k) => [k, true]));
  d.caseloadEvals = [
    makeReeval({ id: 're-old-reed', studentId: 's-1', reedOutcome: 'noTesting', reedDate: '2025-05-10', consentDate: '' }),
    makeReeval({ id: 're-recent-report', studentId: 's-2', consentDate: '2026-10-15', reportDate: '2026-12-01', checklist: allDone }),
    makeReeval({ id: 're-undated', studentId: 's-3', consentDate: '', reedDate: '', reportDate: '', checklist: allDone }),
  ];
  const agenda = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, '2026-12-10');
  assert.deepEqual(
    agenda.done.map((x) => x.ev.id),
    ['re-recent-report', 're-old-reed', 're-undated'],
  );

  // CaseloadEvals page copy accounts for both RE_EVAL_LEAD_DAYS (120) and RE_EVAL_REED_LEAD_DAYS (30):
  // 1. Empty state when no student is in the lead window.
  const renderPage = (pageData) => {
    globalThis.__TEST_CE_STORE__ = { data: pageData, setData: () => true, add: () => {}, patch: () => {}, remove: () => {} };
    return renderToStaticMarkup(
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'caseloadEvals', params: {}, go: () => {} } },
        React.createElement(
          dialogMod.DialogProvider,
          null,
          React.createElement(caseloadEvalsPageMod.default),
        ),
      ),
    );
  };
  const emptyHtml = renderPage(baseData());
  assert.match(emptyHtml, /within 120 days, or whose recommended REED target is within 30 days/);

  // 2. Needs section note when a student is within the lead window.
  const needsData = baseData();
  needsData.students = [makeStudent({ triennialDue: dates.addDaysISO(dates.todayISO(), 60) })];
  const needsHtml = renderPage(needsData);
  assert.match(needsHtml, /Triennial due within 120 days, or recommended REED target within 30 days/);
});
