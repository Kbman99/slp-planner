// QA pass fixes: matching an evaluation's ARD to a meeting, transfer IEP marks, and wording that has to agree with the rules.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

const h = React.createElement;

let loader, defaults, evals, dueMarks, iepAgenda, dashboard, iepForm, ceForm, ieForm, dialog, nav;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, evals, dueMarks, iepAgenda, dashboard] = await Promise.all(
    ['defaults', 'evals', 'dueMarks', 'iepAgenda', 'dashboard'].map((l) => loader.loadLib(l)),
  );
  [iepForm, ceForm, ieForm, dialog, nav] = await Promise.all(
    ['components/IepMeetingForm.tsx', 'components/CaseloadEvalForm.tsx', 'components/InitialEvalForm.tsx', 'components/Dialog.tsx', 'lib/nav.tsx']
      .map((f) => loader.load(`/src/${f}`)),
  );
});
after(() => loader.close());

const TODAY = '2026-12-13';
const noop = () => {};
const render = (el) => renderToStaticMarkup(
  h(dialog.DialogProvider, null, h(nav.NavCtx.Provider, { value: { page: 'iep', params: {}, go: noop } }, el)),
);

function data() {
  const d = defaults.emptyData();
  d.settings.tracker = { firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 5, indirectWeeks: [], noSchoolWeeks: [], noSchoolDays: [] };
  d.students = [
    { ...defaults.newStudent(), id: 's', firstName: 'Ana', lastName: 'Sample', annualDue: '2027-01-20', annualStatutoryDue: '2027-01-21', triennialDue: '2028-03-01', triennialStatutoryDue: '2028-03-02' },
    { ...defaults.newStudent(), id: 't', firstName: 'Ben', lastName: 'Sample', annualDue: '2027-01-25', annualStatutoryDue: '2027-01-26', triennialDue: '2028-03-01', triennialStatutoryDue: '2028-03-02' },
  ];
  return d;
}
const meeting = (id, person, meetingType, date, done = false) => ({ ...defaults.newIepMeeting(), id, person, meetingType, date, done });
const lockedInitial = (reportDate, over = {}) => {
  const ev = { ...defaults.newInitialEval(), id: 'ie', consentDate: '2024-10-01', reportDate, addedStudentId: 's', qualifies: 'Yes - my caseload', ...over };
  ev.checklist = { ...ev.checklist, report: true };
  return ev;
};
const lockedReeval = (reportDate) => {
  const ev = { ...defaults.newCaseloadEval(), id: 're', studentId: 't', consentDate: '2024-01-10', reportDate, reedOutcome: 'speechTesting' };
  ev.checklist = Object.fromEntries(Object.keys(ev.checklist).map((k) => [k, true]));
  return ev;
};

test('a lock from an older cycle whose ARD was never entered does not turn the next annual into a late ARD', () => {
  const d = data();
  d.initialEvals = [lockedInitial('2025-03-01')];
  d.caseloadEvals = [lockedReeval('2024-03-01')];
  d.iepMeetings = [meeting('a', 's', 'Annual', '2027-01-15'), meeting('b', 't', 'Annual', '2027-01-18')];
  for (const m of d.iepMeetings) {
    assert.equal(evals.evalArdFor(d, m, TODAY), null, m.id);
    assert.equal(dueMarks.meetingMark(d, m, TODAY).heading, 'Annual IEP', m.id);
  }
  assert.equal(evals.iepMeetingDue(d, d.iepMeetings[0], TODAY), '2027-01-20');
  assert.equal(evals.reevalArdOwed(d, 't', TODAY), null, 'no revision ARD from 2024 is still owed');
  const agenda = iepAgenda.buildIepAgenda(d, TODAY);
  assert.deepEqual(agenda.scheduling.filter((n) => n.meetingType === 'Initial'), [], 'no 2025 initial ARD to schedule');
  const dash = dashboard.computeDashboard(d, new Date(2026, 11, 13));
  assert.ok(![...dash.attention, ...dash.comingUp].some((x) => /Revision ARD|Initial ARD/.test(x.text)));
});

test('a recent lock still finds its ARD, and an undated meeting counts only while the window is open', () => {
  const d = data();
  d.caseloadEvals = [lockedReeval('2026-12-01')];
  d.iepMeetings = [meeting('b', 't', 'Annual', '')];
  assert.equal(evals.evalArdFor(d, d.iepMeetings[0], TODAY)?.kind, 'reeval');
  assert.deepEqual(evals.reevalArdOwed(d, 't', TODAY), { kind: 'reeval', evalId: 're', lock: '2026-12-01', due: '2026-12-31' });
  const atLimit = '2027-05-30';
  assert.equal(evals.evalArdFor(d, d.iepMeetings[0], atLimit)?.kind, 'reeval');
  assert.equal(evals.reevalArdOwed(d, 't', atLimit)?.evalId, 're');
  const pastLimit = '2027-05-31';
  assert.equal(evals.evalArdFor(d, d.iepMeetings[0], pastLimit), null);
  assert.equal(evals.reevalArdOwed(d, 't', pastLimit), null);
});

