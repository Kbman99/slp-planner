// Regression tests for strict parseISO handling of saved/legacy malformed and rollover dates.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, evals, meetingCycle, agenda, caseloadAgenda, snapshot, navMod, dialogMod, formMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, evals, meetingCycle, agenda, caseloadAgenda, snapshot, navMod, dialogMod, formMod] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('evals'),
    loader.loadLib('meetingCycle'),
    loader.loadLib('initialEvalAgenda'),
    loader.loadLib('caseloadEvalAgenda'),
    loader.loadLib('snapshot'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/components/InitialEvalForm.tsx'),
  ]);
});

after(() => loader.close());

function baseData() {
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
  };
  return d;
}

test('invalid old evaluation dates are ignored safely without falling back to the meeting date', () => {
  const data = baseData();
  data.students = [{ ...defaults.newStudent(), id: 'student', triennialDue: '2026-05-15' }];
  const reeval = {
    ...defaults.newCaseloadEval(),
    studentId: 'student',
    reasons: ['Triennial'],
    consentDate: '2026-02-30',
    reedDate: '2026-02-30',
  };
  data.caseloadEvals = [reeval];
  assert.equal(evals.reevalTriennial(data, reeval, '2026-03-01'), '2026-05-15');
  const meeting = { ...defaults.newIepMeeting(), done: true, person: 'student', meetingType: 'Triennial', date: '2026-03-01' };

  // Malformed reedDate is never offered as an anchor and never falls back to meeting.date.
  const withoutAnchor = meetingCycle.planPostMeetingUpdate(
    data,
    meeting,
    { includeAnnual: false, includeTriennial: true },
    '2026-03-01',
  );
  assert.equal(withoutAnchor.triennial.candidates.length, 0);
  assert.equal(withoutAnchor.triennial.status, 'needs_anchor');
  assert.equal(withoutAnchor.canApply, false);

  // Explicit completed report date still advances the triennial target cleanly while preserving the raw legacy record.
  const withExplicitReport = meetingCycle.planPostMeetingUpdate(
    data,
    meeting,
    {
      includeAnnual: false,
      includeTriennial: true,
      triennialAnchorKind: 'report',
      triennialAnchorDate: '2026-03-01',
    },
    '2026-03-01',
  );
  assert.equal(withExplicitReport.canApply, true);
  assert.equal(withExplicitReport.patch.triennialDue, '2029-02-28');
  assert.equal(withExplicitReport.patch.triennialStatutoryDue, '2029-03-01');
  assert.equal(reeval.reedDate, '2026-02-30');
});

test('initialEvalAgenda.dueWords handles malformed/rollover dates safely and preserves valid outputs', () => {
  assert.deepEqual(agenda.dueWords('2026-02-30', '2026-12-10', 'overdue'), { label: '', sub: '' });
  assert.deepEqual(agenda.dueWords('2026-04-31', '2026-12-10', 'soon'), { label: '', sub: '' });
  assert.deepEqual(agenda.dueWords('not-a-date', '2026-12-10', ''), { label: '', sub: '' });
  assert.deepEqual(agenda.dueWords('2026-12-19', '2026-02-30', 'soon'), { label: '', sub: '' });

  // Valid dates keep exact formatting
  assert.deepEqual(agenda.dueWords('2026-11-29', '2026-12-10', 'overdue'), {
    label: 'Overdue · Sun 11/29',
    sub: '11 days late',
  });
  assert.deepEqual(agenda.dueWords('2026-12-09', '2026-12-10', 'overdue'), {
    label: 'Overdue · Wed 12/9',
    sub: '1 day late',
  });
  assert.deepEqual(agenda.dueWords('2026-12-10', '2026-12-10', 'soon'), {
    label: 'Due Thu 12/10',
    sub: 'today',
  });
  assert.deepEqual(agenda.dueWords('2026-12-11', '2026-12-10', 'soon'), {
    label: 'Due Fri 12/11',
    sub: 'tomorrow',
  });
  assert.deepEqual(agenda.dueWords('2026-12-19', '2026-12-10', 'soon'), {
    label: 'Due Sat 12/19',
    sub: 'in 9 days',
  });
  assert.deepEqual(agenda.dueWords('2027-01-15', '2026-12-10', ''), {
    label: 'Due Fri 1/15',
    sub: '',
  });
});

