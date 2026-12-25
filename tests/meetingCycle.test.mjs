// Focused tests for explicit post-meeting IEP cycle updates, planner targets vs statutory limits,
// REED-only vs incomplete re-evaluations, legacy/backdated/future guards, both UI entry points, and Undo.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';
import { schoolYear } from './fixtures.mjs';

let loader, defaults, rules, evals, meetingCycle, iepAgenda, caseloadAgenda, reports, dashboard, undoMod;
let dialogMod, navMod, formMod, cycleUiMod, paperworkMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  [
    defaults,
    rules,
    evals,
    meetingCycle,
    iepAgenda,
    caseloadAgenda,
    reports,
    dashboard,
    undoMod,
    dialogMod,
    navMod,
    formMod,
    cycleUiMod,
    paperworkMod,
  ] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('texasRules'),
    loader.loadLib('evals'),
    loader.loadLib('meetingCycle'),
    loader.loadLib('iepAgenda'),
    loader.loadLib('caseloadEvalAgenda'),
    loader.loadLib('reports'),
    loader.loadLib('dashboard'),
    loader.loadLib('undo'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/IepMeetingForm.tsx'),
    loader.load('/src/components/MeetingCycleUpdate.tsx'),
    loader.load('/src/components/Paperwork.tsx'),
  ]);
});

after(() => loader.close());

function baseData() {
  const d = defaults.emptyData();
  d.settings.tracker = schoolYear();
  return d;
}

function makeStudent(over = {}) {
  return {
    ...defaults.newStudent(),
    id: 'stu-1',
    firstName: 'Maya',
    lastName: 'Lopez',
    annualDue: '2026-12-10',
    triennialDue: '2026-12-10',
    ...over,
  };
}

test('planner target helpers (+364 days, 3 years - 1 day, leap days) stay separate from statutory limits (+365, 3 years)', () => {
  // User example: Dec 10, 2026 -> annual planner target Dec 9, 2027; statutory limit Dec 10, 2027.
  assert.equal(rules.annualPlanningTarget('2026-12-10'), '2027-12-09');
  assert.equal(rules.nextAnnualDue('2026-12-10'), '2027-12-10');

  // Across a leap year (2028 has Feb 29): +364 is Dec 8, +365 is Dec 9.
  assert.equal(rules.annualPlanningTarget('2027-12-10'), '2028-12-08');
  assert.equal(rules.nextAnnualDue('2027-12-10'), '2028-12-09');

  // User example: Dec 10, 2026 qualifying evaluation anchor -> triennial target Dec 9, 2029; statutory Dec 10, 2029.
  assert.equal(rules.triennialPlanningTarget('2026-12-10'), '2029-12-09');
  assert.equal(rules.threeYearsAfter('2026-12-10'), '2029-12-10');

  // Leap-day behavior: Feb 29 -> statutory Feb 28 -> target Feb 27; Mar 1 before leap year -> statutory Mar 1 -> target Feb 29.
  assert.equal(rules.threeYearsAfter('2024-02-29'), '2027-02-28');
  assert.equal(rules.triennialPlanningTarget('2024-02-29'), '2027-02-27');
  assert.equal(rules.threeYearsAfter('2025-03-01'), '2028-03-01');
  assert.equal(rules.triennialPlanningTarget('2025-03-01'), '2028-02-29');
});