test('the meeting after an initial lock answers the ARD whatever its type, so Meetings does not also ask to schedule it', () => {
  for (const type of ['Annual', '', 'Initial']) {
    const d = data();
    d.initialEvals = [lockedInitial('2026-12-01', { consentDate: '2026-10-01' })];
    d.iepMeetings = [meeting('a', 's', type, '2026-12-18')];
    assert.equal(evals.evalArdFor(d, d.iepMeetings[0], TODAY)?.kind, 'initial', type);
    const agenda = iepAgenda.buildIepAgenda(d, TODAY);
    assert.deepEqual(agenda.scheduling.map((n) => n.meetingType), [], `type "${type}"`);
  }
  // Nothing scheduled yet: still asked for.
  const d = data();
  d.initialEvals = [lockedInitial('2026-12-01', { consentDate: '2026-10-01' })];
  assert.deepEqual(iepAgenda.buildIepAgenda(d, TODAY).scheduling.map((n) => [n.person, n.meetingType]), [['s', 'Initial']]);
});

test('a transfer IEP reads as a legal deadline in full M/D/YYYY, like the other rows', () => {
  const d = data();
  d.students[0] = { ...d.students[0], howAdded: 'Transfer - In District', transferVerified: '2026-12-10' };
  const need = iepAgenda.buildIepAgenda(d, TODAY).scheduling.find((n) => n.note?.startsWith('Transfer IEP'));
  assert.ok(need?.mark, 'the transfer row carries a due mark');
  assert.equal(need.mark.kind, 'legal');
  assert.equal(need.mark.legal, need.due);
  assert.doesNotMatch(dueMarks.transferMark(need.due, true, TODAY, 2).legalRule, /absences/);
  d.students[0].transferAbsences = 4;
  const extended = iepAgenda.buildIepAgenda(d, TODAY).scheduling.find((n) => n.note?.startsWith('Transfer IEP'));
  assert.match(extended.mark.legalRule, /plus 4 days for absences/);
  assert.ok(extended.note.includes(extended.mark.legalRule));
  // This calendar has no holidays entered, so the count is an estimate.
  assert.equal(dueMarks.dueText(need.mark), `Est. legal ${need.due.slice(5, 7).replace(/^0/, '')}/${need.due.slice(8).replace(/^0/, '')}/${need.due.slice(0, 4)}`);
  assert.equal(dueMarks.dueLabel(dueMarks.transferMark(need.due, true, TODAY)), 'Est. legal');
});

test('the re-eval note carries the legal date with its rule for the tooltip', () => {
  const d = data();
  d.caseloadEvals = [{ ...defaults.newCaseloadEval(), id: 'r', studentId: 't', consentDate: '2026-10-02', reedOutcome: 'speechTesting' }];
  const { report } = iepAgenda.reevalDueMarks(d, 't');
  assert.equal(report.legal, '2026-12-01');
  assert.equal(report.legalRule, '60 calendar days after consent');
});

test('form wording agrees with the internal/legal rules', () => {
  const d = data();
  d.students[1].triennialDue = '2026-12-10';
  d.students[1].triennialStatutoryDue = '2026-12-10';
  const ce = render(h(ceForm.CaseloadEvalForm, {
    data: d, initial: { ...defaults.newCaseloadEval(), id: 'r', studentId: 't', consentDate: '2026-10-02', reedOutcome: 'speechTesting' }, editing: true, onSave: noop, onCancel: noop,
  }));
  assert.match(ce, /The legal deadline is the 60-day date, 12\/1\/2026\. It comes before the triennial, 12\/10\/2026\./);
  assert.doesNotMatch(ce, /Work to the/);

  const mt = render(h(iepForm.IepMeetingForm, { data: d, initial: meeting('m', 't', 'Triennial', ''), editing: true, nameOf: () => '', onSave: noop, onCancel: noop }));
  assert.match(mt, /Triennial review due /);
  assert.doesNotMatch(mt, /IEP due/);
  assert.match(mt, /<p class="iep-form-note muted">Leave the date blank for an unscheduled meeting\.<\/p>/);

  const ie = render(h(ieForm.InitialEvalForm, {
    data: d, initial: { ...defaults.newInitialEval(), id: 'i', firstName: 'Cy', consentDate: '2026-11-02', speechOnly: true }, editing: true,
    onSave: noop, onCancel: noop, onDelete: noop, onAddToCaseload: noop, onLogContact: noop, onOpenStudent: noop,
  }));
  assert.doesNotMatch(ie, /district target/i);
});