test('caseloadEvalAgenda.dueWords uses injected today consistently, returns blank for malformed dates, and keeps valid wording', () => {
  // Malformed due or today dates return blank text/sub/tone (never "Due ")
  assert.deepEqual(caseloadAgenda.dueWords('', '2026-12-10'), { text: '', sub: '', tone: '' });
  assert.deepEqual(caseloadAgenda.dueWords('2026-02-30', '2026-12-10'), { text: '', sub: '', tone: '' });
  assert.deepEqual(caseloadAgenda.dueWords('2026-04-31', '2026-12-10'), { text: '', sub: '', tone: '' });
  assert.deepEqual(caseloadAgenda.dueWords('not-a-date', '2026-12-10'), { text: '', sub: '', tone: '' });
  assert.deepEqual(caseloadAgenda.dueWords('2026-12-19', '2026-02-30'), { text: '', sub: '', tone: '' });
  assert.deepEqual(caseloadAgenda.dueWords('2026-12-19', ''), { text: '', sub: '', tone: '' });

  // Valid wording preserved verbatim
  assert.deepEqual(caseloadAgenda.dueWords('2026-11-14', '2026-12-10'), {
    text: 'Overdue · 11/14',
    sub: '',
    tone: 'overdue',
  });
  assert.deepEqual(caseloadAgenda.dueWords('2026-12-10', '2026-12-10'), {
    text: 'Due Thu 12/10',
    sub: 'today',
    tone: 'soon',
  });
  assert.deepEqual(caseloadAgenda.dueWords('2026-12-11', '2026-12-10'), {
    text: 'Due Fri 12/11',
    sub: 'in 1 day',
    tone: 'soon',
  });
  assert.deepEqual(caseloadAgenda.dueWords('2026-12-19', '2026-12-10'), {
    text: 'Due Sat 12/19',
    sub: 'in 9 days',
    tone: 'soon',
  });
  assert.deepEqual(caseloadAgenda.dueWords('2027-02-08', '2026-12-10'), {
    text: 'Due Mon 2/8',
    sub: '',
    tone: '',
  });

  // Injected historical and far-future todayISO are independent of wall-clock today
  assert.deepEqual(caseloadAgenda.dueWords('2023-03-10', '2023-03-01'), {
    text: 'Due Fri 3/10',
    sub: 'in 9 days',
    tone: 'soon',
  });
  assert.deepEqual(caseloadAgenda.dueWords('2032-05-11', '2032-05-10'), {
    text: 'Due Tue 5/11',
    sub: 'in 1 day',
    tone: 'soon',
  });

  // buildCaseloadEvalAgenda ignores malformed triennialDue on students
  const data = baseData();
  data.students = [{ ...defaults.newStudent(), id: 's-bad-tri', firstName: 'Pat', lastName: 'Ng', triennialDue: '2026-02-30' }];
  assert.equal(caseloadAgenda.buildCaseloadEvalAgenda(data, '2026-02-01').needs.length, 0);
});

test('evals explicit override and dueTone ignore malformed rollover dates while preserving valid overrides and raw records', () => {
  const data = baseData();
  data.settings.initialEvalDays = 45;

  const withInvalidOverride = {
    ...defaults.newInitialEval(),
    id: 'ie-1',
    firstName: 'Sam',
    lastName: 'Rivera',
    consentDate: '2026-10-01',
    evalDue: '2026-02-30',
  };
  const computedTarget = evals.initialEvalTarget(withInvalidOverride, data.settings);
  const computedLimit = evals.initialEvalLimit(withInvalidOverride, data.settings).date;

  // Before target passes, falls back to district target instead of returning '2026-02-30'
  assert.equal(evals.initialEvalDue(withInvalidOverride, data.settings, '2026-10-15'), computedTarget);
  // After the internal date passes (and before legal limit), falls back to legal limit and pastInitialTarget is true
  assert.ok(computedTarget < '2026-12-01' && computedLimit >= '2026-12-01');
  assert.equal(evals.initialEvalDue(withInvalidOverride, data.settings, '2026-12-01'), computedLimit);
  assert.equal(evals.pastInitialTarget(withInvalidOverride, data.settings, '2026-12-01'), true);
  // Raw legacy record is preserved untouched
  assert.equal(withInvalidOverride.evalDue, '2026-02-30');

  // With invalid override and no consent, due is unknown ('') and agenda builds cleanly
  const noConsentInvalidOverride = {
    ...defaults.newInitialEval(),
    id: 'ie-2',
    firstName: 'Alex',
    lastName: 'Chen',
    consentDate: '',
    evalDue: '2026-04-31',
  };
  assert.equal(evals.initialEvalDue(noConsentInvalidOverride, data.settings, '2026-12-10'), '');
  const built = agenda.buildInitialEvalAgenda([withInvalidOverride, noConsentInvalidOverride], data.settings, '2026-12-10');
  assert.equal(built.open, 2);

  // Valid explicit override still wins and suppresses pastInitialTarget
  const withValidOverride = { ...withInvalidOverride, evalDue: '2026-11-25' };
  assert.equal(evals.initialEvalDue(withValidOverride, data.settings, '2026-11-20'), '2026-11-25');
  assert.equal(evals.pastInitialTarget(withValidOverride, data.settings, '2026-11-20'), false);

  // dueTone treats malformed dates as unknown ('') instead of overdue/soon
  assert.equal(evals.dueTone('2026-02-30', '2026-12-10'), '');
  assert.equal(evals.dueTone('2026-13-01', '2026-12-10'), '');
  assert.equal(evals.dueTone('2026-12-09', '2026-12-10'), 'overdue');
  assert.equal(evals.dueTone('2026-12-15', '2026-12-10'), 'soon');
  assert.equal(evals.dueTone('2027-01-15', '2026-12-10'), '');

  // reportFinished treats malformed reportDate as missing
  const badReport = {
    ...withInvalidOverride,
    reportDate: '2026-02-30',
    checklist: { ...withInvalidOverride.checklist, report: true },
  };
  assert.equal(evals.reportFinished(badReport), '');
  const goodReport = { ...badReport, reportDate: '2026-11-10' };
  assert.equal(evals.reportFinished(goodReport), '2026-11-10');
});