test('annual update anchors to held meeting date (not click date) and preserves statutory semantics in reports, agenda, and dashboard', () => {
  const data = baseData();
  const student = makeStudent();
  const meeting = {
    ...defaults.newIepMeeting(),
    id: 'm-1',
    person: student.id,
    meetingType: 'Annual',
    date: '2026-12-10',
    done: true,
  };
  data.students = [student];
  data.iepMeetings = [meeting];

  // Clicked 10 days later (2026-12-20), still anchored to held date 2026-12-10 -> 2027-12-09 target, 2027-12-10 statutory.
  const sel = meetingCycle.defaultPostMeetingSelection('Annual');
  const applied = meetingCycle.applyPostMeetingUpdate(data, meeting, sel, { today: '2026-12-20' });
  assert.equal(applied.applied, true);
  const updated = applied.next.students[0];
  assert.equal(updated.annualDue, '2027-12-09');
  assert.equal(updated.annualStatutoryDue, '2027-12-10');
  assert.equal(updated.triennialDue, '2026-12-10');

  // Before target (2027-12-01): effective due is the planner target (2027-12-09).
  assert.equal(evals.effectiveAnnualDue(updated, '2027-12-01'), '2027-12-09');
  // On statutory 365th day (2027-12-10): effective due falls back to statutory limit (2027-12-10), NOT overdue!
  assert.equal(evals.effectiveAnnualDue(updated, '2027-12-10'), '2027-12-10');

  // Reports: on 2027-12-10, target 12/9/2027 is NOT marked "(overdue)"; on 2027-12-11 it IS "(overdue)".
  const reportOpts = {
    who: [],
    from: '',
    to: '',
    initials: false,
    details: false,
    summary: false,
    chart: false,
    scores: false,
    groupNotes: false,
    contactType: '',
    rows: 10,
  };
  const reportOnLimit = reports.buildReport(applied.next, 'dates', reportOpts, new Date(2027, 11, 10));
  assert.equal(reportOnLimit.sheets[0].blocks[0].table.rows[0][2], 'Legal 12/10/2027 · Target 12/9/2027 · Target passed');
  const reportAfterLimit = reports.buildReport(applied.next, 'dates', reportOpts, new Date(2027, 11, 11));
  assert.equal(reportAfterLimit.sheets[0].blocks[0].table.rows[0][2], 'Legal 12/10/2027 · Target 12/9/2027 · Target passed (overdue)');

  // IEP Agenda: scheduling the next Annual ON 2027-12-10 (365th day) is NOT flagged late; 2027-12-11 IS late.
  const onTimeMeeting = {
    ...defaults.newIepMeeting(),
    id: 'm-next',
    person: student.id,
    meetingType: 'Annual',
    date: '2027-12-10',
    done: false,
  };
  const agendaOnTime = iepAgenda.buildIepAgenda(
    { ...applied.next, iepMeetings: [meeting, onTimeMeeting] },
    '2027-11-20',
  );
  assert.equal(agendaOnTime.attention.length, 0);
  const agendaLate = iepAgenda.buildIepAgenda(
    { ...applied.next, iepMeetings: [meeting, { ...onTimeMeeting, date: '2027-12-11' }] },
    '2027-11-20',
  );
  assert.equal(agendaLate.attention.length, 1);
  assert.equal(agendaLate.attention[0].late, true);

  // Dashboard: on 2027-12-10, Annual IEP due is "Today" (today), not "Overdue" (past).
  const dashOnLimit = dashboard.computeDashboard(applied.next, new Date(2027, 11, 10));
  const annualItem = dashOnLimit.attention.find((x) => x.text.includes('Annual IEP due'));
  assert.ok(annualItem);
  assert.equal(annualItem.tone, 'today');
  assert.equal(annualItem.dateLabel, 'Today');
});

