// What a bug report or feedback may say: anything the planner knows about a person is found and can be replaced,
// and ordinary bug descriptions go through. Invented people only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { removeIdentifiers } from '../server/src/identifiers.ts';
import { createTestLoader } from './viteLoader.mjs';

let loader, pii, defaults, feedback, d, names;
before(async () => {
  loader = await createTestLoader();
  ({ knownPii: pii, defaults } = await loader.loadLibs(['knownPii', 'defaults']));
  feedback = await loader.load('/src/components/Feedback.tsx');
  d = defaults.emptyData();
  d.settings.userName = 'Robin';
  d.students = [
    {
      ...defaults.newStudent(),
      id: 's1',
      firstName: 'José',
      lastName: "O'Quill-Marsh",
      idNumber: '55512',
      dob: '2017-03-04',
      teacher: 'Ms. Alder (Room 4)',
      caseManager: 'SLP',
      caregiver1: { name: 'Mom', phone: '(555) 010-0114', email: 'quill.family@example.com' },
      caregiver2: { name: 'Tamsin Vane', phone: '', email: '' },
    },
  ];
  d.staff = [{ id: 'f1', name: 'Harper Finch', position: '', room: '', ext: '', email: '', phone: '555.010.0120' }];
  names = pii.piiPattern(pii.collectPiiTerms(d), 'giu');
});
after(() => loader?.close());

test('personal details are found however they are typed, and replacing them leaves nothing to find', () => {
  for (const text of [
    'José', 'jose', 'JOSÉ', "Jose's goals", 'O’Quill Marsh', 'Marsh, J.', 'Tamsin', 'Ms Alder', 'Finch', 'Robin', '#55512',
    '2017-03-04', '3/4/2017', '03/04/17', '3-4-2017', 'March 4, 2017', 'mar 4th 2017', '4 March 2017',
    '5550100114', '(555) 010-0114', '010-0120', 'quill.family@example.com',
    // Not in the planner, but personal by shape.
    'someone@example.org', '512 555 0142', '123-45-6789', 'DOB 5/6/2018', 'student id: 9988776',
  ]) {
    const found = pii.findPii(['', `It broke for ${text} today`], names);
    assert.ok(found.length > 0, text);
    const out = pii.redactPii(`It broke for ${text} today`, names);
    assert.match(out, /^It broke for .*\[private\].* today$/, text);
    assert.deepEqual(pii.findPii([out], names), [], text);
  }
});

test('ordinary descriptions, roles and placeholders are not personal', () => {
  for (const text of [
    'The SLP column is empty for mom and the teacher in room 4',
    'On 12/1/2026 at 10:15 the week of 2026-12-07 showed 3 of 11 sessions at 80%',
    'Version 1.5.0, marshmallow and finches are whole other words',
    '1. Open Sessions\n2. Click a student',
  ]) assert.deepEqual(pii.findPii([text], names), [], text);
  d.students[0].caregiver2.name = 'N/A';
  assert.deepEqual(pii.findPii(['n/a'], pii.piiPattern(pii.collectPiiTerms(d), 'giu')), []);
  d.students[0].caregiver2.name = 'Tamsin Vane';
});

test('details split over two fields are judged per field, so the warning can always be cleared', () => {
  const fields = ['My DOB', '5/6/2018 is wrong'];
  assert.deepEqual(pii.findPii(fields, names), []);
  assert.deepEqual(pii.findPii(fields.map((f) => pii.redactPii(f, names)), names), []);
});

test('the server finds nothing left to remove in text the app has cleaned', () => {
  const out = pii.redactPii('a@b.example, 512-555-0142, 123-45-6789, DOB: March 4th, 2018, Medicaid number 123456789', names);
  assert.equal(removeIdentifiers(out), out);
});

test('a reply address is one email, and not a family’s', () => {
  assert.equal(feedback.contactProblem('', d), '');
  assert.equal(feedback.contactProblem(' robin@school.example ', d), '');
  assert.match(feedback.contactProblem('call me about Ana', d), /just an email/);
  assert.match(feedback.contactProblem('Quill.Family@example.com', d), /family/);
});

test('R17-01: Vietnamese and other accented or stroke-letter names are found and redacted in either spelling', () => {
  const data = defaults.emptyData();
  data.students = [
    { ...defaults.newStudent(), id: 'v1', firstName: 'Linh', lastName: 'Nguyễn' },
    { ...defaults.newStudent(), id: 'v2', firstName: 'Minh', lastName: 'Trần' },
    { ...defaults.newStudent(), id: 'v3', firstName: 'An', lastName: 'Đặng' },
    { ...defaults.newStudent(), id: 'v4', firstName: 'Łukasz', lastName: 'Dvořák' },
    { ...defaults.newStudent(), id: 'v5', firstName: 'Søren', lastName: 'Erdoğan' },
    { ...defaults.newStudent(), id: 'v6', firstName: 'Győző', lastName: 'Nguyen' },
  ];
  const terms = pii.collectPiiTerms(data);
  // Folded forms for stroke letters should also be collected (for telemetry.cjs setNames).
  assert.ok(terms.includes('dang'));
  assert.ok(terms.includes('lukasz'));
  assert.ok(terms.includes('soren'));

  const pat = pii.piiPattern(terms, 'giu');
  for (const variant of [
    'Nguyễn', 'Nguyen', 'Linh Nguyễn', 'Linh Nguyen',
    'Trần', 'Tran',
    'Đặng', 'Dang', 'đặng',
    'Łukasz', 'Lukasz', 'Dvořák', 'Dvorak',
    'Søren', 'Soren', 'Erdoğan', 'Erdogan',
    'Győző', 'Gyozo',
  ]) {
    const line = `Row for ${variant} broke`;
    assert.ok(pii.findPii([line], pat).length > 0, `expected to find ${variant}`);
    const redacted = pii.redactPii(line, pat);
    assert.equal(redacted, 'Row for [private] broke', `expected full redaction for ${variant}`);
    assert.deepEqual(pii.findPii([redacted], pat), [], `expected nothing left after redacting ${variant}`);
  }

  // Whole-word boundaries still hold next to accented letters.
  assert.deepEqual(pii.findPii(['The caféanomalous word is unrelated'], pat), []);
});

test('the dialog promises the retention the server is set to', () => {
  const config = readFileSync(new URL('../server/wrangler.jsonc', import.meta.url), 'utf8');
  assert.equal(/"REPORT_RETENTION_DAYS": "(\d+)"/.exec(config)?.[1], String(feedback.REPORT_RETENTION_DAYS));
});