test('InitialEvalForm renders malformed override without crashing, preserves raw value for correction, and keeps valid drift warning', () => {
  const data = baseData();
  data.settings.initialEvalDays = 45;
  const noop = () => {};

  const renderForm = (initial) =>
    renderToStaticMarkup(
      React.createElement(
        dialogMod.DialogProvider,
        null,
        React.createElement(
          navMod.NavCtx.Provider,
          { value: { page: 'initialEvals', params: {}, go: noop } },
          React.createElement(formMod.InitialEvalForm, {
            data,
            initial,
            editing: true,
            onSave: noop,
            onCancel: noop,
            onDelete: noop,
            onAddToCaseload: noop,
            onLogContact: noop,
            onOpenStudent: noop,
          }),
        ),
      ),
    );

  // Legacy malformed evalDue override + malformed assessmentDate: renders cleanly without throwing
  const malformedEval = {
    ...defaults.newInitialEval(),
    id: 'ie-bad',
    firstName: 'Jordan',
    lastName: 'Lee',
    consentDate: '2026-10-01',
    evalDue: '2026-02-30',
    assessmentDate: '2026-02-30',
  };
  const badHtml = renderForm(malformedEval);
  assert.match(badHtml, /value="2026-02-30"/);
  assert.match(badHtml, /Use the calculated target/);
  assert.doesNotMatch(badHtml, /Calculated target ·/);
  assert.doesNotMatch(badHtml, /Check the testing date/);

  // Valid override with drift still displays the drift warning
  const validDriftEval = {
    ...defaults.newInitialEval(),
    id: 'ie-good',
    firstName: 'Jordan',
    lastName: 'Lee',
    consentDate: '2026-10-01',
    evalDue: '2026-11-20',
  };
  const goodHtml = renderForm(validDriftEval);
  assert.match(goodHtml, /Calculated target · 11\/24\/2026 · Your date is 4 days earlier\./);
});

test('snapshot.computeSnapshot ignores malformed contact dates without crashing and preserves valid contact summary', () => {
  const data = baseData();
  const student = {
    ...defaults.newStudent(),
    id: 'stu-1',
    firstName: 'Maya',
    lastName: 'Lopez',
  };
  data.students = [student];
  const today = new Date(2026, 11, 10);

  // Only a malformed rollover contact date: does not crash, treats as no valid contacts, preserves raw record
  data.caregiverContacts = [
    { id: 'c-bad', date: '2026-02-30', person: 'stu-1', contactType: 'Phone', notes: 'Legacy rollover date' },
  ];
  const snapOnlyBad = snapshot.computeSnapshot(data, 'stu-1', 'q2', today);
  assert.ok(snapOnlyBad);
  assert.equal(snapOnlyBad.lastContact, 'No contacts logged yet');
  assert.deepEqual(snapOnlyBad.recentContacts, []);
  assert.equal(snapOnlyBad.contactsInRange, 0);
  assert.equal(data.caregiverContacts[0].date, '2026-02-30');

  // Mix of future-sorting malformed date ('2026-13-01') and valid date ('2026-11-15'): uses the valid contact
  data.caregiverContacts = [
    { id: 'c-bad-hi', date: '2026-13-01', person: 'stu-1', contactType: 'Email', notes: 'Invalid month' },
    { id: 'c-good', date: '2026-11-15', person: 'stu-1', contactType: 'Phone', notes: 'Checked in' },
  ];
  const snapMixed = snapshot.computeSnapshot(data, 'stu-1', 'q2', today);
  assert.ok(snapMixed);
  assert.equal(snapMixed.lastContact, '11/15/2026  ·  25 days ago  ·  Phone');
  assert.equal(snapMixed.recentContacts.length, 1);
  assert.match(snapMixed.recentContacts[0], /^11\/15\/26/);
  assert.equal(snapMixed.contactsInRange, 1);
  assert.equal(data.caregiverContacts.length, 2);
});