test('triennial requires affirmative anchor: REED-only with attestation vs incomplete re-eval vs completed report', () => {
  const data = baseData();
  const student = makeStudent();
  const meeting = {
    ...defaults.newIepMeeting(),
    id: 'm-tri',
    person: student.id,
    meetingType: 'Triennial',
    date: '2026-12-10',
    done: true,
  };
  // Eval 1: REED-only (no consent/testing/observation) completed 2026-12-10.
  const reedOnlyEval = {
    ...defaults.newCaseloadEval(),
    id: 'ev-reed',
    studentId: student.id,
    reedDate: '2026-12-10',
  };
  // Eval 2: Incomplete re-eval (REED led to consent & testing, written report NOT finished).
  const incompleteEval = {
    ...defaults.newCaseloadEval(),
    id: 'ev-inc',
    studentId: student.id,
    reedDate: '2026-11-01',
    consentDate: '2026-11-05',
    checklist: { ...defaults.newCaseloadEval().checklist, consent: true, testing: true, report: false },
  };
  // Eval 3: Completed written report dated 2026-12-08.
  const completedReportEval = {
    ...defaults.newCaseloadEval(),
    id: 'ev-rep',
    studentId: student.id,
    consentDate: '2026-10-01',
    reportDate: '2026-12-08',
    checklist: { ...defaults.newCaseloadEval().checklist, consent: true, report: true },
  };
  data.students = [student];
  data.iepMeetings = [meeting];
  data.caseloadEvals = [reedOnlyEval, incompleteEval, completedReportEval];

  // Default selection on Triennial opts into NEITHER annual nor triennial (no unsafe inference).
  const defSel = meetingCycle.defaultPostMeetingSelection('Triennial');
  assert.equal(defSel.includeAnnual, false);
  assert.equal(defSel.includeTriennial, false);
  const defPlan = meetingCycle.planPostMeetingUpdate(data, meeting, defSel, '2026-12-10');
  assert.equal(defPlan.canApply, false);
  assert.equal(defPlan.triennial.incompleteReevals.length, 1);
  assert.equal(defPlan.triennial.incompleteReevals[0].evalId, 'ev-inc');
  assert.deepEqual(
    defPlan.triennial.candidates.map((c) => c.evalId).sort(),
    ['ev-reed', 'ev-rep'],
  );

  // Incomplete re-eval cannot be used as a REED-only anchor even if forced in selection.
  const forcedIncomplete = meetingCycle.planPostMeetingUpdate(
    data,
    meeting,
    {
      includeAnnual: false,
      includeTriennial: true,
      triennialAnchorKind: 'reed',
      triennialAnchorDate: '2026-11-01',
      triennialEvalId: 'ev-inc',
      reedOnlyConfirmed: true,
    },
    '2026-12-10',
  );
  assert.equal(forcedIncomplete.triennial.status, 'invalid_anchor');
  assert.equal(forcedIncomplete.canApply, false);

  // REED-only anchor requires explicit TEA attestation (no additional data needed, no assessment requested).
  const reedNoAttest = meetingCycle.planPostMeetingUpdate(
    data,
    meeting,
    {
      includeAnnual: false,
      includeTriennial: true,
      triennialAnchorKind: 'reed',
      triennialAnchorDate: '2026-12-10',
      triennialEvalId: 'ev-reed',
      reedOnlyConfirmed: false,
    },
    '2026-12-10',
  );
  assert.equal(reedNoAttest.triennial.status, 'needs_reed_confirm');
  assert.equal(reedNoAttest.canApply, false);

  // With REED-only attestation confirmed: 2026-12-10 -> 2029-12-09 target, 2029-12-10 statutory; annual untouched.
  const reedConfirmed = meetingCycle.applyPostMeetingUpdate(
    data,
    meeting,
    {
      includeAnnual: false,
      includeTriennial: true,
      triennialAnchorKind: 'reed',
      triennialAnchorDate: '2026-12-10',
      triennialEvalId: 'ev-reed',
      reedOnlyConfirmed: true,
    },
    { today: '2026-12-10' },
  );
  assert.equal(reedConfirmed.applied, true);
  assert.equal(reedConfirmed.next.students[0].triennialDue, '2029-12-09');
  assert.equal(reedConfirmed.next.students[0].triennialStatutoryDue, '2029-12-10');
  assert.equal(reedConfirmed.next.students[0].annualDue, '2026-12-10');

  // Mixed meeting (Triennial + explicit annual review confirmed + completed written report 2026-12-08): updates both!
  const mixed = meetingCycle.applyPostMeetingUpdate(
    data,
    meeting,
    {
      includeAnnual: true,
      includeTriennial: true,
      triennialAnchorKind: 'report',
      triennialAnchorDate: '2026-12-08',
      triennialEvalId: 'ev-rep',
    },
    { today: '2026-12-10' },
  );
  assert.equal(mixed.applied, true);
  assert.equal(mixed.next.students[0].annualDue, '2027-12-09');
  assert.equal(mixed.next.students[0].annualStatutoryDue, '2027-12-10');
  assert.equal(mixed.next.students[0].triennialDue, '2029-12-07');
  assert.equal(mixed.next.students[0].triennialStatutoryDue, '2029-12-08');

  const annualWithReevaluation = meetingCycle.applyPostMeetingUpdate(
    data,
    { ...meeting, meetingType: 'Annual' },
    {
      includeAnnual: true,
      includeTriennial: true,
      triennialAnchorKind: 'report',
      triennialAnchorDate: '2026-12-08',
      triennialEvalId: 'ev-rep',
    },
    { today: '2026-12-10' },
  );
  assert.deepEqual(annualWithReevaluation.patch, mixed.patch);

  // Caseload eval agenda respects statutory triennial limit on 2029-12-08 (not overdue on statutory anniversary).
  const triAgenda = caseloadAgenda.buildCaseloadEvalAgenda(
    { ...mixed.next, caseloadEvals: [] },
    '2029-12-08',
  );
  assert.equal(triAgenda.needs[0].due, '2029-12-08');
});

