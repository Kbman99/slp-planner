// What Settings → Restore accepts. Everything here is invented.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { loadTestData } from '../scripts/testData.mjs';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let defaults;
let backupFile;
before(async () => {
  loader = await createTestLoader();
  ({ defaults, backupFile } = await loader.loadLibs(['defaults', 'backupFile']));
});
after(() => loader.close());

const read = (value) => backupFile.readBackup(typeof value === 'string' ? value : JSON.stringify(value));
const refuses = (value, pattern) =>
  assert.throws(
    () => read(value),
    (e) => e instanceof backupFile.BackupFileError && pattern.test(e.message),
  );

/** One record in each list, as the first released version wrote them. */
function firstVersionBackup() {
  const { plannedSessions, sessionDrafts, ...d } = defaults.emptyData();
  const { howAdded, enrolled, enrolledDate, ...student } = defaults.newStudent();
  const { objectives, notes, createdAt, ...goal } = defaults.newGoal();
  const { groupId, groupNotes, ...log } = defaults.newSessionLog();
  delete d.settings.schoolDay;
  d.settings.lists.evalStatus = ['Completed'];
  d.students = [{ ...student, id: 's1', firstName: 'Invented', lastName: 'Student' }];
  d.goals = [{ ...goal, id: 'g1', studentId: 's1', goal: 'Goal 1', start: '2026-01-01' }];
  d.sessionLogs = [
    { ...log, id: 'l1', studentId: 's1', date: '2026-02-01', goals: [{ goal: 'Goal 1', score: '80%', level: '', rating: '', support: '' }] },
  ];
  d.initialEvals = [{ ...defaults.newInitialEval(), id: 'i1', status: 'In Progress' }];
  d.availability = [{ id: 'a1', kind: 'grade', grade: 'K', studentName: '', teacher: '', slots: ['lunch', ''] }];
  return d;
}

test('JSON that is not a planner backup is refused', () => {
  for (const other of [{}, [], null, 3, 'text', { foo: 1 }, { students: [] }, { settings: {} }, { settings: {}, students: 'none' }, { name: 'x', version: '1.0.0', settings: {}, students: [] }])
    refuses(JSON.stringify(other), /isn't an SLP Planner backup/);
  refuses('{"version":1,"students":[', /can't be read/);
  refuses('', /can't be read/);
  refuses({ ...defaults.emptyData(), version: 2 }, /newer version/);
});

test('a damaged backup is refused, naming the record but nothing in it', () => {
  const base = firstVersionBackup();
  const { goals: _goals, ...noGoals } = base;
  refuses(noGoals, /goal list is missing/);
  refuses({ ...base, students: [null] }, /student 1 of 1 can't be read/);
  refuses({ ...base, students: [{ firstName: 'A', lastName: 'B' }] }, /has no ID/);
  refuses({ ...base, students: [...base.students, base.students[0]] }, /student 2 of 2 has the same ID/);
  const { goals: _g, ...logWithoutGoals } = base.sessionLogs[0];
  refuses({ ...base, sessionLogs: [logWithoutGoals] }, /session log 1 of 1 is missing its “goals”/);
  refuses({ ...base, sessionLogs: [{ ...base.sessionLogs[0], goals: [null] }] }, /“goals” value that can't be read/);
  refuses({ ...base, sessionDrafts: [{ id: 'd1', draft: { entries: 'x' } }] }, /unfinished session 1 of 1/);
  refuses({ ...base, progressReports: { s1: null } }, /progress report marks/);
  refuses({ ...base, settings: { ...base.settings, lists: { grade: 'K' } } }, /“lists.grade” setting/);
  assert.throws(
    () => read({ ...base, students: [{ ...base.students[0], lastName: 'Synthetic-Secret', notes: 5 }] }),
    (e) => /“notes”/.test(e.message) && !/Synthetic-Secret/.test(e.message),
  );
});

test('genuine backups restore: empty, sample and first-version ones', async () => {
  const empty = defaults.emptyData();
  assert.deepEqual(read(empty), empty);
  assert.equal(backupFile.countsText(read(empty), 'nothing'), 'nothing');
  for (const edge of [false, true]) {
    const data = JSON.parse(JSON.stringify(await loadTestData(undefined, { edge })));
    const restored = read(data);
    for (const key of ['students', 'goals', 'sessionLogs', 'plannedSessions', 'iepMeetings', 'availability', 'progressReports'])
      assert.deepEqual(restored[key], data[key], key);
  }
  const old = read(firstVersionBackup());
  assert.equal(old.sessionLogs[0].goals[0].goalId, 'g1');
  assert.equal('status' in old.initialEvals[0], false);
  assert.ok(old.availability[0].days);
  assert.deepEqual(old.plannedSessions, []);
  assert.equal(backupFile.countsText(old, 'nothing'), '1 student, 1 goal, 1 session log, 1 evaluation');
  // The desktop side's own copies leave out nothing but may carry a blank number.
  const { version: _v, ...noVersion } = old;
  noVersion.settings.initialEvalDays = null;
  assert.equal(read(noVersion).students.length, 1);
});

test('only a sealed backup asks for a password', () => {
  assert.equal(backupFile.isSealedBackup('{"slpPlanner":"encrypted-backup"}'), true);
  for (const text of ['{}', 'null', '[]', 'not json']) assert.equal(backupFile.isSealedBackup(text), false);
});
