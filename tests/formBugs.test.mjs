// Focused regression tests for CaseloadEvalForm, InitialEvalForm, and StudentForm fixes (R09-01/03, R10-04, R11-02/05).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, ceForm, ieForm, studentForm, dialog, nav;

before(async () => {
  loader = await createTestLoader();
  [defaults, ceForm, ieForm, studentForm, dialog, nav] = await Promise.all([
    loader.loadLib('defaults'),
    loader.load('/src/components/CaseloadEvalForm.tsx'),
    loader.load('/src/components/InitialEvalForm.tsx'),
    loader.load('/src/components/StudentForm.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/lib/nav.tsx'),
  ]);
});

after(() => loader?.close());

const h = React.createElement;
const render = (el) =>
  renderToStaticMarkup(
    h(dialog.DialogProvider, null, h(nav.NavCtx.Provider, { value: { page: 'caseloadEvals', params: {}, go() {} } }, el)),
  );

test('R09-01: switching student on a new re-eval replaces auto-filled defaults but keeps manual picks', () => {
  const settings = defaults.defaultSettings();
  const studentA = {
    ...defaults.newStudent(),
    id: 'stu-a',
    firstName: 'Maya',
    lastName: 'Lopez',
    meetingType: 'Triennial',
    goalAreas: ['Articulation'],
  };
  const studentB = {
    ...defaults.newStudent(),
    id: 'stu-b',
    firstName: 'Liam',
    lastName: 'Chen',
    meetingType: 'Dismissal',
    goalAreas: ['Language', 'Fluency'],
  };

  // Pick A from blank draft -> fills A's defaults.
  const blank = defaults.newCaseloadEval();
  const afterA = { ...blank, ...ceForm.pickNewReEvalStudentPatch(blank, undefined, studentA, settings) };
  assert.equal(afterA.studentId, 'stu-a');
  assert.deepEqual(afterA.reasons, ['Triennial']);
  assert.deepEqual(afterA.areasOfConcern, ['Articulation']);

  // Correct choice to B -> replaces A's untouched defaults with B's defaults.
  const afterB = { ...afterA, ...ceForm.pickNewReEvalStudentPatch(afterA, studentA, studentB, settings) };
  assert.equal(afterB.studentId, 'stu-b');
  assert.deepEqual(afterB.reasons, ['Dismissal']);
  assert.deepEqual(afterB.areasOfConcern, ['Language', 'Fluency']);

  // If the user manually changed areasOfConcern before switching, keep their manual areas while updating untouched reasons.
  const withManualAreas = { ...afterA, areasOfConcern: ['Articulation', 'Voice'] };
  const afterManualSwitch = ceForm.pickNewReEvalStudentPatch(withManualAreas, studentA, studentB, settings);
  assert.deepEqual(afterManualSwitch.reasons, ['Dismissal']);
  assert.deepEqual(afterManualSwitch.areasOfConcern, ['Articulation', 'Voice']);

  // Clearing back to no student clears untouched auto-defaults, keeping manual edits.
  const cleared = ceForm.pickNewReEvalStudentPatch(withManualAreas, studentA, undefined, settings);
  assert.equal(cleared.studentId, '');
  assert.deepEqual(cleared.reasons, []);
  assert.deepEqual(cleared.areasOfConcern, ['Articulation', 'Voice']);
});

test('R09-03: hidden testing-time error does not disable Save when REED has no speech testing', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' }];
  const halfTime = {
    ...defaults.newCaseloadEval(),
    id: 'c1',
    studentId: 's1',
    assessmentDate: '2026-12-20',
    startMinute: 540,
  };

  // Speech testing shown -> half time pair disables Save.
  const speechHtml = render(
    h(ceForm.CaseloadEvalForm, {
      data,
      initial: { ...halfTime, reedOutcome: 'speechTesting' },
      editing: true,
      onSave() {},
      onCancel() {},
    }),
  );
  assert.match(speechHtml, /<button type="submit"[^>]*disabled=""[^>]*>Save re-eval/);

  // No speech testing -> testing time fields are hidden and Save stays enabled.
  for (const reedOutcome of ['noTesting', 'otherTesting']) {
    const noSpeechHtml = render(
      h(ceForm.CaseloadEvalForm, {
        data,
        initial: { ...halfTime, reedOutcome },
        editing: true,
        onSave() {},
        onCancel() {},
      }),
    );
    assert.doesNotMatch(noSpeechHtml, /Testing start \(optional\)/);
    assert.doesNotMatch(noSpeechHtml, /<button type="submit"[^>]*disabled=""[^>]*>Save re-eval/);
  }
});

test('R10-04: InitialEvalForm renders Open student page button when linked to caseload', () => {
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' }];
  const html = render(
    h(ieForm.InitialEvalForm, {
      data,
      initial: { ...defaults.newInitialEval(), id: 'ie-1', firstName: 'Maya', lastName: 'Lopez', addedStudentId: 's1' },
      editing: true,
      onSave() {},
      onCancel() {},
      onDelete() {},
      onAddToCaseload() {},
      onLogContact() {},
      onOpenStudent() {},
    }),
  );
  assert.match(html, /Open Maya’s page/);
});

test('R11-02: StudentForm decimal input keeps intermediate decimal text so 1.5 and 22.5 can be typed', () => {
  // Typing "1" -> "1." -> "1.5" preserves the trailing dot instead of snapping back to "1".
  assert.deepEqual(studentForm.parseDecimalInput('1'), { text: '1', value: 1 });
  assert.deepEqual(studentForm.parseDecimalInput('1.'), { text: '1.', value: 1 });
  assert.deepEqual(studentForm.parseDecimalInput('1.5'), { text: '1.5', value: 1.5 });
  assert.deepEqual(studentForm.parseDecimalInput('22.'), { text: '22.', value: 22 });
  assert.deepEqual(studentForm.parseDecimalInput('22.5'), { text: '22.5', value: 22.5 });
  assert.deepEqual(studentForm.parseDecimalInput('.'), { text: '.', value: null });
  assert.deepEqual(studentForm.parseDecimalInput('.5'), { text: '.5', value: 0.5 });
  assert.deepEqual(studentForm.parseDecimalInput(''), { text: '', value: null });

  // Non-numeric or double-dot input is rejected.
  assert.equal(studentForm.parseDecimalInput('1.2.3'), null);
  assert.equal(studentForm.parseDecimalInput('abc'), null);
  assert.equal(studentForm.parseDecimalInput('-5'), null);
});