test('amendments/revisions and transfers alone cannot reset annual/triennial; legacy, backdated, future, and unknown students are guarded', () => {
  const data = baseData();
  const transferStudent = makeStudent({
    howAdded: 'Transfer - Out of District',
    transferVerified: '2026-12-01',
    transferIepDone: '',
  });
  data.students = [transferStudent];

  // Revision / Amendment cannot reset annual or triennial, even if forced.
  const revision = {
    ...defaults.newIepMeeting(),
    id: 'm-rev',
    person: transferStudent.id,
    meetingType: 'Revision',
    date: '2026-12-10',
    done: true,
  };
  const revPlan = meetingCycle.planPostMeetingUpdate(
    data,
    revision,
    {
      includeAnnual: true,
      includeTriennial: true,
      triennialAnchorKind: 'report',
      triennialAnchorDate: '2026-12-10',
      includeTransferDone: false,
    },
    '2026-12-10',
  );
  assert.equal(revPlan.annual.allowed, false);
  assert.equal(revPlan.triennial.allowed, false);
  assert.equal(revPlan.canApply, false);

  // Separate explicit transfer opt-in closes only transferIepDone without touching annual/triennial.
  const transferOnly = meetingCycle.applyPostMeetingUpdate(
    data,
    revision,
    { includeAnnual: true, includeTriennial: false, includeTransferDone: true },
    { today: '2026-12-10' },
  );
  assert.equal(transferOnly.applied, true);
  assert.equal(transferOnly.next.students[0].transferIepDone, '2026-12-10');
  assert.equal(transferOnly.next.students[0].annualDue, '2026-12-10');
  assert.equal(transferOnly.next.students[0].triennialDue, '2026-12-10');

  // Future meeting date is blocked.
  const futureMeeting = {
    ...defaults.newIepMeeting(),
    person: transferStudent.id,
    meetingType: 'Annual',
    date: '2026-12-25',
    done: true,
  };
  const futurePlan = meetingCycle.planPostMeetingUpdate(
    data,
    futureMeeting,
    { includeAnnual: true, includeTriennial: false },
    '2026-12-10',
  );
  assert.equal(futurePlan.canApply, false);
  assert.ok(futurePlan.blockers.some((b) => /after the meeting takes place/i.test(b)));

  // Backdated / completed legacy meeting cannot silently overwrite a newer annual cycle.
  const newerStudent = makeStudent({ id: 'stu-new', annualDue: '2028-05-01', triennialDue: '2030-05-01' });
  data.students.push(newerStudent);
  const legacyMeeting = {
    ...defaults.newIepMeeting(),
    person: newerStudent.id,
    meetingType: 'Annual',
    date: '2026-12-10',
    done: true,
  };
  const legacyPlan = meetingCycle.planPostMeetingUpdate(
    data,
    legacyMeeting,
    { includeAnnual: true, includeTriennial: false },
    '2026-12-10',
  );
  assert.equal(legacyPlan.annual.status, 'blocked_newer');
  assert.equal(legacyPlan.canApply, false);
  assert.equal(
    meetingCycle.applyPostMeetingUpdate(data, legacyMeeting, { includeAnnual: true, includeTriennial: false }, { today: '2026-12-10' }).applied,
    false,
  );

  // Unpromoted InitialEval (not a known caseload student) is blocked.
  const initialEval = { ...defaults.newInitialEval(), id: 'ie-1', firstName: 'Sam', lastName: 'Ng' };
  data.initialEvals = [initialEval];
  const unpromoted = meetingCycle.planPostMeetingUpdate(
    data,
    { ...defaults.newIepMeeting(), person: initialEval.id, meetingType: 'Initial', date: '2026-12-10', done: true },
    { includeAnnual: true, includeTriennial: false },
    '2026-12-10',
  );
  assert.equal(unpromoted.canApply, false);
  assert.ok(unpromoted.blockers.some((b) => /caseload/i.test(b)));
});

