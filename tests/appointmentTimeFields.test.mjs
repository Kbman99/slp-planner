// The optional start time + length fields on the IEP meeting, re-eval and initial eval drawers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, fields, iepForm, ceForm, ieForm, dialog, nav, defaults;

before(async () => {
  server = await createTestLoader();
  [fields, iepForm, ceForm, ieForm, dialog, nav, defaults] = await Promise.all(
    [
      'components/AppointmentTimeFields.tsx',
      'components/IepMeetingForm.tsx',
      'components/CaseloadEvalForm.tsx',
      'components/InitialEvalForm.tsx',
      'components/Dialog.tsx',
      'lib/nav.tsx',
      'lib/defaults.ts',
    ].map((f) => server.load(`/src/${f}`)),
  );
});
after(() => server?.close());

const h = React.createElement;
const render = (el) =>
  renderToStaticMarkup(
    h(dialog.DialogProvider, null, h(nav.NavCtx.Provider, { value: { page: 'iep', params: {}, go() {} } }, el)),
  );
const field = (props) => renderToStaticMarkup(h(fields.AppointmentTimeFields, { what: 'Meeting', dateLabel: 'Meeting date', onChange() {}, ...props }));
const inputs = (html) => html.match(/<input[^>]*>/g) ?? [];

test('time fields wait for a date and explain why', () => {
  const html = field({ date: '', value: {} });
  const [start, length] = inputs(html);
  assert.match(start, /type="time"/);
  assert.match(start, /disabled=""/);
  assert.match(length, /disabled=""/);
  assert.match(html, /Meeting start \(optional\)/);
  assert.match(html, /Length \(minutes\)/);
  assert.match(html, /<p id="([^"]+)" class="field-hint">Add the meeting date to set a time\.<\/p>/);
  const hintId = html.match(/<p id="([^"]+)"/)[1];
  assert.ok(start.includes(`aria-describedby="${hintId}"`));
});

test('blank time on a dated record reads as optional; a set time shows its value; half pairs are flagged', () => {
  const blank = field({ date: '2026-12-09', value: {} });
  assert.doesNotMatch(inputs(blank)[0], /disabled/);
  assert.match(inputs(blank)[1], /disabled=""/, 'length waits for a start');
  assert.match(blank, /Time unset/);

  const set = field({ date: '2026-12-09', value: { startMinute: 600, durationMinutes: 30 }, schoolDay: { start: 480, end: 900 } });
  assert.match(inputs(set)[0], /value="10:00"/);
  assert.match(inputs(set)[1], /value="30"/);
  assert.doesNotMatch(set, /field-hint/, 'nothing to say about a valid in-hours time');

  const late = field({ date: '2026-12-09', value: { startMinute: 870, durationMinutes: 60 }, schoolDay: { start: 480, end: 900 } });
  assert.match(late, /class="field-hint tone-warning">Outside school hours · 8:00–3:00\./);

  const half = field({ date: '2026-12-09', value: { startMinute: 600 } });
  assert.match(half, /class="field-hint tone-danger">Enter the length or clear the start time\./);
  assert.match(inputs(half)[1], /aria-invalid="true"/);
  assert.equal(fields.appointmentTimeError({ startMinute: 600 }), 'Enter the length or clear the start time.');
  assert.equal(fields.appointmentTimeError({}), '');
});

test('the three paperwork drawers show the time fields beside their own date, and block saving a broken pair', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' }];
  const meeting = { ...defaults.newIepMeeting(), id: 'm1', person: 's1', date: '2026-12-09', startMinute: 600 };
  const iep = render(h(iepForm.IepMeetingForm, { data, initial: meeting, editing: true, nameOf: () => '', onSave() {}, onCancel() {} }));
  assert.match(iep, /Meeting start \(optional\)/);
  assert.match(iep, /<button type="submit"[^>]*disabled=""[^>]*>Save meeting/);
  const iepOk = render(h(iepForm.IepMeetingForm, { data, initial: { ...meeting, durationMinutes: 45 }, editing: true, nameOf: () => '', onSave() {}, onCancel() {} }));
  assert.doesNotMatch(iepOk, /<button type="submit"[^>]*disabled=""/);

  const ce = render(h(ceForm.CaseloadEvalForm, { data, initial: { ...defaults.newCaseloadEval(), studentId: 's1', assessmentDate: '' }, editing: true, onSave() {}, onCancel() {} }));
  assert.match(ce, /Testing start \(optional\)/);
  assert.match(ce, /Add the testing date to set a time\./);

  const ie = render(h(ieForm.InitialEvalForm, {
    data, initial: { ...defaults.newInitialEval(), firstName: 'Zoe', lastName: 'Ng', assessmentDate: '2026-12-07', startMinute: 540, durationMinutes: 60 }, editing: true,
    onSave() {}, onCancel() {}, onDelete() {}, onAddToCaseload() {}, onLogContact() {}, onOpenStudent() {},
  }));
  assert.match(ie, /Testing start \(optional\)/);
  assert.match(ie, /value="09:00"/);
});

test('re-eval form: the deadline reads "Report due", and a future "Report finished" date is flagged, not treated as written', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' }];
  const base = { ...defaults.newCaseloadEval(), id: 'c1', studentId: 's1', assessmentDate: '' };
  const ce = render(h(ceForm.CaseloadEvalForm, { data, initial: base, editing: true, onSave() {}, onCancel() {} }));
  assert.match(ce, />\s*Report due\s*</);
  assert.doesNotMatch(ce, />\s*IEP due\s*</);
  assert.match(ce, /Enter the date the team finalized the report\. The triennial restarts then\. The revision ARD is due within 30 days\./);
  assert.match(ce, /REED result/);

  const future = render(h(ceForm.CaseloadEvalForm, {
    data, initial: { ...base, reportDate: '2999-02-19', checklist: { ...base.checklist, report: true } }, editing: true, onSave() {}, onCancel() {},
  }));
  assert.match(future, /2\/19\/2999 hasn’t happened yet, but the report counts as written/);
  assert.match(future, />Clear date</);
});
