// Wording on the busiest form hints: short rule lines, no repeated dates, no legal citations in hints.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

let loader, defaults, meetingCycle, dialogMod, navMod, ceForm, ieForm, cycleUi;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, meetingCycle, dialogMod, navMod, ceForm, ieForm, cycleUi] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('meetingCycle'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/CaseloadEvalForm.tsx'),
    loader.load('/src/components/InitialEvalForm.tsx'),
    loader.load('/src/components/MeetingCycleUpdate.tsx'),
  ]);
});
after(() => loader.close());

const noop = () => {};

function baseData() {
  const d = defaults.emptyData();
  d.settings.tracker = { firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 5, indirectWeeks: [], noSchoolWeeks: [], noSchoolDays: [] };
  return d;
}

const wrap = (el) => renderToStaticMarkup(
  h(dialogMod.DialogProvider, null, h(navMod.NavCtx.Provider, { value: { page: 'caseloadEvals', params: {}, go: noop } }, el)),
);

const initialForm = (data, initial) => wrap(h(ieForm.InitialEvalForm, {
  data, initial, editing: true, onSave: noop, onCancel: noop, onDelete: noop, onAddToCaseload: noop, onLogContact: noop, onOpenStudent: noop,
}));

test('#20 re-eval Report due: one rule line per label, and the peer hint does not repeat its chip date', () => {
  const data = baseData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Sam', lastName: 'Sample', triennialDue: '2029-11-30', triennialStatutoryDue: '2029-12-01' }];
  const initial = { ...defaults.newCaseloadEval(), id: 'c1', studentId: 's1', reedOutcome: 'speechTesting', consentDate: '2026-12-01' };
  const html = wrap(h(ceForm.CaseloadEvalForm, { data, initial, editing: true, onSave: noop, onCancel: noop }));
  assert.match(html, /<b>Target<\/b> 7 school days before Legal, as support evaluator\./);
  assert.match(html, /<b>Legal<\/b> 60 calendar days after consent\./);
  assert.match(html, />Change<\/button>/);
  assert.doesNotMatch(html, /federal due date|Change in Settings/);
  assert.match(html, /Required for every speech eval\. Target: 2 school days before your report target\./);
  assert.doesNotMatch(html, /Ask a colleague by|used when this is blank/);
  // Due dates read M/D/YYYY on the chips too.
  assert.match(html, /<time dateTime="\d{4}-\d\d-\d\d">\d{1,2}\/\d{1,2}\/\d{4}<\/time>/);
});

test('#53 initial eval: Speech only is a plain checkbox with the role on its own line', () => {
  const data = baseData();
  const base = { ...defaults.newInitialEval(), id: 'i1', firstName: 'Lee', lastName: 'Example', consentDate: '2026-12-01' };
  const only = initialForm(data, { ...base, speechOnly: true });
  assert.match(only, /Speech only\s*<\/label><p class="field-hint">You’re the report manager\.<\/p>/);
  assert.doesNotMatch(only, /otherwise the support evaluator/);
  const support = initialForm(data, base);
  assert.match(support, /<p class="field-hint">You’re the support evaluator unless speech is the only area tested\.<\/p>/);
  assert.match(support, /<b>Target<\/b> 7 school days before Legal, as support evaluator\./);
});

test('#61 initial eval with summer ESY: a plain next step, no code citation', () => {
  const data = baseData();
  const ev = { ...defaults.newInitialEval(), id: 'i2', firstName: 'Lee', lastName: 'Example', consentDate: '2027-03-01', reportDate: '2027-05-10', summerEsy: true };
  const html = initialForm(data, ev);
  assert.match(html, />As soon as possible</);
  assert.match(html, /Schedule the ARD in Meetings as soon as possible\. The summer extension does not apply\./);
  assert.match(html, /The evaluation indicates a need for summer ESY/);
  assert.doesNotMatch(html, /19 TAC|expeditiously|ASAP/);
});

test('#78 after an annual: Legal rule in words, no statute or planner jargon', () => {
  const data = baseData();
  data.students = [{ ...defaults.newStudent(), id: 'stu', firstName: 'Maya', lastName: 'Lopez', annualDue: '2026-12-10', triennialDue: '2028-12-10' }];
  const meeting = { ...defaults.newIepMeeting(), id: 'm', person: 'stu', meetingType: 'Annual', date: '2026-12-10', done: true };
  const html = renderToStaticMarkup(h(cycleUi.MeetingCycleUpdate, { data, meeting, today: '2026-12-11', onApply: () => true }));
  assert.match(html, /Update the annual IEP target/);
  assert.match(html, /Annual dates/);
  assert.match(html, /Legal deadline is 365 days after the annual review\./);
  assert.match(html, /Update the triennial target/);
  assert.match(html, /Only the selected dates change\. You can undo this update\. Goals stay the same\./);
  assert.doesNotMatch(html, /19 TAC|Statutory|planner target|anchor|\+364/);
});

test('#92 REED-only update: the two conditions are stated once, and the note asks to confirm them', () => {
  assert.equal(meetingCycle.REED_ONLY_CONDITIONS, 'No additional data were needed. After parent notice, no assessment was requested.');
  const data = baseData();
  data.students = [{ ...defaults.newStudent(), id: 'stu', firstName: 'Maya', lastName: 'Lopez', annualDue: '2027-03-01', triennialDue: '2027-03-01' }];
  const meeting = { ...defaults.newIepMeeting(), id: 'm', person: 'stu', meetingType: 'Triennial', date: '2026-12-10', done: true };
  const selection = { includeAnnual: false, includeTriennial: true, triennialAnchorKind: 'reed', triennialAnchorDate: '2026-12-01', reedOnlyConfirmed: false };
  const plan = meetingCycle.planPostMeetingUpdate(data, meeting, selection, '2026-12-11');
  assert.equal(plan.triennial.note, 'Confirm both conditions above to use this REED.');
  assert.doesNotMatch(plan.triennial.note, /no additional data/i);
});
