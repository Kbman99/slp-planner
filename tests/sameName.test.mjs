// Students who share a name are told apart wherever people are listed or picked.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, people, defaults, tracker;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  [people, defaults, tracker] = await Promise.all(['people', 'defaults', 'tracker'].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
});
after(() => server.close());

const build = (...students) => ({ ...defaults.emptyData(), students: students.map((s, i) => ({ ...defaults.newStudent(), id: `s${i}`, firstName: 'Emma', lastName: 'Garcia', ...s })) });
const labels = (d) => d.students.map((s) => people.listName(d, s));

test('the grade is added only when someone shares the name', () => {
  const d = build({ grade: '2nd' }, { grade: '5th' }, { firstName: 'Leo', grade: '5th' });
  assert.deepEqual(labels(d), ['Emma Garcia (2nd)', 'Emma Garcia (5th)', 'Leo Garcia']);
  assert.equal(people.personName(d, 's1'), 'Emma Garcia (5th)');
  assert.ok(tracker.computeTracker(d, new Date()).rows.some((r) => r.name === 'Emma Garcia (2nd)'));
});

test('the teacher, then the ID number, when the grade does not settle it', () => {
  assert.deepEqual(labels(build({ grade: '2nd', teacher: 'Ms. Alder' }, { grade: '2nd', teacher: 'Mr. Ruiz' })), ['Emma Garcia (Ms. Alder)', 'Emma Garcia (Mr. Ruiz)']);
  assert.deepEqual(labels(build({ grade: '2nd', idNumber: '11' }, { grade: '2nd', idNumber: '22' })), ['Emma Garcia (ID 11)', 'Emma Garcia (ID 22)']);
  assert.deepEqual(labels(build({}, {})), ['Emma Garcia', 'Emma Garcia']);
});

test('accents and capitals do not hide a shared name, and dismissed students count', () => {
  const d = build({ firstName: 'José', grade: '1st' }, { firstName: 'jose', grade: '4th', dismissed: true });
  assert.deepEqual(people.studentOptions(d).map((o) => o.label).sort(), ['José Garcia (1st)', 'jose Garcia (4th, dismissed)'].sort());
});

test('short names are told apart too, even when the full names differ', () => {
  const d = build({ grade: '2nd' }, { lastName: 'Gomez', grade: '5th' });
  assert.deepEqual(d.students.map((s) => people.listShortName(d, s)), ['Emma G. (2nd)', 'Emma G. (5th)']);
  assert.deepEqual(labels(d), ['Emma Garcia', 'Emma Gomez']);
});

test('an initial eval counts until that student is on the caseload', () => {
  const d = build({ grade: '1st' });
  const ev = { ...defaults.newInitialEval(), id: 'e1', firstName: 'Emma', lastName: 'Garcia', grade: 'K' };
  assert.deepEqual(people.personOptions({ ...d, initialEvals: [ev] }).map((o) => o.label), ['Emma Garcia (1st)', 'Emma Garcia (K, initial eval)']);
  assert.equal(people.personName({ ...d, initialEvals: [{ ...ev, addedStudentId: 's0' }] }, 's0'), 'Emma Garcia');
});