test('both UI entry points (IepMeetingForm and PaperworkCard) render explicit preview, Review goals path, and support atomic Undo', () => {
  const data = baseData();
  const student = makeStudent();
  const goal = { ...defaults.newGoal(), id: 'g-1', studentId: student.id, goal: 'Goal 1', fullGoal: 'Produce /s/ in sentences' };
  const meeting = {
    ...defaults.newIepMeeting(),
    id: 'm-ui',
    person: student.id,
    meetingType: 'Annual',
    date: '2026-12-10',
    done: true,
  };
  data.students = [student];
  data.goals = [goal];
  data.iepMeetings = [meeting];

  const noop = () => {};
  const navValue = { page: 'iep', params: {}, go: noop };

  // 1. IEP Meetings entry point (IepMeetingForm) renders explicit preview + Review goals link, without auto-updating on Save.
  const formHtml = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: navValue },
        React.createElement(formMod.IepMeetingForm, {
          data,
          initial: meeting,
          editing: true,
          nameOf: () => 'Maya Lopez',
          onSave: noop,
          onApplyCycleUpdate: () => true,
          onCancel: noop,
        }),
      ),
    ),
  );
  assert.match(formHtml, /Next IEP cycle/);
  assert.match(formHtml, /Annual dates/);
  assert.match(formHtml, /12\/9\/2027/);
  assert.match(formHtml, /Legal deadline is 365 days after the annual review\./);
  assert.match(formHtml, /Legal 12\/10\/2027/);
  assert.doesNotMatch(formHtml, /19 TAC|Statutory|planner target/);
  assert.match(formHtml, /Review goals/);
  assert.match(formHtml, /Update Maya’s dates/);

  // 2. Snapshot Paperwork entry point (MeetingPaperworkDetail) renders the same explicit preview + Review goals path.
  const paperworkHtml = renderToStaticMarkup(
    React.createElement(paperworkMod.MeetingPaperworkDetail, {
      data,
      meeting,
      today: '2026-12-10',
      onPatch: noop,
      onApplyCycleUpdate: () => true,
      onReviewGoals: noop,
      onDelete: noop,
    }),
  );
  assert.match(paperworkHtml, /Next IEP cycle/);
  assert.match(paperworkHtml, /Annual dates/);
  assert.match(paperworkHtml, /12\/9\/2027/);
  assert.match(paperworkHtml, /Legal deadline is 365 days after the annual review\./);
  assert.match(paperworkHtml, /Review goals/);
  assert.match(paperworkHtml, /Update Maya’s dates/);

  // Shared MeetingCycleUpdate for Triennial shows explicit annual confirmation & affirmative triennial anchor controls.
  const triHtml = renderToStaticMarkup(
    React.createElement(cycleUiMod.MeetingCycleUpdate, {
      data,
      meeting: { ...meeting, meetingType: 'Triennial' },
      today: '2026-12-10',
      onApply: () => true,
      onReviewGoals: noop,
    }),
  );
  assert.match(triHtml, /We also reviewed the annual IEP/);
  assert.match(triHtml, /Update the triennial target/);
  assert.doesNotMatch(triHtml, /anchor/);
  assert.match(triHtml, /Review goals/);

  // 3. Atomic saveMeeting + student cycle update leaves clinical goals untouched and reverses completely via applyUndo.
  const editedMeeting = { ...meeting, notes: 'Team approved updated dates' };
  const result = meetingCycle.applyPostMeetingUpdate(
    data,
    editedMeeting,
    meetingCycle.defaultPostMeetingSelection('Annual'),
    { saveMeeting: true, editing: true, today: '2026-12-10' },
  );
  assert.equal(result.applied, true);
  assert.equal(result.next.students[0].annualDue, '2027-12-09');
  assert.equal(result.next.students[0].annualStatutoryDue, '2027-12-10');
  assert.equal(result.next.iepMeetings[0].notes, 'Team approved updated dates');
  assert.deepEqual(result.next.goals, data.goals);

  const undone = undoMod.applyUndo(result.next, data, result.next, ['students', 'iepMeetings']);
  assert.equal(undone.students[0].annualDue, '2026-12-10');
  assert.equal(undone.students[0].annualStatutoryDue, undefined);
  assert.equal(undone.iepMeetings[0].notes, '');
});

test('R17-03: getTriennialAnchorCandidates uses reedOutcome before heuristic (testing outcomes stay incomplete; noTesting qualifies)', () => {
  const data = baseData();
  const student = makeStudent();
  data.students = [student];
  data.caseloadEvals = [
    // Testing ordered at REED, no consent yet: must NOT be offered as qualifying REED-only.
    {
      ...defaults.newCaseloadEval(),
      id: 'ev-speech-ordered',
      studentId: student.id,
      reedDate: '2026-11-01',
      reedOutcome: 'speechTesting',
      consentDate: '',
    },
    {
      ...defaults.newCaseloadEval(),
      id: 'ev-speech-only-ordered',
      studentId: student.id,
      reedDate: '2026-11-02',
      reedOutcome: 'speechOnlyTesting',
      consentDate: '',
    },
    {
      ...defaults.newCaseloadEval(),
      id: 'ev-other-pending',
      studentId: student.id,
      reedDate: '2026-11-03',
      reedOutcome: 'otherTesting',
      reportDate: '',
    },
    // Other testing finished (team reportDate entered): offered as completed report candidate.
    {
      ...defaults.newCaseloadEval(),
      id: 'ev-other-done',
      studentId: student.id,
      reedDate: '2026-10-01',
      reedOutcome: 'otherTesting',
      reportDate: '2026-12-05',
    },
    // No testing needed, even if consentDate was entered: qualifies as REED-only candidate.
    {
      ...defaults.newCaseloadEval(),
      id: 'ev-no-testing',
      studentId: student.id,
      reedDate: '2026-12-01',
      reedOutcome: 'noTesting',
      consentDate: '2026-12-02',
    },
  ];

  const { candidates, incompleteReevals } = meetingCycle.getTriennialAnchorCandidates(
    data,
    student.id,
    '2026-12-10',
    '2026-12-10',
  );
  assert.deepEqual(
    candidates.map((c) => [c.evalId, c.kind, c.date]),
    [
      ['ev-other-done', 'report', '2026-12-05'],
      ['ev-no-testing', 'reed', '2026-12-01'],
    ],
  );
  assert.deepEqual(
    incompleteReevals.map((n) => n.evalId).sort(),
    ['ev-other-pending', 'ev-speech-only-ordered', 'ev-speech-ordered'],
  );
});
